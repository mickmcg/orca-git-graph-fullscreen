// Turns git's unified diff text into side-by-side rows: { left, right } pairs for changes and context,
// { hunk } for "@@" headers and { meta } for the file header lines. Pure, so it can be tested without a browser.
export function splitRows(text) {
  const rows = [];
  let old = 0, next = 0, inHunk = false, removed = [], added = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) rows.push({ left: removed[i] || null, right: added[i] || null });
    removed = []; added = [];
  };
  for (const line of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (line.startsWith('diff ')) { flush(); inHunk = false; }
    if (hunk) { flush(); old = Number(hunk[1]); next = Number(hunk[2]); inHunk = true; rows.push({ hunk: line }); continue; }
    if (!inHunk) { if (line) rows.push({ meta: line }); continue; }
    if (line.startsWith('+')) added.push({ number: next++, text: line.slice(1), kind: 'add' });
    else if (line.startsWith('-')) removed.push({ number: old++, text: line.slice(1), kind: 'remove' });
    else if (line.startsWith('\\')) { flush(); rows.push({ meta: line }); }
    else if (line.startsWith(' ')) { flush(); rows.push({ left: { number: old++, text: line.slice(1), kind: '' }, right: { number: next++, text: line.slice(1), kind: '' } }); }
    else if (line) { flush(); rows.push({ meta: line }); }
  }
  flush();
  return rows;
}

// Splits a changed line pair into [common prefix, changed middle, common suffix] so the changed words can be emphasised.
export function changedSpan(oldText, newText) {
  let start = 0;
  while (start < oldText.length && start < newText.length && oldText[start] === newText[start]) start++;
  let endOld = oldText.length, endNew = newText.length;
  while (endOld > start && endNew > start && oldText[endOld - 1] === newText[endNew - 1]) { endOld--; endNew--; }
  return { old: [start, endOld], new: [start, endNew] };
}
