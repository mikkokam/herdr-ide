import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, realpathSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { app, find, text, draw, makeCx, settle, command } from "./fake-herdr.js";

const { EditorPane } = await import("../mods/herdr-ide/editor.js");
const { Menu } = await import("../mods/herdr-ide/menu.js");
const { announceMove } = await import("../mods/herdr-ide/open.js");

let root, cx, editor;

beforeEach(async () => {
    root = realpathSync(mkdtempSync(`${tmpdir()}/editor-close-`));
    mkdirSync(`${root}/sub`);
    for (const name of ["a.txt", "b.txt", "sub/c.txt"]) writeFileSync(`${root}/${name}`, name);
    Object.assign(app, { shared: {}, overlays: [], runs: [], props: null, tasks: [], errors: [], commands: [] });
    app.panes = [{ pane: "p1", tab: "t1", cwd: root, mod: null }, { pane: "p2", tab: "t1", cwd: root, mod: "herdr-ide" }];
    app.focused = { space: "s1", tab: "t1", pane: "p2", terminal: null, cwd: root };
    cx = makeCx();
    editor = new EditorPane();
    editor.init({ tab: "t1", file: `${root}/a.txt` }, cx);
    for (const f of ["b.txt", "sub/c.txt"]) editor.open(`${root}/${f}`, null, cx);
    await settle(cx);
});

const open = () => editor.buffers.map(b => b.file.slice(root.length + 1));
const buffer = name => editor.buffers.find(b => b.file === `${root}/${name}`);
const edit = (name, value) => buffer(name).code.set_value(value);
const onDisk = name => readFileSync(`${root}/${name}`, "utf8");

async function click(id) {
    find(draw(editor, cx), id)._on.on_click({}, cx);
    await settle(cx);
}

// Right-clicks the editor tab at `i` and answers the labels of the menu that opens.
function rightClick(i) {
    find(draw(editor, cx), `editor-tab-${i}`)._on["on_mouse_down:right"]({}, cx);
    app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
    const menu = new Menu();
    menu.init(null, cx);
    const items = draw(menu, cx)._children.filter(c => c._id?.startsWith("menu-"));
    return { labels: items.map(text), pick: async label => { menu.choose(items.findIndex(c => text(c) === label), cx); await settle(cx); draw(editor, cx); await settle(cx); } };
}

test("Cmd-W, delivered as the close command, closes the active editor tab while the editor pane has the keyboard", async () => {
    command("close");
    await settle(cx);
    expect(open()).toEqual(["a.txt", "b.txt"]);
    expect(app.errors).toEqual([]);
});

test("the close command closes the Herdr tab, as Cmd-W does elsewhere, while another pane has the keyboard", async () => {
    app.focused = { ...app.focused, pane: "p1", terminal: "t9" };
    command("close");
    await settle(cx);
    expect(open()).toEqual(["a.txt", "b.txt", "sub/c.txt"]);
    expect(app.runs).toContainEqual(["tab.close", {}]);
});

test("the close command in an editor pane with no tabs closes the Herdr tab", async () => {
    for (const n of [0, 1, 2]) { command("close"); await settle(cx); }
    expect(app.runs).toEqual([]);
    command("close");
    await settle(cx);
    expect(app.runs).toContainEqual(["tab.close", {}]);
});

test("a right-click on an editor tab offers Close, Close others, Close all and Close saved", () => {
    expect(rightClick(0).labels).toEqual(["Close", "Close others", "Close all", "Close saved"]);
});

test("Close closes the right-clicked tab, not the active one", async () => {
    await rightClick(0).pick("Close");
    expect(open()).toEqual(["b.txt", "sub/c.txt"]);
});

test("Close others keeps only the right-clicked tab", async () => {
    await rightClick(1).pick("Close others");
    expect(open()).toEqual(["b.txt"]);
});

test("Close others does nothing when the right-clicked tab closed while the menu was open", async () => {
    const menu = rightClick(1);
    await click("editor-close-1");
    await menu.pick("Close others");
    expect(open()).toEqual(["a.txt", "sub/c.txt"]);
});

test("Close saved closes the tabs without unsaved changes and asks nothing", async () => {
    edit("b.txt", "edited");
    await rightClick(0).pick("Close saved");
    expect(open()).toEqual(["b.txt"]);
    expect(find(draw(editor, cx), "ask-save")).toBeNull();
});

