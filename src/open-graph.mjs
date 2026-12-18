import { mkdir, writeFile, readFile, lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { git } from './git.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ensureLocalExclude, orcaCommand, diffPluginKey } from './diff-cache.mjs';

const exec = promisify(execFile);

// The editor matches this exact file name, so its tab reads "Git Graph" instead of "untitled-3.git-graph".
export const GRAPH_FILE_NAME = 'Git Graph';
const FOLDER = '.orca/git-graph/';

// Creates (once) a stable, locally git-excluded file for the graph editor to open; returns its path.
export async function prepareGraphFile(workspacePath, signal) {
  const root = await realpath((await git(workspacePath, ['rev-parse', '--show-toplevel'], { signal })).replace(/\r?\n$/, ''));
  for (const directory of [join(root, '.orca'), join(root, FOLDER)]) {
    try { await mkdir(directory, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!(await lstat(directory)).isDirectory()) throw new Error('.orca/git-graph must be a real directory, not a symlink.');
  }
  await ensureLocalExclude(root, FOLDER, signal);
  const file = join(root, FOLDER, GRAPH_FILE_NAME);
  // The file records its project, so the editor tab opens on the right repository whatever Orca's current context is.
  const content = JSON.stringify({ version: 1, workspace: root }) + '\n';
  try { await writeFile(file, content, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let recorded; try { recorded = JSON.parse(await readFile(file, 'utf8')).workspace; } catch { recorded = undefined; }
    if (recorded !== root) await writeFile(file, content, { mode: 0o600 });
  }
  return file;
}

// Orca has no host call that needs no extra permission, so, like the diff tabs, open the file through Orca's own CLI.
export async function openGraphEditor(file, signal) {
  const command = orcaCommand();
  const options = { signal, timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true };
  try {
    const listing = JSON.parse((await exec(command, ['plugin', 'list', '--json'], options)).stdout);
    if (!listing.ok) throw new Error(listing.error?.message || 'Could not find the installed Git Graph plugin.');
    const key = diffPluginKey(listing.result.plugins);
    const result = JSON.parse((await exec(command, ['plugin', 'open', key, '--editor', file, '--json'], options)).stdout);
    if (!result.ok) throw new Error(result.error?.message || 'Orca could not open the Git Graph tab.');
  } catch (error) {
    let message = error.message;
    try { message = JSON.parse(error.stdout).error?.message || message; } catch {}
    throw new Error('Could not open Git Graph: ' + message);
  }
}
