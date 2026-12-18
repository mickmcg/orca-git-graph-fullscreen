import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanView, viewKey, readView, saveView } from './view-state.mjs';

test('view state keeps only well-formed values', () => {
  const hash = 'a'.repeat(40);
  assert.deepEqual(cleanView({ selected: hash, file: 'a/b.txt', ref: 'refs/heads/x', scroll: 120.4 }), { selected: hash, file: 'a/b.txt', ref: 'refs/heads/x', scroll: 120 });
  assert.deepEqual(cleanView({ selected: 'working-tree' }), { selected: 'working-tree', file: '', ref: '', scroll: 0 });
  assert.deepEqual(cleanView({ selected: '--bad', file: 'x'.repeat(2000), ref: 'a\0b', scroll: -5 }), { selected: '', file: '', ref: '', scroll: 0 });
  assert.deepEqual(cleanView(null), { selected: '', file: '', ref: '', scroll: 0 });
  assert.deepEqual(cleanView({ scroll: Infinity }).scroll, 0);
});
test('sidebar and editor views of one project are stored separately and round-trip', async () => {
  assert.notEqual(viewKey('/p', 'editor'), viewKey('/p', 'sidebar'));
  assert.notEqual(viewKey('/p', 'editor'), viewKey('/q', 'editor'));
  const data = new Map(); const orca = { storage: { get: async key => data.get(key), set: async (key, value) => { data.set(key, value); } } };
  const view = await saveView(orca, '/p', 'editor', { selected: 'b'.repeat(40), file: 'f', ref: '', scroll: 9 });
  assert.deepEqual(await readView(orca, '/p', 'editor'), view);
  assert.deepEqual(await readView(orca, '/p', 'sidebar'), { selected: '', file: '', ref: '', scroll: 0 });
});
