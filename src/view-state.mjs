import { createHash } from 'node:crypto';

// Remembers which commit, file, branch filter and scroll position a Git Graph view had open, so a tab Orca rebuilds
// (for example after you look at a file's diff in another tab) comes back as you left it.
const HASH = /^[0-9a-f]{40,64}$/;
const text = (value, max) => typeof value === 'string' && value.length <= max && !value.includes('\0') ? value : '';

export function cleanView(value) {
  const view = value && typeof value === 'object' ? value : {};
  return {
    selected: view.selected === 'working-tree' || HASH.test(view.selected) ? view.selected : '',
    file: text(view.file, 1000),
    ref: text(view.ref, 500),
    scroll: Number.isFinite(view.scroll) ? Math.min(Math.max(Math.round(view.scroll), 0), 1e7) : 0
  };
}
export function viewKey(path, surface) {
  return 'view:' + createHash('sha256').update((surface === 'editor' ? 'editor' : 'sidebar') + '\0' + path).digest('hex').slice(0, 32);
}
export async function readView(orca, path, surface) {
  return cleanView(await orca.storage.get(viewKey(path, surface)));
}
export async function saveView(orca, path, surface, value) {
  const view = cleanView(value);
  await orca.storage.set(viewKey(path, surface), view);
  return view;
}
