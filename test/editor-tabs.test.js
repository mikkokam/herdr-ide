import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { app, find, text, draw, makeCx, settle } from "./fake-herdr.js";

const { EditorPane } = await import("../mods/herdr-ide/editor.js");
const { openInEditor } = await import("../mods/herdr-ide/open.js");
const { Menu } = await import("../mods/herdr-ide/menu.js");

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

// Lays the strip out as the window would: a viewport `width` wide, every tab `tab` wide, scrolled to `at`.
function measure(width, tab, at = 0) {
    const tree = draw(editor, cx);
    Object.assign(app.strip, { view: width, at });
    find(tree, "editor-tab-strip")._on.on_size_change({ width, height: 34 }, cx);
    NAMES.forEach((_n, i) => find(tree, `editor-tab-${i}`)._on.on_size_change({ width: tab, height: 34 }, cx));
}

const wheel = dy => find(draw(editor, cx), "editor-tabs")._on.on_scroll_wheel({ delta: { x: 0, y: dy }, delta_lines: { x: 0, y: Math.sign(dy) }, touch_phase: "moved" }, cx);

test("opening a file scrolls its new tab into view", async () => {
    draw(editor, cx);
    await clickInTree("g.txt");
    expect(active()).toBe("g.txt");
    expect(lastScroll()).toBe(6);
});

test("clicking a tab scrolls it into view", () => {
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
    expect(lastScroll()).toBe(1);
});

test("a click in the tree on the active file scrolls its tab back into view after the strip was scrolled away", async () => {
    find(draw(editor, cx), "editor-tab-0")._on.on_click({}, cx);
    measure(300, 100, 300);
    app.scrolled = [];
    await clickInTree("a.txt");
    expect(app.scrolled).toContain(0);
});

test("a vertical wheel steps the strip forward one tab past the right edge without changing the active tab", () => {
    find(draw(editor, cx), "editor-tab-0")._on.on_click({}, cx);
    measure(300, 100);
    wheel(-10);
    expect(lastScroll()).toBe(3);
    app.strip.at = 100;
    wheel(-10);
    expect(lastScroll()).toBe(4);
    expect(active()).toBe("a.txt");
});

test("after a swipe to the end, the wheel steps back from where the strip is", () => {
    measure(300, 100, 300);
    wheel(10);
    expect(lastScroll()).toBe(2);
});

test("the wheel does nothing at either end of the strip", () => {
    measure(300, 100, 0);
    const before = app.scrolled.length;
    wheel(10);
    app.strip.at = 300;
    wheel(-10);
    expect(app.scrolled.length).toBe(before);
});

test("a strip that fits its tabs does not scroll on the wheel", () => {
    measure(1000, 100);
    const before = app.scrolled.length;
    wheel(-10);
    expect(app.scrolled.length).toBe(before);
});

// A click in the tree, as files.js makes it: the request reaches the editor through its next render.
async function clickInTree(name, line = null, query = null) {
    openInEditor(`${root}/${name}`, null, line, query);
    draw(editor, cx);
    await settle(cx);
    draw(editor, cx);
}

for (const name of ["c.txt", "pic.png", "doc.pdf"]) {
    test(`a click in the tree on ${name}, already open in a tab, selects that tab`, async () => {
        writeFileSync(`${root}/pic.png`, "png");
        writeFileSync(`${root}/doc.pdf`, "pdf");
        for (const f of ["pic.png", "doc.pdf"]) editor.open(`${root}/${f}`, null, cx);
        await settle(cx);
        find(draw(editor, cx), "editor-tab-0")._on.on_click({}, cx);
        const count = editor.buffers.length;
        await clickInTree(name);
        expect(active()).toBe(name);
        expect(editor.buffers.length).toBe(count);
        expect(app.errors).toEqual([]);
    });
}

test("a click on a search match in a file already open selects the match in its tab", async () => {
    writeFileSync(`${root}/c.txt`, "one\ntwo needle\n");
    editor.close([editor.buffers[2]]);
    editor.open(`${root}/c.txt`, null, cx, { select: false });
    await settle(cx);
    await clickInTree("c.txt", 2, "needle");
    expect(active()).toBe("c.txt");
    expect(editor.active.code.selected_range()).toEqual({ start: 8, end: 14 });
    expect(app.errors).toEqual([]);
});

const chip = side => find(draw(editor, cx), `editor-more-${side}`);

test("tabs scrolled out of view on either side show as a count at that end of the strip", async () => {
    measure(300, 100, 100);
    wheel(0);
    await settle(cx);
    expect(text(chip("left"))).toBe("‹ 1");
    expect(text(chip("right"))).toBe("2 ›");
    app.strip.at = 0;
    wheel(0);
    await settle(cx);
    expect(chip("left")).toBeNull();
    expect(text(chip("right"))).toBe("3 ›");
});

test("a click on the count lists the hidden tabs, nearest first, and choosing one selects it", async () => {
    find(draw(editor, cx), "editor-tab-0")._on.on_click({}, cx);
    measure(300, 100, 0);
    wheel(0);
    await settle(cx);
    chip("right")._on.on_click({}, cx);
    app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
    const menu = new Menu();
    menu.init(null, cx);
    const items = draw(menu, cx)._children.filter(c => c._id?.startsWith("menu-"));
    expect(items.map(text)).toEqual(["d.txt", "e.txt", "f.txt"]);
    menu.choose(1, cx);
    draw(editor, cx);
    await settle(cx);
    draw(editor, cx);
    expect(active()).toBe("e.txt");
    expect(lastScroll()).toBe(4);
});
