import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { app, find, draw, makeCx, settle } from "./fake-herdr.js";

const { EditorPane } = await import("../mods/herdr-ide/editor.js");
const { openInEditor } = await import("../mods/herdr-ide/open.js");

const NAMES = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "f.txt"];
let root, cx, editor;

beforeEach(async () => {
    root = realpathSync(mkdtempSync(`${tmpdir()}/editor-tabs-`));
    for (const name of [...NAMES, "g.txt"]) writeFileSync(`${root}/${name}`, name);
    Object.assign(app, { shared: {}, overlays: [], runs: [], props: null, tasks: [], errors: [], commands: [], scrolled: [] });
    app.panes = [{ pane: "p2", tab: "t1", cwd: root, mod: "herdr-ide" }];
    app.focused = { space: "s1", tab: "t1", pane: "p2", terminal: null, cwd: root };
    cx = makeCx();
    editor = new EditorPane();
    editor.init({ tab: "t1", file: `${root}/a.txt` }, cx);
    for (const f of NAMES.slice(1)) editor.open(`${root}/${f}`, null, cx);
    await settle(cx);
});

const active = () => editor.active.file.slice(root.length + 1);
const lastScroll = () => app.scrolled.at(-1);

// Lays the strip out as the window would: a viewport `width` wide and every tab `tab` wide.
function measure(width, tab) {
    const tree = draw(editor, cx);
    find(tree, "editor-tab-strip")._on.on_size_change({ width, height: 34 }, cx);
    NAMES.forEach((_n, i) => find(tree, `editor-tab-${i}`)._on.on_size_change({ width: tab, height: 34 }, cx));
}

const wheel = dy => find(draw(editor, cx), "editor-tabs")._on.on_scroll_wheel({ delta: { x: 0, y: dy }, delta_lines: { x: 0, y: Math.sign(dy) }, touch_phase: "moved" }, cx);

test("opening a file scrolls its new tab into view", () => {
    draw(editor, cx);
    openInEditor(`${root}/g.txt`);
    draw(editor, cx);
    expect(active()).toBe("g.txt");
    expect(lastScroll()).toBe(6);
});

test("clicking a tab scrolls it into view", async () => {
    draw(editor, cx);
    find(draw(editor, cx), "editor-tab-2")._on.on_click({}, cx);
    draw(editor, cx);
    expect(lastScroll()).toBe(2);
});

test("closing the active tab scrolls the tab that takes its place into view", async () => {
    find(draw(editor, cx), "editor-tab-1")._on.on_click({}, cx);
    draw(editor, cx);
    find(draw(editor, cx), "editor-close-1")._on.on_click({}, cx);
    await settle(cx);
    draw(editor, cx);
    expect(active()).toBe("c.txt");
    expect(app.scrolled.slice(-1)).toEqual([1]);
});

test("a vertical wheel over an overflowing strip scrolls it one tab at a time without changing the active tab", () => {
    find(draw(editor, cx), "editor-tab-0")._on.on_click({}, cx);
    measure(300, 100);
    wheel(-10);
    expect(lastScroll()).toBe(3);
    wheel(-10);
    expect(lastScroll()).toBe(4);
    wheel(-10);
    expect(lastScroll()).toBe(5);
    wheel(10);
    expect(lastScroll()).toBe(2);
    expect(active()).toBe("a.txt");
});

test("the wheel stops at either end of the strip", () => {
    find(draw(editor, cx), "editor-tab-0")._on.on_click({}, cx);
    measure(300, 100);
    const before = app.scrolled.length;
    wheel(10);
    expect(app.scrolled.length).toBe(before);
});

test("a strip that fits its tabs does not scroll on the wheel", () => {
    measure(1000, 100);
    const before = app.scrolled.length;
    wheel(-10);
    expect(app.scrolled.length).toBe(before);
});
