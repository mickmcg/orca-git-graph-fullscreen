import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAction, operationState } from './actions.mjs';
import { readHistory } from './git.mjs';
const exec = promisify(execFile);
async function repo(t) {
  const path = await mkdtemp(join(tmpdir(), 'graph-actions-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const git = async (...args) => (await exec('git', ['-C', path, ...args], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' } })).stdout.trim();
  await git('init', '-b', 'main');
  await git('config', 'user.name', 'Graph Test'); await git('config', 'user.email', 'test@example.invalid');
  await git('config', 'commit.gpgsign', 'false');
  const file = (name, value) => writeFile(join(path, name), value);
  const commit = async (name, value = name) => { await file(name, value); await git('add', '--all'); await git('commit', '-m', name); return git('rev-parse', 'HEAD'); };
  const act = async (action, data = {}) => { const h = await readHistory(path); return runAction(path, { action, hash: h.head, expectedHead: h.head, expectedBranch: h.branch, expectedWorkingSnapshot: h.workingSnapshot, confirmed: true, ...data }); };
  return { path, git, file, commit, act };
}
test('actions validate confirmation, stale state, names and dirty work before changing Git', async t => {
  const r = await repo(t); const root = await r.commit('root');
  await assert.rejects(r.act('unknown'), /Unsupported/);
  await assert.rejects(r.act('reset', { confirmed: false }), /Confirm/);
  await assert.rejects(r.act('reset', { expectedHead: '0'.repeat(40) }), /changed/);
  await assert.rejects(r.act('reset', { expectedBranch: 'wrong' }), /changed/);
  await assert.rejects(r.act('tag', { name: '--bad' }), /valid/);
  await assert.rejects(r.act('tag', { name: 'bad..name' }));
  await assert.rejects(r.act('branch', { name: 'HEAD' }), /valid/);
  await assert.rejects(r.act('checkout', { hash: '--bad' }), /Invalid commit/);
  await r.act('tag', { name: 'release' }); await r.act('branch', { name: 'feature/test' });
  assert.equal(await r.git('rev-parse', 'release'), root);
  assert.equal(await r.git('rev-parse', 'feature/test'), root);
  await assert.rejects(r.act('tag', { name: 'release' }), /already exists/);
  await r.file('untracked', 'precious');
  for (const action of ['checkout', 'cherry-pick', 'revert', 'drop', 'merge', 'rebase', 'reset']) await assert.rejects(r.act(action, { mode: 'hard' }), /Commit or stash/);
  assert.equal(await readFile(join(r.path, 'untracked'), 'utf8'), 'precious');
  assert.equal(await r.git('rev-parse', 'HEAD'), root);
});
test('checkout detaches, reset modes preserve their intended index/worktree state', async t => {
  for (const mode of ['soft', 'mixed', 'hard']) {
    const r = await repo(t); const root = await r.commit('root'); const tip = await r.commit('second');
    await r.act('reset', { hash: root, mode }); assert.equal(await r.git('rev-parse', 'HEAD'), root);
    assert.equal(await r.git('diff', '--cached', '--name-only'), mode === 'soft' ? 'second' : '');
    if (mode === 'hard') await assert.rejects(readFile(join(r.path, 'second')), /ENOENT/);
    else assert.equal(await readFile(join(r.path, 'second'), 'utf8'), 'second');
    await r.git('reset', '--hard', tip); await r.act('checkout', { hash: root });
    assert.equal((await readHistory(r.path)).branch, '');
    await assert.rejects(r.act('reset', { mode: 'hard' }), /detached/);
  }
});
test('cherry-pick, revert and merge create correct history without running hooks or signing', async t => {
  const r = await repo(t); await r.commit('root'); await r.git('checkout', '-b', 'feature');
  const feature = await r.commit('feature-file'); await r.git('checkout', 'main');
  await writeFile(join(r.path, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  await r.git('config', 'core.hooksPath', join(r.path, '.git', 'hooks')); await r.git('config', 'commit.gpgsign', 'true');
  await r.act('cherry-pick', { hash: feature }); assert.equal(await readFile(join(r.path, 'feature-file'), 'utf8'), 'feature-file');
  await r.act('revert'); await assert.rejects(readFile(join(r.path, 'feature-file')), /ENOENT/);
  await r.git('config', 'commit.gpgsign', 'false'); await r.git('config', 'core.hooksPath', '/dev/null');
  await r.git('checkout', 'feature'); const next = await r.commit('next'); await r.git('checkout', 'main');
  await r.act('merge', { hash: next });
  assert.equal((await r.git('show', '-s', '--format=%P', 'HEAD')).split(' ').length, 2);
  await assert.rejects(r.act('revert', { mainline: 0 }), /mainline/);
  await r.act('revert', { mainline: 1 }); await assert.rejects(readFile(join(r.path, 'next')), /ENOENT/);
});
test('rebase and drop replay linear commits and reject root drops', async t => {
  const r = await repo(t); const root = await r.commit('root');
  await r.git('checkout', '-b', 'feature'); const feature = await r.commit('feature');
  await r.git('checkout', 'main'); await r.commit('dropped'); const last = await r.commit('last');
  await r.act('rebase', { hash: feature });
  assert.equal(await r.git('merge-base', 'HEAD', feature), feature);
  assert.notEqual(await r.git('rev-parse', 'HEAD'), last);
  const rewrittenDrop = await r.git('rev-parse', 'HEAD~1');
  await r.act('drop', { hash: rewrittenDrop });
  await assert.rejects(readFile(join(r.path, 'dropped')), /ENOENT/);
  assert.equal(await readFile(join(r.path, 'last'), 'utf8'), 'last');
  await r.act('drop'); assert.equal(await r.git('rev-parse', 'HEAD'), feature);
  await assert.rejects(r.act('drop', { hash: root }), /non-root/);
});
test('conflicted actions expose recovery, block other writes, then abort or continue', async t => {
  const r = await repo(t); await r.commit('file', 'base\n');
  await r.git('checkout', '-b', 'feature'); const feature = await r.commit('file', 'feature\n');
  await r.git('checkout', 'main'); const main = await r.commit('file', 'main\n');
  await assert.rejects(r.act('cherry-pick', { hash: feature })); assert.equal(await operationState(r.path), 'cherry-pick');
  await assert.rejects(r.act('tag', { name: 'blocked' }), /Finish or abort/);
  await assert.rejects(r.act('abort', { operation: 'merge' }), /operation changed/);
  await r.act('abort', { operation: 'cherry-pick' }); assert.equal(await r.git('rev-parse', 'HEAD'), main);
  await assert.rejects(r.act('merge', { hash: feature })); assert.equal(await operationState(r.path), 'merge');
  await r.file('file', 'resolved\n'); await r.git('add', 'file'); await r.act('continue', { operation: 'merge' });
  assert.equal(await operationState(r.path), ''); assert.equal((await r.git('show', '-s', '--format=%P', 'HEAD')).split(' ').length, 2);
});
test('fetch updates remote refs without confirmation, merging, or changing dirty files', async t => {
  const remote = await repo(t); const base = await remote.commit('base');
  const r = await repo(t); await r.git('remote', 'add', 'origin', remote.path); await r.git('fetch', 'origin'); await r.git('checkout', '-B', 'main', '--track', 'origin/main');
  const next = await remote.commit('upstream');
  await r.file('dirty', 'keep this');
  await runAction(r.path, { action: 'fetch' });
  assert.equal(await r.git('rev-parse', 'origin/main'), next);
  assert.equal(await r.git('rev-parse', 'HEAD'), base);
  assert.equal(await readFile(join(r.path, 'dirty'), 'utf8'), 'keep this');
  const local = await r.commit('local'); const diverged = await remote.commit('diverged');
  await r.act('fetch', { confirmed: false });
  assert.equal(await r.git('rev-parse', 'origin/main'), diverged);
  assert.equal(await r.git('rev-parse', 'HEAD'), local);
  await r.git('checkout', '--detach'); await r.act('fetch', { confirmed: false });
  assert.equal((await readHistory(r.path)).branch, '');
});
test('working snapshots detect repeated edits without status or HEAD changes', async t => {
  const r = await repo(t); await r.commit('file'); await r.file('file', 'first');
  const a = await readHistory(r.path); await r.file('file', 'second and longer'); const b = await readHistory(r.path);
  assert.equal(a.snapshot, b.snapshot); assert.notEqual(a.workingSnapshot, b.workingSnapshot);
});

test('concurrent mutations serialize and failed actions release the repository lock', async t => {
  const r = await repo(t); const head = await r.commit('root');
  const input = { action: 'tag', name: 'one', hash: head, expectedHead: head, expectedBranch: 'main', confirmed: true };
  const results = await Promise.allSettled([runAction(r.path, input), runAction(r.path, { ...input, name: 'two' })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(results.find(r => r.status === 'rejected').reason.message, /Another Git action/);
  await assert.rejects(r.act('reset', { mode: 'invalid' }), /Choose soft/);
  await r.act('branch', { name: 'after-failure' });
  await assert.rejects(r.act('fetch'), /No remotes/);
});
test('rebase conflicts can be continued or aborted', async t => {
  const r = await repo(t); await r.commit('file', 'base');
  await r.git('checkout', '-b', 'feature'); const feature = await r.commit('file', 'feature');
  await r.git('checkout', 'main'); const original = await r.commit('file', 'main');
  await assert.rejects(r.act('rebase', { hash: feature })); assert.equal(await operationState(r.path), 'rebase');
  await r.act('abort', { operation: 'rebase' }); assert.equal(await r.git('rev-parse', 'HEAD'), original);
  await assert.rejects(r.act('rebase', { hash: feature })); await r.file('file', 'resolved'); await r.git('add', 'file');
  await r.act('continue', { operation: 'rebase' }); assert.equal(await operationState(r.path), '');
  assert.equal((await readHistory(r.path)).branch, 'main');
});

test('working actions require confirmation and fresh state, stash untracked files and preserve HEAD', async t => {
  const r = await repo(t); const head = await r.commit('tracked', 'base');
  await r.file('tracked', 'staged'); await r.git('add', 'tracked'); await r.file('tracked', 'unstaged');
  await r.file('untracked', 'save me');
  for (const action of ['stash-working', 'reset-working', 'clean-working']) {
    await assert.rejects(r.act(action, { confirmed: false }), /Confirm/);
    await assert.rejects(r.act(action, { expectedWorkingSnapshot: 'stale' }), /Working tree changed/);
    await assert.rejects(r.act(action, { expectedHead: '0'.repeat(40) }), /HEAD or branch changed/);
  }
  const old = await readHistory(r.path); await r.file('tracked', 'newer edits');
  await assert.rejects(r.act('reset-working', { expectedWorkingSnapshot: old.workingSnapshot }), /Working tree changed/);
  await r.act('stash-working');
  assert.equal(await r.git('status', '--porcelain'), '');
  assert.equal(await r.git('rev-parse', 'HEAD'), head);
  await r.git('stash', 'apply', '--index');
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'newer edits');
  assert.equal(await r.git('show', ':tracked'), 'staged');
  assert.equal(await readFile(join(r.path, 'untracked'), 'utf8'), 'save me');
});
test('working reset discards tracked edits; clean only removes non-ignored untracked files', async t => {
  const r = await repo(t); await r.file('.gitignore', 'ignored\n');
  const head = await r.commit('tracked', 'base');
  await r.file('tracked', 'staged'); await r.git('add', 'tracked'); await r.file('tracked', 'unstaged');
  await r.file('added', 'staged addition'); await r.git('add', 'added');
  await r.file('untracked', 'delete only on clean'); await r.file('ignored', 'keep');
  await r.act('reset-working');
  assert.equal(await r.git('rev-parse', 'HEAD'), head);
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'base');
  assert.equal(await r.git('diff', '--cached'), '');
  await assert.rejects(readFile(join(r.path, 'added')), /ENOENT/);
  assert.equal(await readFile(join(r.path, 'untracked'), 'utf8'), 'delete only on clean');
  await r.file('tracked', 'keep edits');
  await r.act('clean-working');
  await assert.rejects(readFile(join(r.path, 'untracked')), /ENOENT/);
  assert.equal(await readFile(join(r.path, 'ignored'), 'utf8'), 'keep');
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'keep edits');
});
test('working actions handle unborn and detached HEAD and block in-progress operations', async t => {
  const r = await repo(t); await r.file('untracked', 'new');
  for (const action of ['stash-working', 'reset-working']) await assert.rejects(r.act(action), /first commit/);
  await r.act('clean-working'); await assert.rejects(readFile(join(r.path, 'untracked')), /ENOENT/);
  const head = await r.commit('tracked'); await r.git('checkout', '--detach');
  await r.file('tracked', 'edited'); await r.act('reset-working');
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'tracked');
  await r.file('tracked', 'edited again');
  await writeFile(join(r.path, '.git', 'MERGE_HEAD'), head + '\n');
  for (const action of ['stash-working', 'reset-working', 'clean-working']) await assert.rejects(r.act(action), /Finish or abort/);
});

