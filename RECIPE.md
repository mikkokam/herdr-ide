# Herdr IDE

A file tree with project search in Herdr's right panel, and a tabbed editor pane beside the terminals: one click on a file opens it, Cmd-F finds in it, Cmd-S saves it. No language servers.

![Herdr IDE](preview.png)

## What you see

- **The Files panel**, in the panel stack where Herdr's `files` sits: a 42px header ("Files" and the folder's name), a search field, then the tree of the focused terminal's folder with git marks (A, M, D, U) as in Herdr's `files`.
- **Search results**, in place of the tree while the field has text: one row per file (relative path and match count), then one row per match (line number and the trimmed line), at most 1,000 matches.
- **The editor pane**, split off to the right of the focused pane the first time a file is opened in a tab: a tab strip (file name, the parent folder when two open files share a name, × or ● when unsaved), a path bar (path, "read-only" for files on another machine, Reload on a conflict, Preview or Edit for Markdown and SVG, Save while unsaved), a bar asking "Save changes to <name> before closing?" (or "to n files", with their names) with Cancel, Discard and Save while a close waits on unsaved tabs, then the editor with syntax highlighting, line numbers and folding.
- **The preview**, in place of the editor for a file that is not text, and for an SVG until Edit: a bar with "Open in default app", then for png, jpg, gif, webp and SVG the image at its natural size or the pane's width, whichever is smaller; for a PDF its pages at the pane's width, at most 50, with "First 50 of n pages." under a longer one; for anything else "Not a text file." An SVG with unsaved edits adds "Showing the saved file." On another machine the bar says previews and Open in default app work only for files on this computer, and an SVG there opens in Edit; on Linux and Windows the bar says they need macOS.
- **The find bar**, under the path bar after Cmd-F: the query, "n of m" or "No results", ↑, ↓ and ×.
- **The right-click menu** on a tree row, in five groups: New file, New folder; Open, Open in Zed, Open with default app (files only; folders get Open in Zed); Reveal in Finder; Copy path, Copy relative path; Rename, Delete. A right-click on the tree's empty space opens a menu with only New file and New folder, for the root. A right-click on an editor tab opens a menu with Close, Close others, Close all and Close saved.
- **The name field**, a tree row with an accent-bordered input, for New file and New folder at the top of the folder the item goes in, for Rename in place of the row; a red line under it says why a name was refused.
- **The Delete dialog**: "Move <name> to the Trash?", the relative path and "You can put it back from the Trash.", Cancel and Move to Trash; an error from `trash` replaces the text.

## How it behaves

- A click on a file opens it in the active tab's editor pane, or splits one off when the tab has none. A file already open is brought to the front. A click on a search match opens the file with that match selected.
- Search is fixed-string and smart-case (a capital letter makes it match case), runs 200 ms after typing stops, uses `rg` when the machine has it (so `.gitignore` applies) and `grep` otherwise. Esc in the field clears it and brings the tree back.
- Cmd-F opens the find bar, seeded with the selection when it is on one line. Typing selects the first match at or after the cursor; Enter or Cmd-G goes to the next, Shift-Enter or Cmd-Shift-G to the previous, wrapping; Esc closes the bar and returns to the editor.
- Selecting text in the editor with the mouse leaves the clipboard as it was; Cmd-C copies the selection.
- Cmd-S saves. A file changed on disk reloads when the buffer is clean; when it is dirty, Save reports the conflict and Reload discards the edits. Middle-click closes a tab, and so does Cmd-W while the editor pane has the keyboard, instead of closing the Herdr tab.
- Closing an editor tab never drops an unsaved edit without an answer. Close, Close others, Close all, ×, middle-click and Cmd-W close saved tabs at once; unsaved ones stay open behind the bar, which asks once for all of them. Save writes each and closes it, keeping open any tab whose save failed (its error shows) or that changed again meanwhile; Discard closes them; Cancel keeps them. Enter is Save and Esc is Cancel while the bar has the keyboard. Close saved never asks.
- New file and New folder made from a folder row go inside it, from a file row beside it; the folder opens if it was closed. Enter creates, Esc cancels. A new file opens in the editor. A name with `/`, `.`, `..` or only spaces, or one already taken, is refused.
- Rename selects a file's name up to its extension, a folder's whole name. A taken name is refused, except the same name in another case. Open editor tabs for the renamed path, or for files under a renamed folder, take the new path.
- Delete runs `/usr/bin/trash` after the dialog's confirmation, so the item can be put back from the Trash; open editor tabs for it, or for files under it, close, and unsaved ones ask first; Save writes the file back.
- Files on another machine open read-only, since `writeTextFile` writes only on this computer.
- A file is not text when its extension is png, jpg, gif, webp, pdf or a known binary format, or when it holds a NUL byte or fails to decode as UTF-8. Open in default app runs `open <path>`.
- New, Rename and Delete are on local files only, as the menu is.
- A PDF is rendered once per path, mtime and size, through PDFKit (`osascript -l JavaScript`).
- `herdr-app do herdr-ide.open:<path>` or `herdr-ide.open:<path>:<line>` opens a local file, given by its absolute path, in the shown editor pane, so a script or an agent can show you a file.
- Each editor pane remembers its open files per Herdr tab in `localStorage`.
- While the editor has the keyboard, the tree stays on the last terminal's folder.

