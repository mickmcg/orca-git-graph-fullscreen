import test from 'node:test';
import assert from 'node:assert/strict';
import { splitRows } from './diff-rows.mjs';

const patch = ['diff --git a/f b/f', 'index 1..2 100644', '--- a/f', '+++ b/f', '@@ -80,4 +80,5 @@ class X', ' keep', '-old one', '-old two', '+new one', '+new two', '+new three', ' tail', '\\ No newline at end of file', ''].join('\n');

test('side-by-side rows pair removals with additions and keep line numbers', () => {
  const rows = splitRows(patch);
  assert.deepEqual(rows.filter(r => r.meta).map(r => r.meta), ['diff --git a/f b/f', 'index 1..2 100644', '--- a/f', '+++ b/f', '\\ No newline at end of file']);
  assert.equal(rows.find(r => r.hunk).hunk, '@@ -80,4 +80,5 @@ class X');
  const body = rows.filter(r => r.left || r.right);
  assert.equal(body.length, 5);
  assert.deepEqual(body[0], { left: { number: 80, text: 'keep', kind: '' }, right: { number: 80, text: 'keep', kind: '' } });
  assert.deepEqual([body[1].left, body[1].right].map(c => [c.number, c.text, c.kind]), [[81, 'old one', 'remove'], [81, 'new one', 'add']]);
  assert.deepEqual([body[2].left, body[2].right].map(c => [c.number, c.text]), [[82, 'old two'], [82, 'new two']]);
  assert.equal(body[3].left, null);
  assert.deepEqual([body[3].right.number, body[3].right.text], [83, 'new three']);
  assert.deepEqual(body[4].left, { number: 83, text: 'tail', kind: '' });
  assert.deepEqual(body[4].right, { number: 84, text: 'tail', kind: '' });
});
test('lines that look like headers inside a hunk are code, and several hunks restart numbering', () => {
  const rows = splitRows(['diff --git a/f b/f', '--- a/f', '+++ b/f', '@@ -1,2 +1,1 @@', '--- not a header', ' x', '@@ -10 +9 @@', '+++ also code'].join('\n'));
  const body = rows.filter(r => r.left || r.right);
  assert.deepEqual([body[0].left.text, body[0].left.kind, body[0].right], ['-- not a header', 'remove', null]);
  assert.equal(body[1].left.number, 2); assert.equal(body[1].right.number, 1);
  assert.deepEqual([body[2].right.number, body[2].right.text, body[2].left], [9, '++ also code', null]);
  assert.deepEqual(splitRows(''), []);
});

test('changedSpan marks only the differing middle of a pair', async () => {
  const { changedSpan } = await import('./diff-rows.mjs');
  assert.deepEqual(changedSpan('Integer id = 1;', 'Number id = 1;'), { old: [0, 5], new: [0, 4] });
  assert.deepEqual(changedSpan('abcXdef', 'abcYYdef'), { old: [3, 4], new: [3, 5] });
  assert.deepEqual(changedSpan('same', 'same'), { old: [4, 4], new: [4, 4] });
  assert.deepEqual(changedSpan('', 'added'), { old: [0, 0], new: [0, 5] });
});