test('stash actions require confirmation and reject stale selectors, snapshots and dirty worktrees', async t => {
  const r = await repo(t); await r.commit('tracked');
  await r.file('tracked', 'saved'); await r.git('stash', 'push');
  const hash = await r.git('rev-parse', 'stash@{0}');
  const input = { hash, stashName: 'stash@{0}' };
  for (const action of ['stash-apply', 'stash-pop', 'stash-drop', 'stash-branch']) {
    await assert.rejects(r.act(action, { ...input, name: 'restore', confirmed: false }), /Confirm/);
    await assert.rejects(r.act(action, { ...input, name: 'restore', expectedWorkingSnapshot: 'stale' }), /Working tree changed/);
    await assert.rejects(r.act(action, { ...input, name: 'restore', stashName: '--all' }), /Stash changed/);
  }
  await r.file('tracked', 'newer'); await r.git('stash', 'push');
  await assert.rejects(r.act('stash-drop', input), /Stash changed/);
  await r.file('tracked', 'precious');
  for (const action of ['stash-apply', 'stash-pop', 'stash-branch']) await assert.rejects(r.act(action, { ...input, stashName: 'stash@{1}', name: 'restore' }), /Commit or stash/);
  await r.act('stash-drop', { ...input, stashName: 'stash@{1}' });
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'precious');
  assert.equal((await r.git('stash', 'list', '--format=%H')).split('\n').length, 1);
  assert.notEqual(await r.git('rev-parse', 'stash@{0}'), hash);
});
test('apply keeps the selected stash; pop removes it only after successfully restoring files', async t => {
  for (const action of ['stash-apply', 'stash-pop']) {
    const r = await repo(t); const head = await r.commit('tracked');
    await r.file('tracked', 'saved'); await r.file('untracked', 'new');
    await r.git('stash', 'push', '-u');
    const hash = await r.git('rev-parse', 'stash@{0}');
    await r.act(action, { hash, stashName: 'stash@{0}' });
    assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'saved');
    assert.equal(await readFile(join(r.path, 'untracked'), 'utf8'), 'new');
    assert.equal(await r.git('rev-parse', 'HEAD'), head);
    assert.equal(await r.git('stash', 'list', '--format=%H'), action === 'stash-apply' ? hash : '');
  }
});
test('conflicting stash pop keeps the stash and blocks another apply until conflicts are resolved', async t => {
  const r = await repo(t); await r.commit('tracked', 'base\n');
  await r.file('tracked', 'stash edit\n'); await r.git('stash', 'push');
  const hash = await r.git('rev-parse', 'stash@{0}');
  await r.commit('tracked', 'conflicting edit\n');
  await assert.rejects(r.act('stash-pop', { hash, stashName: 'stash@{0}' }), /Stash kept/);
  assert.equal(await r.git('rev-parse', 'stash@{0}'), hash);
  assert.match(await r.git('status', '--porcelain'), /UU tracked/);
  await assert.rejects(r.act('stash-apply', { hash, stashName: 'stash@{0}' }), /Commit or stash/);
});
test('branch from stash restores its original base and index, validates names and protects ignored files', async t => {
  const r = await repo(t); const base = await r.commit('tracked', 'base');
  await r.file('tracked', 'staged'); await r.git('add', 'tracked');
  await r.file('tracked', 'unstaged'); await r.file('new', 'untracked');
  await r.git('stash', 'push', '-u');
  const hash = await r.git('rev-parse', 'stash@{0}');
  await r.commit('tracked', 'later');
  const input = { hash, stashName: 'stash@{0}' };
  for (const name of ['--bad', 'HEAD', 'bad..name', 'main']) await assert.rejects(r.act('stash-branch', { ...input, name }));
  assert.equal(await r.git('rev-parse', 'stash@{0}'), hash);
  await r.act('stash-branch', { ...input, name: 'restore' });
  assert.equal(await r.git('branch', '--show-current'), 'restore');
  assert.equal(await r.git('rev-parse', 'HEAD'), base);
  assert.equal(await r.git('show', ':tracked'), 'staged');
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'unstaged');
  assert.equal(await readFile(join(r.path, 'new'), 'utf8'), 'untracked');
  assert.equal(await r.git('stash', 'list'), '');

  await r.git('reset', '--hard'); await r.git('clean', '-fd');
  await r.file('tracked', 'saved'); await r.git('stash', 'push');
  const second = await r.git('rev-parse', 'stash@{0}');
  await r.git('rm', 'tracked'); await r.git('commit', '-m', 'remove tracked');
  await writeFile(join(r.path, '.git', 'info', 'exclude'), 'tracked\n');
  await r.file('tracked', 'precious ignored');
  await assert.rejects(r.act('stash-branch', { hash: second, stashName: 'stash@{0}', name: 'protected' }), /overwritten/);
  assert.equal(await readFile(join(r.path, 'tracked'), 'utf8'), 'precious ignored');
  assert.equal(await r.git('rev-parse', 'stash@{0}'), second);
});

