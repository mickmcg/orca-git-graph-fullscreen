import { lstat, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { git, assertHash, readHistory } from './git.mjs';

const active = new Set();
const actions = new Set(['tag', 'branch', 'checkout', 'checkout-branch', 'merge-branch', 'pull-branch', 'cherry-pick', 'revert', 'drop', 'merge', 'rebase', 'reset', 'fetch', 'continue', 'abort', 'stash-working', 'reset-working', 'clean-working', 'stash-apply', 'stash-branch', 'stash-pop', 'stash-drop']);

export async function operationState(path) {
  for (const [marker, operation] of [['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['MERGE_HEAD', 'merge']]) {
    const location = (await git(path, ['rev-parse', '--git-path', marker])).trimEnd();
    try { await lstat(resolve(path, location)); return operation; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return '';
}

// Fetch one remote branch and merge it into the current branch (fast-forward when possible).
async function pullRemoteBranch(path, branchRef, branch) {
  const remotes = (await git(path, ['remote'])).split('\n').map(line => line.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const remote = remotes.find(name => branchRef.startsWith('refs/remotes/' + name + '/'));
  const name = remote && branchRef.slice(('refs/remotes/' + remote + '/').length);
  if (!remote || !name || name === 'HEAD') throw new Error('Choose a remote branch.');
  await git(path, ['fetch', '--no-recurse-submodules', '--no-tags', '--', remote, '+refs/heads/' + name + ':' + branchRef], { write: true });
  const before = (await git(path, ['rev-parse', 'HEAD'])).trim();
  await git(path, ['merge', '--no-edit', '--no-autostash', branchRef], { write: true });
  const after = (await git(path, ['rev-parse', 'HEAD'])).trim();
  return after === before ? 'Already up to date with ' + remote + '/' + name + '.' : 'Pulled ' + remote + '/' + name + ' into ' + branch + '.';
}

export async function runAction(path, input) {
  if (!input || !actions.has(input.action)) throw new Error('Unsupported Git action.');
  if (input.action !== 'fetch' && input.confirmed !== true) throw new Error('Confirm this Git action first.');
  return withRepositoryLock(path, async () => {
    if (input.action === 'fetch') {
      if (!(await git(path, ['remote'])).trim()) throw new Error('No remotes configured for this repository.');
      await git(path, ['fetch', '--all', '--no-prune', '--no-prune-tags', '--no-recurse-submodules'], { write: true });
      // Then bring the current branch up to date, but only by fast-forward: never a merge commit, never with local edits in the way.
      const current = (await git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowMissing: true })).trim();
      const [upstream = '', track = ''] = current ? (await git(path, ['for-each-ref', '--format=%(upstream:short)%00%(upstream:track)', 'refs/heads/' + current])).trim().split('\0') : [];
      if (upstream && track.includes('gone')) return { message: 'Fetched remotes. The upstream branch ' + upstream + ' no longer exists, so "' + current + '" was not updated.' };
      if (!current) return { message: 'Fetched remotes. HEAD is detached, so no branch was updated.' };
      if (!upstream) return { message: 'Fetched remotes. "' + current + '" has no upstream branch, so it was not updated. Use Pull into current branch on a remote branch.' };
      if (await operationState(path)) return { message: 'Fetched remotes. Finish the current operation before updating "' + current + '".' };
      const [ahead, behind] = (await git(path, ['rev-list', '--left-right', '--count', 'HEAD...' + upstream])).trim().split(/\s+/).map(Number);
      if (!behind) return { message: 'Fetched remotes. "' + current + '" is ' + (ahead ? 'ahead of ' + upstream + ' by ' + ahead + ' commit' + (ahead === 1 ? '' : 's') + '.' : 'up to date.') };
      if (ahead) return { message: 'Fetched remotes. "' + current + '" has diverged from ' + upstream + ' (' + ahead + ' ahead, ' + behind + ' behind), so it was not updated. To merge the remote changes in, right-click ' + upstream + ' and choose Pull into current branch.' };
      if (await git(path, ['status', '--porcelain=v1', '--untracked-files=all'])) return { message: 'Fetched remotes. "' + current + '" is ' + behind + ' commit' + (behind === 1 ? '' : 's') + ' behind ' + upstream + ', but you have uncommitted changes, so it was not updated.' };
      await git(path, ['merge', '--ff-only', '--no-autostash', upstream], { write: true });
      return { message: 'Fetched remotes and fast-forwarded "' + current + '" by ' + behind + ' commit' + (behind === 1 ? '' : 's') + ' to ' + upstream + '.' };
    }
    const head = (await git(path, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { allowMissing: true })).trim();
    const branch = (await git(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowMissing: true })).trim();
    if (input.expectedHead !== head || input.expectedBranch !== branch) throw new Error('HEAD or branch changed. Refresh and confirm the action again.');
    const operation = await operationState(path);
    const { action, hash } = input;
    if (action === 'continue' || action === 'abort') {
      if (!operation || input.operation !== operation) throw new Error('The in-progress operation changed. Refresh before continuing.');
      if (action === 'continue' && operation === 'merge') await git(path, ['commit', '--no-edit'], { write: true });
      else await git(path, [operation, '--' + action], { write: true });
      return { message: operation + ' ' + (action === 'abort' ? 'aborted.' : 'continued.') };
    }
    if (operation) throw new Error('Finish or abort the current ' + operation + ' before starting another action.');
    if (['stash-working', 'reset-working', 'clean-working'].includes(action)) {
      const current = await readHistory(path);
      if (!input.expectedWorkingSnapshot || input.expectedWorkingSnapshot !== current.workingSnapshot) throw new Error('Working tree changed. Refresh and confirm the action again.');
      if (action !== 'clean-working' && !head) throw new Error('Create a first commit before stashing or resetting changes.');
      const root = (await git(path, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '');
      // Stash builds its own literal pathspecs for cleanup; inheriting literal-pathspecs breaks untracked removal.
      const args = action === 'stash-working' ? ['--no-literal-pathspecs', 'stash', 'push', '--include-untracked']
        : action === 'reset-working' ? ['reset', '--hard', '--no-recurse-submodules', 'HEAD']
        : ['clean', '-fd'];
      await git(root, args, { write: true });
      return { message: action === 'stash-working' ? 'Uncommitted changes stashed.' : action === 'reset-working' ? 'Uncommitted changes reset.' : 'Untracked files cleaned.' };
    }
    {
      assertHash(hash);
      const resolved = (await git(path, ['rev-parse', '--verify', hash + '^{commit}'])).trim();
      if (resolved !== hash.toLowerCase()) throw new Error('Select a commit, not another Git object.');
    }
    let branchRef = '';
    if (action === 'checkout-branch' || action === 'merge-branch' || action === 'pull-branch') {
      // The pill the user clicked must still point at the commit they saw.
      branchRef = input.ref;
      if (typeof branchRef !== 'string' || !new RegExp(action === 'pull-branch' ? '^refs/remotes/[^-]' : '^refs/(heads|remotes)/[^-]').test(branchRef) || branchRef.length > 400 || branchRef.includes('\0')) throw new Error('Choose a branch.');
      await git(path, ['check-ref-format', branchRef]);
      if ((await git(path, ['rev-parse', '--verify', branchRef + '^{commit}'])).trim() !== hash.toLowerCase()) throw new Error('That branch moved. Refresh and confirm the action again.');
    }
    if (action === 'tag' || action === 'branch' || action === 'stash-branch') {
      const name = input.name;
      if (typeof name !== 'string' || !name || name.startsWith('-') || name === 'HEAD' || name.length > 200 || name.includes('\0')) throw new Error('Enter a valid ' + action + ' name.');
      await git(path, ['check-ref-format', 'refs/' + (action === 'tag' ? 'tags/' : 'heads/') + name]);
      if (action !== 'stash-branch') {
        // Resolve the remote before creating anything, so a bad remote cannot leave a half-done tag + push.
        let remote = '';
        if (action === 'tag' && input.push === true) {
          const remotes = (await git(path, ['remote'])).split('\n').map(line => line.trim()).filter(Boolean);
          remote = typeof input.remote === 'string' && input.remote ? input.remote : remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : '';
          if (!remotes.includes(remote)) throw new Error(remotes.length ? 'Choose which remote to push the tag to.' : 'No remotes configured for this repository.');
        }
        let tagArgs = ['tag', '--no-sign'];
        if (action === 'tag' && input.tagType === 'annotated') {
          const message = input.message ?? '';
          if (typeof message !== 'string' || message.length > 2000 || message.includes('\0')) throw new Error('Enter a valid tag message.');
          tagArgs = ['tag', '--no-sign', '-a', '-m', message];
        }
        await git(path, action === 'tag' ? [...tagArgs, '--', name, hash] : ['branch', '--', name, hash], { write: true });
        if (remote) {
          // Push only this one tag, never force, and skip hooks like every other action here.
          try { await git(path, ['push', '--no-verify', '--no-recurse-submodules', '--', remote, 'refs/tags/' + name + ':refs/tags/' + name], { write: true }); }
          catch (error) { throw new Error('Tag "' + name + '" was created locally, but pushing it to ' + remote + ' failed: ' + error.message); }
          return { message: 'Tag created and pushed to ' + remote + '.' };
        }
        return { message: (action === 'tag' ? 'Tag' : 'Branch') + ' created.' };
      }
    }
    if (['stash-apply', 'stash-branch', 'stash-pop', 'stash-drop'].includes(action)) {
      const checkStash = async () => {
        const stashes = (await git(path, ['stash', 'list', '--format=%H%x00%gd'])).trimEnd().split('\n');
        if (typeof input.stashName !== 'string' || !/^stash@\{[0-9]+\}$/.test(input.stashName) || !stashes.includes(hash + '\0' + input.stashName)) throw new Error('Stash changed. Refresh and confirm the action again.');
      };
      await checkStash();
      const current = await readHistory(path);
      if (!input.expectedWorkingSnapshot || input.expectedWorkingSnapshot !== current.workingSnapshot) throw new Error('Working tree changed. Refresh and confirm the action again.');
      if (action !== 'stash-drop' && current.workingTree.totalFiles) throw new Error('Commit or stash all local changes before this action.');
      const root = (await git(path, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '');
      if (action === 'stash-branch') {
        // Unlike stash branch, explicitly protect ignored files when switching to the stash base.
        await git(root, ['checkout', '--no-overwrite-ignore', '--no-recurse-submodules', '-b', input.name, hash + '^1'], { write: true });
      }
      if (action !== 'stash-drop') {
        try { await git(root, ['stash', 'apply', ...(action === 'stash-branch' ? ['--index'] : []), hash], { write: true }); }
        catch (error) { throw new Error('Stash kept. Inspect the working tree and resolve any conflicts before retrying. ' + error.message); }
      }
      if (action !== 'stash-apply') {
        // Stash numbers can shift while another Git client is working.
        await checkStash();
        await git(root, ['stash', 'drop', input.stashName], { write: true });
      }
      return { message: action === 'stash-apply' ? 'Stash applied and kept.' : action === 'stash-drop' ? 'Stash dropped.' : action === 'stash-pop' ? 'Stash applied and dropped.' : 'Branch created from stash; stash dropped.' };
    }
    // Refuse dirty worktrees even for hard reset: never silently destroy uncommitted work.
    if (await git(path, ['status', '--porcelain=v1', '--untracked-files=all'])) throw new Error('Commit or stash all local changes before this action.');
    if (['merge', 'merge-branch', 'pull-branch', 'rebase', 'reset', 'drop'].includes(action) && !branch) throw new Error('Check out a local branch first; HEAD is detached.');
    let args, doneMessage = 'Git action completed.';
    if (action === 'checkout') args = ['checkout', '--detach', hash];
    else if (action === 'checkout-branch') {
      if (branchRef.startsWith('refs/heads/')) {
        if (branchRef === 'refs/heads/' + branch) throw new Error('That branch is already checked out.');
        args = ['checkout', '--no-recurse-submodules', branchRef.slice('refs/heads/'.length), '--'];
      } else {
        // Remote-only branch: create a local branch that tracks it, as VS Code Git Graph does.
        const local = branchRef.replace(/^refs\/remotes\/[^/]+\//, '');
        if (!local || local === branchRef || local === 'HEAD') throw new Error('Choose a branch.');
        if ((await git(path, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + local], { allowMissing: true })).trim()) {
          // Like VS Code Git Graph: use the local branch that already has this name. It may be behind the remote.
          if (local === branch) throw new Error('"' + local + '" is already checked out. Use Pull into current branch on the remote branch to update it.');
          args = ['checkout', '--no-recurse-submodules', local, '--'];
          if (input.pull === true) {
            // "Checkout the existing branch & pull changes", as in VS Code Git Graph.
            await git(path, args, { write: true });
            return { message: 'Checked out "' + local + '". ' + await pullRemoteBranch(path, branchRef, local) };
          }
          doneMessage = 'Checked out the existing local branch "' + local + '". It may be behind ' + branchRef.slice('refs/remotes/'.length) + '; use Pull into current branch on the remote branch to update it.';
        } else args = ['checkout', '--no-recurse-submodules', '--track', '-b', local, branchRef.slice('refs/remotes/'.length)];
      }
    }
    else if (action === 'merge-branch') {
      if (branchRef === 'refs/heads/' + branch) throw new Error('Choose a different branch to merge into the current one.');
      args = ['merge', '--no-edit', '--no-autostash', branchRef];
    }
    else if (action === 'pull-branch') {
      return { message: await pullRemoteBranch(path, branchRef, branch) };
    }
    else if (action === 'merge') args = ['merge', '--no-edit', '--no-autostash', hash];
    else if (action === 'rebase') args = ['rebase', '--rebase-merges', '--no-update-refs', '--no-autostash', hash];
    else if (action === 'reset') {
      if (!['soft', 'mixed', 'hard'].includes(input.mode)) throw new Error('Choose soft, mixed, or hard reset.');
      args = ['reset', '--' + input.mode, hash];
    } else if (action === 'drop') {
      const parents = (await git(path, ['show', '-s', '--format=%P', hash])).trim().split(' ').filter(Boolean);
      if (parents.length !== 1) throw new Error('Drop requires a non-root, non-merge commit.');
      await git(path, ['merge-base', '--is-ancestor', hash, 'HEAD']);
      if ((await git(path, ['rev-list', '--merges', hash + '..HEAD'])).trim()) throw new Error('Drop across merge history is not supported; use an interactive rebase outside Git Graph.');
      args = hash === head ? ['reset', '--hard', parents[0]] : ['rebase', '--no-update-refs', '--no-autostash', '--onto', parents[0], hash];
    } else {
      const parents = (await git(path, ['show', '-s', '--format=%P', hash])).trim().split(' ').filter(Boolean);
      const mainline = parents.length > 1 ? input.mainline : undefined;
      if (parents.length > 1 && (!Number.isInteger(mainline) || mainline < 1 || mainline > parents.length)) throw new Error('Choose a valid mainline parent for this merge commit.');
      args = [action, ...(action === 'revert' ? ['--no-edit'] : []), ...(mainline ? ['-m', String(mainline)] : []), hash];
    }
    await git(path, args, { write: true });
    return { message: doneMessage };
  });
}

export async function withRepositoryLock(path, run) {
  const common = (await git(path, ['rev-parse', '--git-common-dir'])).trimEnd();
  const key = await realpath(resolve(path, common));
  if (active.has(key)) throw new Error('Another Git action is running in this repository.');
  active.add(key);
  try {
    return await run();
  } finally { active.delete(key); }
}

