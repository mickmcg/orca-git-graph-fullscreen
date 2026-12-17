import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareGraphFile, GRAPH_FILE_NAME } from './open-graph.mjs';
const exec = promisify(execFile);

test('the graph file is created once, named for the tab, and kept out of git status', async t => {
  const path = await mkdtemp(join(tmpdir(), 'graph-open-')); t.after(() => rm(path, { recursive: true, force: true }));
  const git = async (...args) => (await exec('git', ['-C', path, ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })).stdout.trim();
  await git('init', '-b', 'main');
  const file = await prepareGraphFile(path);
  assert.ok(file.endsWith('/.orca/git-graph/' + GRAPH_FILE_NAME));
  assert.equal(GRAPH_FILE_NAME, 'Git Graph');
  assert.equal(await readFile(file, 'utf8'), '{"version":1}\n');
  assert.equal(await git('status', '--porcelain', '--untracked-files=all'), '');
  // A second call reuses the file and does not duplicate the exclude rule.
  assert.equal(await prepareGraphFile(path), file);
  const exclude = await readFile(join(path, '.git', 'info', 'exclude'), 'utf8');
  assert.equal(exclude.split('\n').filter(line => line === '/.orca/git-graph/').length, 1);
});