test('adding a tag can push just that tag to a remote, and checks the remote before creating it', async t => {
  const r = await repo(t); const root = await r.commit('root');
  const bare = await mkdtemp(join(tmpdir(), 'graph-remote-')); t.after(() => rm(bare, { recursive: true, force: true }));
  await exec('git', ['init', '--bare', bare]);
  await assert.rejects(r.act('tag', { name: 'nope', push: true }), /No remotes configured/);
  assert.equal(await r.git('tag', '--list', 'nope'), '');
  await r.git('remote', 'add', 'origin', bare);
  await assert.rejects(r.act('tag', { name: 'nope2', push: true, remote: 'missing' }), /Choose which remote/);
  assert.equal(await r.git('tag', '--list', 'nope2'), '');
  const result = await r.act('tag', { name: 'v1', push: true });
  assert.match(result.message, /pushed to origin/);
  assert.equal((await exec('git', ['-C', bare, 'rev-parse', 'refs/tags/v1'])).stdout.trim(), root);
  await r.act('tag', { name: 'local-only' });
  await assert.rejects(exec('git', ['-C', bare, 'rev-parse', 'refs/tags/local-only']));
  // A failing push keeps the local tag and says so.
  await r.git('remote', 'set-url', 'origin', join(bare, 'does-not-exist'));
  await assert.rejects(r.act('tag', { name: 'v2', push: true }), /created locally, but pushing it to origin failed/);
  assert.equal(await r.git('rev-parse', 'v2'), root);
});

