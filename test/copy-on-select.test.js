import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { app, find, draw, makeCx, settle } from "./fake-herdr.js";

const { EditorPane } = await import("../mods/herdr-ide/editor.js");

let cx, editor;

beforeEach(async () => {
    const root = realpathSync(mkdtempSync(`${tmpdir()}/copy-on-select-`));
    writeFileSync(`${root}/a.txt`, "alpha beta");
    Object.assign(app, { shared: {}, overlays: [], runs: [], props: null, tasks: [], errors: [], commands: [], clipboard: "kept" });
    app.panes = [{ pane: "p2", tab: "t1", cwd: root, mod: "herdr-ide" }];
    app.focused = { space: "s1", tab: "t1", pane: "p2", terminal: null, cwd: root };
    cx = makeCx();
    editor = new EditorPane();
    editor.init({ tab: "t1", file: `${root}/a.txt` }, cx);
    await settle(cx);
});

// Drags over "beta" in the editor text; the host copies the selection on release, as copy on select does.
async function dragSelect() {
    const text = find(draw(editor, cx), "editor-text");
    text._on["on_mouse_down:left"]({ button: "left" }, cx);
    editor.active.code.set_selected_range({ start: 6, end: 10 });
    cx.write_to_clipboard("beta");
    text._on["on_window_mouse_up:left"]({ button: "left" }, cx);
    await settle(cx);
}

test("a mouse selection in the editor leaves the clipboard as it was", async () => {
    await dragSelect();
    expect(app.clipboard).toBe("kept");
    expect(editor.active.code.selected_range()).toEqual({ start: 6, end: 10 });
});

test("Cmd-C after a mouse selection still copies it", async () => {
    await dragSelect();
    cx.write_to_clipboard("beta");
    await settle(cx);
    expect(app.clipboard).toBe("beta");
});
