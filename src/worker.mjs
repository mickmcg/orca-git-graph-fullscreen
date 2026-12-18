import { openCachedDiff } from './diff-cache.mjs';
import { readConfiguration, changeConfiguration, readPreferences, savePreferences } from './repository-settings.mjs';
import { runAction, operationState } from './actions.mjs';
import { prepareGraphFile, openGraphEditor } from './open-graph.mjs';
import { realpath } from 'node:fs/promises';
import { readHistory, readDetails, readDiff, readWorkingDetails, readWorkingDiff } from './git.mjs';

export default function activate(orca) {
  async function list() {
    const result = await orca.host.call('workspace.list');
    const workspaces = result.workspaces.filter(item => item.hostId == null || item.hostId === 'local');
    return { workspaces, truncated: result.truncated, remoteCount: result.workspaces.length - workspaces.length };
  }
  async function selected(input) {
    if (!input || typeof input !== 'object' || typeof input.workspaceId !== 'string') throw new Error('Choose a local Git workspace.');
    const { workspaces } = await list();
    const workspace = workspaces.find(item => item.id === input.workspaceId);
    if (!workspace) throw new Error('This local workspace is no longer available. Refresh the workspace list.');
    return workspace.path;
  }
  function handle(name, callback) {
    orca.panels.handle(name, async (input, { signal }) => {
      const output = await callback(input, signal);
      if (Buffer.byteLength(JSON.stringify(output), 'utf8') > 900000) throw new Error('This result is too large for Orca. Try a narrower history filter.');
      return output;
    });
  }
  handle('workspaces', async input => {
    const [result, context] = await Promise.all([list(), orca.host.call('workspace.readContext')]);
    // A full-screen tab names the project its file belongs to; that beats guessing from Orca's current context.
    const wanted = typeof input?.workspace === 'string' && input.workspace ? await realpath(input.workspace).catch(() => '') : '';
    let own;
    if (wanted) for (const w of result.workspaces) if (await realpath(w.path).catch(() => '') === wanted) { own = w; break; }
    // Prefer the focused workspace's id; name + branch alone is ambiguous (many projects are "main" on "main").
    const focused = result.workspaces.find(w => context?.workspaceId != null && w.id === context.workspaceId);
    const matches = result.workspaces.filter(w => w.name === context?.displayName && w.branch === context?.branch);
    return { ...result, selectedId: own?.id ?? focused?.id ?? (matches.length === 1 ? matches[0].id : null) };
  });
  handle('history', async (input, signal) => {
    const path = await selected(input);
    const preferences = await readPreferences(orca);
    return { ...await readHistory(path, { ...input, ...preferences, signal }), operation: await operationState(path) };
  });
  handle('preferences', async input => { await selected(input); return readPreferences(orca); });
  handle('preferences-save', async input => { await selected(input); return savePreferences(orca, input.preferences); });
  handle('configuration', async input => readConfiguration(await selected(input)));
  handle('configuration-change', async input => changeConfiguration(await selected(input), input));
  handle('open-diff', async (input, signal) => openCachedDiff(await selected(input), input, signal));
  handle('action', async input => runAction(await selected(input), input));
  handle('details', async (input, signal) => readDetails(await selected(input), input.hash, signal));
  handle('diff', async (input, signal) => readDiff(await selected(input), input.hash, input.file, signal));
  handle('working-details', async (input, signal) => readWorkingDetails(await selected(input), signal));
  handle('working-diff', async (input, signal) => readWorkingDiff(await selected(input), input.file, signal));
  // Opens the graph as a full editor tab named "Git Graph" in the active workspace.
  async function openGraph() {
    const [{ workspaces }, context] = await Promise.all([list(), orca.host.call('workspace.readContext')]);
    const matches = workspaces.filter(w => w.id === context?.workspaceId || (context?.workspaceId == null && w.name === context?.displayName && w.branch === context?.branch));
    if (matches.length !== 1) throw new Error('Open a local Git workspace first, then run Git Graph: Open.');
    await openGraphEditor(await prepareGraphFile(matches[0].path));
    return 'Opened Git Graph.';
  }
  orca.commands.register('git-graph.open', openGraph);
  orca.panels.handle('open-graph', async () => ({ message: await openGraph() }));
}