test('tags can be annotated with an optional message, or lightweight', async t => {
  const r = await repo(t); const root = await r.commit('root');
  await r.act('tag', { name: 'light', tagType: 'lightweight' });
  assert.equal(await r.git('cat-file', '-t', 'light'), 'commit');
  await r.act('tag', { name: 'note', tagType: 'annotated', message: 'Release one' });
  assert.equal(await r.git('cat-file', '-t', 'note'), 'tag');
  assert.equal(await r.git('tag', '-l', '--format=%(contents:subject)', 'note'), 'Release one');
  assert.equal(await r.git('rev-parse', 'note^{commit}'), root);
  await r.act('tag', { name: 'bare-note', tagType: 'annotated' });
  assert.equal(await r.git('cat-file', '-t', 'bare-note'), 'tag');
  await assert.rejects(r.act('tag', { name: 'bad', tagType: 'annotated', message: 'x\0y' }), /valid tag message/);
  assert.equal(await r.git('tag', '--list', 'bad'), '');
  // Annotated tags can be pushed too.
  const bare = await mkdtemp(join(tmpdir(), 'graph-remote-')); t.after(() => rm(bare, { recursive: true, force: true }));
  await exec('git', ['init', '--bare', bare]); await r.git('remote', 'add', 'origin', bare);
  await r.act('tag', { name: 'v9', tagType: 'annotated', message: 'Ship it', push: true });
  assert.equal((await exec('git', ['-C', bare, 'cat-file', '-t', 'refs/tags/v9'])).stdout.trim(), 'tag');
});

