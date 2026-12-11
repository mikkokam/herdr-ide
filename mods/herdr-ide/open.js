// Opens a file in the active tab's editor pane, splitting one off only when the tab has none.
import { panes, focused, run, shared, setShared } from "herdr";

// The mod's folder name: pane.split and openOverlay address the mod by it, so a renamed install changes it here.
export const MOD = "herdr-ide";
export const OPEN = `${MOD}.open`;
// The previews each tab's editor pane shows, { [tab]: { [file]: cache entry } }; localStorage would not do, since it is scoped by props.
export const PREVIEWS = `${MOD}.previews`;
// The menu asks the tree for an inline name, { action: "file" | "folder" | "rename", path, root, dir, seq }.
export const EDIT = `${MOD}.edit`;
// An editor tab's menu, or the list of tabs scrolled out of view, asks that tab's editor pane to act on its tabs,
// { tab, file, on, action: "select" | "close" | "others" | "all" | "saved", seq }.
export const TABS = `${MOD}.tabs`;
// The last paths renamed or trashed, [{ from, to (null when trashed), seq }], so the tree and editor panes follow them;
// a list, so a pane that renders late still sees every move.
export const MOVED = `${MOD}.moved`;

export function announceMove(from, to) {
    const moves = /** @type {{ from: string, to: string | null, seq: number }[]} */ (shared(MOVED) ?? []);
    const seq = Math.max(Date.now(), (moves.at(-1)?.seq ?? 0) + 1);
    setShared(MOVED, [...moves.slice(-19), { from, to, seq }]);
}

// The moves after `seen`, oldest first, and the seq to remember.
export function movesSince(seen) {
    const moves = /** @type {{ from: string, to: string | null, seq: number }[]} */ (shared(MOVED) ?? []);
    return { moves: moves.filter(m => seen === null || m.seq > seen), last: moves.at(-1)?.seq ?? seen };
}

// `line` is 1-based; `find` is selected on that line when given.
export function openInEditor(file, on = null, line = null, find = null) {
    const tab = focused()?.tab ?? null;
    const pane = panes().find(p => p.mod === MOD && p.tab === tab);
    if (!pane) return run("pane.split", { direction: "right", mod: MOD, props: { role: "editor", tab, file, on, line, find } });
    setShared(OPEN, { tab, file, on, line, find, seq: Date.now() });
    run("pane.focus", { pane: pane.pane });
}
