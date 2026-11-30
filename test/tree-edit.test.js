import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { app, find, text, draw, makeCx, settle } from "./fake-herdr.js";

const { Files } = await import("../mods/herdr-ide/files.js");
const { FilesMenu } = await import("../mods/herdr-ide/menu.js");

let root, cx, files;

beforeEach(async () => {
    root = realpathSync(mkdtempSync(`${tmpdir()}/tree-edit-`));
    writeFileSync(`${root}/a.txt`, "a");
    mkdirSync(`${root}/sub`);
    Object.assign(app, { shared: {}, overlays: [], runs: [], props: null, tasks: [], errors: [] });
    app.spaces = [{ id: "s1", active: true, folder: root, machine: null }];
    app.panes = [{ pane: "p1", tab: "t1", cwd: root, mod: null }];
    app.focused = { space: "s1", tab: "t1", pane: "p1", terminal: "t9", cwd: root };
    cx = makeCx();
    files = new Files();
    files.init(null, cx);
    await settle(cx);
});

// Right-clicks the node and answers the labels of the menu that opens.
function rightClick(node) {
    node._on["on_mouse_down:right"]({}, cx);
    app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
    const menu = new FilesMenu();
    menu.init(null, cx);
    const items = draw(menu, cx)._children.filter(c => c._id?.startsWith("fm-"));
    return { labels: items.map(text), pick: async label => { menu.choose(items.findIndex(c => text(c) === label), cx); await settle(cx); } };
}

// The name field the tree shows after a New or Rename request, once the window has drawn it.
async function nameField() {
    draw(files, cx);
    await settle(cx);
    const row = find(draw(files, cx), "file-edit");
    return row && row._children.find(c => c.kind === "h")._children[0].state;
}

async function submit(field, name) {
    field.set_value(name);
    field.fire("submit", cx);
    await settle(cx);
    draw(files, cx);
}

const opened = path => app.runs.some(([name, args]) => name === "pane.split" && args.props.file === path);

test("New file on a file row shows a focused name field, then creates the file beside it and opens it", async () => {
    await rightClick(find(draw(files, cx), "file-a.txt")).pick("New file");
    const field = await nameField();
    expect(field?.focused).toBe(true);
    await submit(field, "b.txt");
    expect(existsSync(`${root}/b.txt`)).toBe(true);
    expect(opened(`${root}/b.txt`)).toBe(true);
    expect(find(draw(files, cx), "file-edit")).toBeNull();
    expect(app.errors).toEqual([]);
});

test("New folder on a folder row creates the folder inside it", async () => {
    await rightClick(find(draw(files, cx), "file-sub")).pick("New folder");
    await submit(await nameField(), "inner");
    expect(statSync(`${root}/sub/inner`).isDirectory()).toBe(true);
    expect(app.errors).toEqual([]);
});

test("a right-click on empty space in the tree offers New file and New folder for the root", async () => {
    const menu = rightClick(find(draw(files, cx), "files-tree"));
    expect(menu.labels).toEqual(["New file", "New folder"]);
    await menu.pick("New file");
    await submit(await nameField(), "top.txt");
    expect(existsSync(`${root}/top.txt`)).toBe(true);
    expect(opened(`${root}/top.txt`)).toBe(true);
    expect(app.errors).toEqual([]);
});

test("Esc in the name field cancels without creating anything", async () => {
    await rightClick(find(draw(files, cx), "files-tree")).pick("New file");
    expect(await nameField()).not.toBeNull();
    find(draw(files, cx), "file-edit")._on.on_key_down({ keystroke: "escape" }, cx);
    expect(find(draw(files, cx), "file-edit")).toBeNull();
    expect(app.errors).toEqual([]);
});

test("a taken name keeps the field open and says why", async () => {
    await rightClick(find(draw(files, cx), "files-tree")).pick("New file");
    await submit(await nameField(), "a.txt");
    expect(text(find(draw(files, cx), "files-tree"))).toContain("a.txt already exists");
    expect(find(draw(files, cx), "file-edit")).not.toBeNull();
    expect(app.errors).toEqual([]);
});

test("Rename moves the file and tells the editor panes", async () => {
    await rightClick(find(draw(files, cx), "file-a.txt")).pick("Rename");
    await submit(await nameField(), "c.txt");
    expect(existsSync(`${root}/c.txt`) && !existsSync(`${root}/a.txt`)).toBe(true);
    expect(app.shared["herdr-ide.moved"].at(-1)).toMatchObject({ from: `${root}/a.txt`, to: `${root}/c.txt` });
    expect(app.errors).toEqual([]);
});