test('branch actions check out local and remote branches and merge them by name', async t => {
  const r = await repo(t); await r.commit('root');
  const remote = await mkdtemp(join(tmpdir(), 'graph-remote-')); t.after(() => rm(remote, { recursive: true, force: true }));
  await exec('git', ['init', '--bare', '-b', 'main', remote]);
  await r.git('remote', 'add', 'origin', remote);
  await r.git('checkout', '-b', 'feature/a'); const a = await r.commit('a');
  await r.git('checkout', '-b', 'only-remote'); const b = await r.commit('b');
  await r.git('push', 'origin', 'only-remote'); await r.git('checkout', 'main'); await r.git('branch', '-D', 'only-remote');
  await r.git('fetch', 'origin');
  const branchAct = (action, ref, hash) => r.act(action, { ref, hash });
  await assert.rejects(branchAct('checkout-branch', '-bad', a), /Choose a branch/);
  await assert.rejects(branchAct('checkout-branch', 'refs/heads/feature/a', b), /moved/);
  await assert.rejects(branchAct('checkout-branch', 'refs/heads/main', await r.git('rev-parse', 'main')), /already checked out/);
  await branchAct('checkout-branch', 'refs/heads/feature/a', a);
  assert.equal(await r.git('branch', '--show-current'), 'feature/a');
  await r.git('checkout', 'main');
  await branchAct('checkout-branch', 'refs/remotes/origin/only-remote', b);
  assert.equal(await r.git('branch', '--show-current'), 'only-remote');
  assert.equal(await r.git('rev-parse', '--abbrev-ref', 'only-remote@{upstream}'), 'origin/only-remote');
  await r.git('checkout', 'main'); await r.git('branch', '-D', 'only-remote');
  await r.git('branch', 'only-remote', a);
  await branchAct('checkout-branch', 'refs/remotes/origin/only-remote', b);
  assert.equal(await r.git('branch', '--show-current'), 'only-remote');
  assert.equal(await r.git('rev-parse', 'HEAD'), a);
  await assert.rejects(branchAct('checkout-branch', 'refs/remotes/origin/only-remote', b), /already checked out/);
  await r.git('checkout', 'main');
  await branchAct('merge-branch', 'refs/heads/feature/a', a);
  assert.equal(await r.git('rev-parse', 'HEAD'), a);
  await r.file('dirty', 'x'); await assert.rejects(branchAct('merge-branch', 'refs/remotes/origin/only-remote', b), /Commit or stash/);
});