## Built from

- **Mod** `mods/herdr-ide/`, one mod in five roles chosen by `props.role`: `files` (the layout block), `editor` (`pane.split`), `menu` and `tabs` (popups), `trash` (a dialog). `files.js` is a `mod.clone` of Herdr's `files` (0.1.16) with search, the open routing and the menu added; `editor.js` started from Herdr's `editor` (0.1.16).
- **Layout** `layouts/main-ide.json`: Herdr's `main` (0.1.16) with the `files` block's content set to `{ "mod": "herdr-ide", "props": { "role": "files" } }`.
- **herdr**: `panes`, `focused`, `spaces`, `run` (`pane.split`, `pane.focus`), `shared` / `setShared` (`herdr-ide.open`, `herdr-ide.previews`, `herdr-ide.edit` from the menu to the tree, `herdr-ide.moved` from a rename or delete to the editor panes, `herdr-ide.close` from a tab's menu to its editor pane), `nextCommand` (`open:`, `close`), `openOverlay`, `closeOverlay`, `exec`, `readTextFile`, `writeTextFile`, `watchFolder`, `appHome`, `window`.
- **Keys** `mods/herdr-ide/keys.json`, merged into the person's `keys.json`.
- **gpui-kit**: `image` for previews.

## Watch out

- Herdr refuses imports across mod folders, so everything lives in one mod. The mod addresses itself by name in `open.js` (`MOD`); an install under another folder name must change that constant and the layout's `mod`.
- To use your own layout instead of `main-ide`, set its `files` block's content as above.
- A mod pane cannot set its header title, so the editor pane's header reads `herdr-ide`.
- `herdr-app ls` does not list mod panes.
- `herdr-ide.open` reaches only an editor pane that is shown; with none in the shown tab, it does nothing.
- Search runs `rg` from the app's own PATH: a Homebrew `rg` the login shell finds is used, a shell alias or function is not.
- Delete needs `/usr/bin/trash`, which macOS has from 15; on an older macOS the dialog shows the error and nothing is deleted.
- Cmd-W needs the mod's `keys.json` section merged: Herdr resolves its `global` `cmd-w` (`tab.close`, which the macOS menu bar also carries) before a mod's `on_key_down`, so without the section Cmd-W closes the Herdr tab, and the space with its last tab. The section applies whenever any herdr-ide view has the keyboard. The editor closes its tab when its own pane is focused and runs `tab.close` otherwise, so Cmd-W in the search field while the editor pane is the focused pane closes an editor tab. A tab is meant to hold one editor pane; with two, one Cmd-W closes a tab in each.
- A mouse selection in the editor reaches the clipboard on release, whether from Herdr's `copy_on_select` or the native editor (not confirmed). The editor puts back the text the clipboard held when the button went down, 50 ms after release. A non-text clipboard, such as an image, cannot be put back and is replaced.
- Closing the editor pane, its Herdr tab or its space drops unsaved edits without asking: Herdr gives a mod no way to hold a close.
- "Open in Zed" runs `open -a Zed`; it does nothing without Zed installed, and nothing on Linux or Windows.
- `image()` reads only paths inside the app folder, so previews go through `~/.config/herdr-app/cache/herdr-ide/`: a symlink to each image, a folder of page PNGs for each PDF. Each new preview removes the older versions of its file, then the least recently opened entries until the cache is under `CACHE_LIMIT_KB` (`cache.js`). Previews open in a tab that shows an editor pane, and the one just written, are never removed, so they can hold the cache over the limit. Deleting the folder is safe.
- Changes on disk to an open image or PDF show only after the tab is closed and opened again.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/herdr-ide` passes.
- `herdr-app do layout.switch '{"name":"main-ide"}'` shows the Files panel with a search field.
- A click on a file splits off one editor pane; a second file opens as a second tab in it.
- Typing a word in the search field lists matches; a click on one opens the file with the match selected.
- Cmd-F, a query and Enter step through matches; Cmd-S writes the file.
- `herdr-app do herdr-ide.open:$PWD/README.md:3` with an editor pane shown opens README.md at line 3.
- `herdr-app do herdr-ide.open:$PWD/preview.png` with an editor pane shown shows the image and Open in default app; a PDF opened the same way shows its pages.
- Right-click a folder, New file, a name and Enter: the file exists in that folder and is open in the editor; New folder from a file row makes the folder beside the file.
- Rename an open file: its tab shows the new name and Cmd-S writes to the new path.
- Delete an open file and confirm: it is in the Trash and its tab is gone.
- Cmd-W in the editor closes the active editor tab and leaves the Herdr tab open; on an unsaved tab it shows the Save, Discard, Cancel bar.
- A right-click on an editor tab, Close all, with one tab unsaved: the saved tabs close, the bar names the unsaved one, and Save writes it and closes it.