test("closing a tab with unsaved changes asks, and Cancel keeps it open with its edits", async () => {
    edit("sub/c.txt", "edited");
    await click("editor-close-2");
    expect(open()).toEqual(["a.txt", "b.txt", "sub/c.txt"]);
    expect(text(find(draw(editor, cx), "ask"))).toContain("c.txt");
    await click("ask-cancel");
    expect(open()).toEqual(["a.txt", "b.txt", "sub/c.txt"]);
    expect(buffer("sub/c.txt").code.value()).toBe("edited");
    expect(find(draw(editor, cx), "ask")).toBeNull();
});

test("Discard closes the unsaved tab without writing it", async () => {
    edit("sub/c.txt", "edited");
    await click("editor-close-2");
    await click("ask-discard");
    expect(open()).toEqual(["a.txt", "b.txt"]);
    expect(onDisk("sub/c.txt")).toBe("sub/c.txt");
});

test("Save writes the unsaved tab, then closes it", async () => {
    edit("sub/c.txt", "edited");
    await click("editor-close-2");
    await click("ask-save");
    expect(onDisk("sub/c.txt")).toBe("edited");
    expect(open()).toEqual(["a.txt", "b.txt"]);
});

test("Close all closes saved tabs at once and asks once for the unsaved ones; Save writes each and closes them", async () => {
    edit("a.txt", "edited a");
    edit("sub/c.txt", "edited c");
    await rightClick(1).pick("Close all");
    expect(open()).toEqual(["a.txt", "sub/c.txt"]);
    const ask = text(find(draw(editor, cx), "ask"));
    expect(ask).toContain("a.txt");
    expect(ask).toContain("c.txt");
    await click("ask-save");
    expect([onDisk("a.txt"), onDisk("sub/c.txt")]).toEqual(["edited a", "edited c"]);
    expect(open()).toEqual([]);
});

test("the close command on an unsaved tab asks instead of closing it", async () => {
    edit("sub/c.txt", "edited");
    command("close");
    await settle(cx);
    expect(open()).toEqual(["a.txt", "b.txt", "sub/c.txt"]);
    expect(find(draw(editor, cx), "ask-save")).not.toBeNull();
});

test("a save that fails keeps the tab open with its edits and says why", async () => {
    edit("sub/c.txt", "edited");
    rmSync(`${root}/sub`, { recursive: true });
    await click("editor-close-2");
    await click("ask-save");
    expect(open()).toEqual(["a.txt", "b.txt", "sub/c.txt"]);
    expect(buffer("sub/c.txt").code.value()).toBe("edited");
    expect(buffer("sub/c.txt").error).toBeTruthy();
});

test("moving an unsaved open file to the Trash asks instead of dropping its edits; Save writes it back", async () => {
    edit("sub/c.txt", "edited");
    rmSync(`${root}/sub/c.txt`);
    announceMove(`${root}/sub/c.txt`, null);
    draw(editor, cx);
    await settle(cx);
    expect(open()).toEqual(["a.txt", "b.txt", "sub/c.txt"]);
    await click("ask-save");
    expect(existsSync(`${root}/sub/c.txt`) && onDisk("sub/c.txt")).toBe("edited");
    expect(open()).toEqual(["a.txt", "b.txt"]);
});

test("Enter in the find bar or the text does not answer the bar", async () => {
    edit("sub/c.txt", "edited");
    await click("editor-close-2");
    const root = draw(editor, cx);
    root._on.on_key_down({ keystroke: "cmd-f", key: "f" }, cx);
    root._on.on_key_down({ keystroke: "enter", key: "enter" }, cx);
    buffer("sub/c.txt").code.focus();
    root._on.on_key_down({ keystroke: "enter", key: "enter" }, cx);
    await settle(cx);
    expect(onDisk("sub/c.txt")).toBe("sub/c.txt");
    expect(find(draw(editor, cx), "ask")).not.toBeNull();
});

test("Escape answers Cancel and Enter answers Save", async () => {
    edit("sub/c.txt", "edited");
    await click("editor-close-2");
    const keys = e => { draw(editor, cx)._on.on_key_down({ keystroke: e, key: e }, cx); };
    keys("escape");
    expect(find(draw(editor, cx), "ask")).toBeNull();
    await click("editor-close-2");
    keys("enter");
    await settle(cx);
    expect(onDisk("sub/c.txt")).toBe("edited");
    expect(open()).toEqual(["a.txt", "b.txt"]);
});