test('pull-branch fetches one remote branch and merges it into the current branch', async t => {
  const r = await repo(t); await r.commit('root');
  const remote = await mkdtemp(join(tmpdir(), 'graph-remote-')); t.after(() => rm(remote, { recursive: true, force: true }));
  await exec('git', ['init', '--bare', '-b', 'main', remote]);
  await r.git('remote', 'add', 'origin', remote);
  await r.git('checkout', '-b', 'topic'); await r.commit('t1'); await r.git('push', '-u', 'origin', 'topic');
  const other = await mkdtemp(join(tmpdir(), 'graph-other-')); t.after(() => rm(other, { recursive: true, force: true }));
  await exec('git', ['clone', '-q', '-b', 'topic', remote, other]);
  const og = (...args) => exec('git', ['-C', other, '-c', 'user.name=O', '-c', 'user.email=o@example.invalid', ...args]);
  await writeFile(join(other, 'more'), 'x'); await og('add', '--all'); await og('commit', '-q', '-m', 'more'); await og('push', '-q', 'origin', 'topic');
  await r.git('fetch', 'origin'); // the user sees the new remote tip in the graph
  const old = await r.git('rev-parse', 'topic');
  const tip = await r.git('rev-parse', 'origin/topic');
  assert.notEqual(old, tip);
  await assert.rejects(r.act('pull-branch', { ref: 'refs/heads/topic', hash: old }), /Choose a branch/);
  await assert.rejects(r.act('pull-branch', { ref: 'refs/remotes/origin/topic', hash: old }), /moved/);
  const result = await r.act('pull-branch', { ref: 'refs/remotes/origin/topic', hash: tip });
  assert.match(result.message, /Pulled origin\/topic/);
  assert.equal(await r.git('rev-parse', 'HEAD'), tip);
  assert.match((await r.act('pull-branch', { ref: 'refs/remotes/origin/topic', hash: tip })).message, /up to date/);
});

