import { splitRows, changedSpan } from './diff-rows.mjs';

let current, layout = 'split';
function node(tag, className, text) { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; }

function renderUnified(text) {
  let old = 0, next = 0, inHunk = false;
  const fragment = document.createDocumentFragment();
  for (const line of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (line.startsWith('diff ')) inHunk = false;
    if (hunk) { old = Number(hunk[1]); next = Number(hunk[2]); inHunk = true; }
    const kind = hunk ? 'hunk' : inHunk && line.startsWith('+') ? 'add' : inHunk && line.startsWith('-') ? 'remove' : '';
    const row = node('div', 'patch-line ' + kind);
    const before = node('span', 'patch-number'), after = node('span', 'patch-number'), code = node('span', 'patch-code', line);
    before.setAttribute('aria-hidden', 'true'); after.setAttribute('aria-hidden', 'true');
    if (inHunk && !hunk && /^[ +\-]/.test(line)) { if (kind !== 'add') before.textContent = old++; if (kind !== 'remove') after.textContent = next++; }
    row.append(before, after, code); fragment.append(row);
  }
  return fragment;
}

// One half of a side-by-side row: line number plus code, with the changed words emphasised.
function cell(side, span) {
  const wrap = document.createDocumentFragment();
  const kind = side ? side.kind || 'ctx' : 'blank';
  const number = node('span', 'split-number ' + kind, side ? String(side.number) : '');
  number.setAttribute('aria-hidden', 'true');
  const code = node('span', 'split-code ' + kind);
  if (side && span && span[1] > span[0] && (span[0] > 0 || span[1] < side.text.length)) {
    code.append(side.text.slice(0, span[0]));
    code.append(node('mark', side.kind, side.text.slice(span[0], span[1])));
    code.append(side.text.slice(span[1]));
  } else code.textContent = side ? side.text : '';
  wrap.append(number, code);
  return wrap;
}
function renderSplit(text) {
  const fragment = document.createDocumentFragment();
  for (const item of splitRows(text)) {
    if (item.hunk !== undefined || item.meta !== undefined) {
      // The file name is already in the page header; keep only hunks and "no newline" notes.
      if (item.meta !== undefined && !item.meta.startsWith('\\')) continue;
      fragment.append(node('div', 'split-full ' + (item.hunk !== undefined ? 'hunk' : 'meta'), item.hunk ?? item.meta));
      continue;
    }
    const spans = item.left?.kind === 'remove' && item.right?.kind === 'add' ? changedSpan(item.left.text, item.right.text) : {};
    const row = node('div', 'split-row');
    row.append(cell(item.left, spans.old), cell(item.right, spans.new));
    fragment.append(row);
  }
  return fragment;
}

function render(value) {
  if (!value || value.version !== 1 || !['file', 'repository', 'revision', 'capturedAt', 'text'].every(key => typeof value[key] === 'string') || value.text.length > 100000) throw new Error('This is not a valid Git Graph diff snapshot. Open a file from the graph again.');
  current = value;
  document.getElementById('title').textContent = value.file;
  document.getElementById('metadata').textContent = value.repository + ' · ' + (value.revision === 'working-tree' ? 'Working tree against HEAD' : 'Commit ' + value.revision.slice(0, 12) + ' against its first parent (empty tree for a root commit)') + ' · Captured ' + new Date(value.capturedAt).toLocaleString();
  document.getElementById('diff-notice').textContent = [value.note || '', value.truncated ? 'Diff truncated at 64 KB.' : '', !value.text ? 'No textual changes.' : '', 'Snapshot only. Click the file in Git Graph again to refresh.'].filter(Boolean).join(' ');
  const patch = document.getElementById('patch');
  patch.className = layout === 'split' ? 'split' : '';
  patch.replaceChildren(layout === 'split' ? renderSplit(value.text) : renderUnified(value.text));
}
function show(value) { try { render(value); } catch (error) { document.getElementById('patch').replaceChildren(); document.getElementById('diff-notice').textContent = error.message; } }

function setLayout(next, save = true) {
  layout = next === 'unified' ? 'unified' : 'split';
  document.getElementById('layout-split').setAttribute('aria-pressed', String(layout === 'split'));
  document.getElementById('layout-unified').setAttribute('aria-pressed', String(layout === 'unified'));
  if (current) show(current);
  if (save) window.orca?.plugin?.request('diff-layout-save', { layout }, { timeoutMs: 10000 }).catch(() => {});
}
document.getElementById('layout-split').addEventListener('click', () => setLayout('split'));
document.getElementById('layout-unified').addEventListener('click', () => setLayout('unified'));
// Remembered across diff tabs and sessions; a failure just leaves the default.
window.orca?.plugin?.request('diff-layout', {}, { timeoutMs: 10000 }).then(result => setLayout(result?.layout, false), () => {});

try {
  const session = await window.orca.document.session({ decode: content => { try { return content.kind === 'text' ? JSON.parse(content.text) : null; } catch { return null; } }, encode: value => ({ kind: 'text', text: JSON.stringify(value) }) });
  show(session.value); session.onReplace(show);
  window.addEventListener('pagehide', () => session.dispose());
} catch (error) { document.getElementById('diff-notice').textContent = error.message; }
