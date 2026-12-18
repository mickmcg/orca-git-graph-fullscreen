# Git Graph (Full Screen) for Orca

A full-screen Git graph for [Orca](https://onorca.dev). It opens as a normal editor tab, so you get the whole window for lanes, branch labels and commit details, instead of a narrow sidebar panel.

![Git Graph (Full Screen): coloured branch lanes, branch pills and an open commit details panel](assets/screenshots/cover.jpg)

This is a fork of [Ky1ezer0/orca-git-graph](https://github.com/Ky1ezer0/orca-git-graph) (MIT), which provides the history view, the confirmed Git actions and most of the plumbing. Thank you to the original author. The layout and look are inspired by the Git Graph experience in VS Code. This project is not affiliated with it and contains none of its code.

Requires Orca 1.4.274+ and Git.

## What's new in 1.4.1

- The Repository dropdown now shows the branch Git reports, so it updates right after a checkout and when the branch is switched outside Git Graph (terminal, AI agent).

## What's new in 1.4

- Side-by-side diffs in the diff tab, with an Inline toggle.
- The graph remembers the expanded commit, highlighted file, branch filter and scroll position when you return to the tab.
- Fixed "Load older commits" failing with "history answered with a non-JSON value" (broken in 1.3.0).

## Upgrading from 1.2

- Needs Orca 1.4.274 or newer (custom panel icon).
- The `+` tab-menu entry is gone, because Orca names its files `untitled-N.git-graph`. Use the **Open full screen** button at the top of the Git Graph sidebar panel instead.
- The toolbar **Pull** now also fast-forwards the current branch to its upstream when that is safe.

## Open it

- Open the **Git Graph** panel in Orca's right sidebar and click the **Open full screen** button at the top. This works in every project.
- Or run **Git Graph: Open** from Orca's command palette, if your Orca has one. It opens a tab named **Git Graph** for the active workspace.
- Once you have opened it in a project, **Git Graph** also shows up in that project's Cmd+P file search.

There is deliberately no entry in the tab bar `+` menu: Orca names files created there `untitled-N.git-graph` and puts them in your project root.

The command keeps its document in `.orca/git-graph/`, and adds that folder to your repository's local `.git/info/exclude`. It never edits your `.gitignore`.

## What it adds over the sidebar version

- **Full-screen editor tab**, with a tab icon and name.
- **Compact lane layout**: narrow 16px lanes, commits ordered by date, and merged-in branches that join an existing lane instead of opening duplicates. The graph column is capped at about 30% of the window.
- **Branch pills** with a lane-coloured icon block and outline, for local and remote branches.
- **Hover card** on a commit dot: the commit id, whether it is included in HEAD, and the branches that point at it.
- **File tree** for a commit: single-child folders collapse onto one line, with icons and `( +4 | -2 )` line counts.
- **Remembers your place**: the expanded commit, highlighted file, branch filter and scroll position come back when you return to the tab (for example after opening a file's diff in another tab).
- **Side-by-side diffs**: a file's diff tab opens as two columns (old on the left, new on the right) with the changed words highlighted. Use the toggle at the top right of the diff tab for the inline view; your choice is remembered.
- **Clickable parent hashes** that jump to the parent commit in the graph.
- **Branch pill menu**: right-click a branch for Checkout Branch (a remote-only branch gets a tracking local branch), Merge into current branch, Select in Branches Dropdown and Copy Branch Name.
- **Add Tag dialog** with annotated or lightweight tags, an optional message, and an optional **Push to remote** that pushes only that tag and never forces.
- The table never scrolls sideways: long groups of branch pills truncate instead of widening it.

![Full-width graph with inline commit details](assets/screenshots/overview.png)

![Hover card on a commit dot](assets/screenshots/hover-card.png)

![Add tag dialog with type, message and push option](assets/screenshots/add-tag.png)

## Git actions

Right-click a commit (or a branch pill, see above) for checkout, branch, merge, rebase, cherry-pick, revert, reset, drop, tag, and stash actions. Every action asks for confirmation, disables Git hooks and signing, and refuses to run on a dirty working tree where that would lose work. The toolbar **Pull** button fetches all remotes, then fast-forwards the current branch to its upstream when that is safe (clean working tree, no divergence); it never creates a merge commit. The one network write is the optional tag push described above, which you opt into per tag.

## Install

When this plugin is listed in Orca's community catalog, install it from Orca's plugin browser.

To run it from source:

1. Clone this repository.
2. Run `orca plugin dev load .` in its folder, and approve the access it asks for (read workspaces, its own storage).

## Develop

```bash
npm test                    # Node's built-in test runner, no dependencies
orca plugin validate .
```

`tests/ui-fixture.js` mocks the Orca frame API with demo data. Load `src/panel.html` with it in a browser to work on the UI without a real repository.

## Licence

MIT. See [LICENSE](LICENSE). The original work is copyright Kylez; changes in this fork are copyright Mick McGuinness.