test('fetch fast-forwards a clean current branch to its upstream and never merges', async t => {
  const remote = await repo(t); await remote.commit('base');
  const r = await repo(t); await r.git('remote', 'add', 'origin', remote.path); await r.git('fetch', 'origin'); await r.git('checkout', '-B', 'main', '--track', 'origin/main');
  assert.match((await runAction(r.path, { action: 'fetch' })).message, /up to date/);
  const next = await remote.commit('one'); const tip = await remote.commit('two');
  const result = await runAction(r.path, { action: 'fetch' });
  assert.match(result.message, /fast-forwarded "main" by 2 commits/);
  assert.equal(await r.git('rev-parse', 'HEAD'), tip);
  assert.notEqual(next, tip);
  const local = await r.commit('local'); await remote.commit('three');
  assert.match((await runAction(r.path, { action: 'fetch' })).message, /diverged/);
  assert.equal(await r.git('rev-parse', 'HEAD'), local);
  await r.git('checkout', '-b', 'no-upstream');
  assert.match((await runAction(r.path, { action: 'fetch' })).message, /no upstream/);
});

test('checking out an existing local branch from its remote can also pull, merging when diverged', async t => {
  const r = await repo(t); await r.commit('root');
  const remote = await mkdtemp(join(tmpdir(), 'graph-remote-')); t.after(() => rm(remote, { recursive: true, force: true }));
  await exec('git', ['init', '--bare', '-b', 'main', remote]);
  await r.git('remote', 'add', 'origin', remote);
  await r.git('checkout', '-b', 'ui'); await r.commit('ui1'); await r.git('push', '-u', 'origin', 'ui');
  const other = await mkdtemp(join(tmpdir(), 'graph-other-')); t.after(() => rm(other, { recursive: true, force: true }));
  await exec('git', ['clone', '-q', '-b', 'ui', remote, other]);
  const og = (...args) => exec('git', ['-C', other, '-c', 'user.name=O', '-c', 'user.email=o@example.invalid', ...args]);
  await writeFile(join(other, 'remote-file'), 'x'); await og('add', '--all'); await og('commit', '-q', '-m', 'remote work'); await og('push', '-q', 'origin', 'ui');
  await r.commit('local-only'); // local ui now has a commit the remote lacks
  await r.git('fetch', 'origin'); await r.git('checkout', 'main');
  const tip = await r.git('rev-parse', 'origin/ui');
  const result = await r.act('checkout-branch', { ref: 'refs/remotes/origin/ui', hash: tip, pull: true });
  assert.match(result.message, /Checked out "ui"\. Pulled origin\/ui into ui/);
  assert.equal(await r.git('branch', '--show-current'), 'ui');
  assert.equal((await r.git('show', '-s', '--format=%P', 'HEAD')).split(' ').length, 2);
  assert.equal(await r.git('merge-base', '--is-ancestor', tip, 'HEAD').then(() => 'yes'), 'yes');
});
