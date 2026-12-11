// Stand-ins for the modules Herdr provides, so the real views run under bun against a real temp folder.
// Elements record their id, children and handlers; nothing is drawn. The calls Herdr refuses during render
// (notify, InputState.new, set_selected_range, FocusHandle.focus) throw here too, and a task runs its first synchronous part at
// once, inside the call that spawned it, as Herdr's does.
import { mock } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

function el(kind) {
    const node = { kind, _id: null, _children: [], _on: {} };
    const proxy = new Proxy(node, {
        get(t, k) {
            if (typeof k === "symbol" || k in t) return t[k];
            return (...args) => {
                if (k === "id") t._id = args[0];
                else if (k === "child") t._children.push(args[0]);
                else if (k === "children") t._children.push(...args[0]);
                else if (k === "when") return args[0] ? args[1](proxy) : proxy;
                else if (k.startsWith("on_")) t._on[typeof args[0] === "string" ? `${k}:${args[0]}` : k] = args.at(-1);
                return proxy;
            };
        },
    });
    return proxy;
}

export const app = {
    shared: {}, overlays: [], runs: [], props: null,
    spaces: [], panes: [], focused: null,
    tasks: [], errors: [], rendering: false, commands: [], keyboard: null, scrolled: [],
};

// Delivers a key command to the first copy waiting in nextCommand(), as a mod:<name> binding in keys.json does.
export function command(c) {
    app.commands.shift()?.(c);
}

const outsideRender = name => { if (app.rendering) throw new TypeError(`${name} cannot run during render`); };

// Renders a view as the window does, with the render-time rules on.
export function draw(view, cx) {
    app.rendering = true;
    try { return view.render(cx); } finally { app.rendering = false; }
}

export function find(node, id) {
    if (!node || typeof node !== "object") return null;
    if (node._id === id) return node;
    for (const c of node._children ?? []) { const hit = find(c, id); if (hit) return hit; }
    return null;
}

export function text(node) {
    if (typeof node === "string") return node;
    return (node?._children ?? []).map(text).join("");
}

export function makeCx() {
    const cx = {
        notify: () => outsideRender("notify"), stop_propagation() {}, write_to_clipboard() {},
        focus_handle: () => { const h = { focus: () => { outsideRender("FocusHandle.focus"); app.keyboard = h; }, is_focused: () => app.keyboard === h }; return h; },
        spawn: fn => { Promise.resolve(fn(cx)).catch(e => app.errors.push(e)); },
        timer: { after: (_ms, fn) => app.tasks.push(fn), every() {} },
    };
    return cx;
}

// Runs queued timers and lets started tasks continue until the queue stays empty, as the window's executor would.
// Not awaited one by one: a watch loop never finishes.
export async function settle(cx) {
    for (let n = 0; n < 20; n++) {
        while (app.tasks.length) Promise.resolve(app.tasks.shift()(cx)).catch(e => app.errors.push(e));
        await Bun.sleep(5);
        if (!app.tasks.length) break;
    }
}

function input(opts = {}) {
    outsideRender("InputState.new");
    const on = {};
    const state = {
        _value: opts.value ?? "", focused: false,
        value: () => state._value, set_value: v => { state._value = v; },
        set_selected_range: () => outsideRender("set_selected_range"), focus: () => { state.focused = true; app.keyboard = state; },
        on: (event, fn) => { on[event] = fn; }, fire: (event, cx) => on[event]?.({}, cx),
    };
    return state;
}

function editorState(opts = {}) {
    const state = {
        _value: opts.value ?? "", focused: false, _range: { start: 0, end: 0 },
        value: () => state._value, set_value: v => { state._value = v; }, focus: () => { state.focused = true; app.keyboard = state; },
        selected_range: () => state._range, set_selected_range: r => { outsideRender("set_selected_range"); state._range = r; }, release() {},
    };
    return state;
}

const chain = () => new Proxy({}, { get: (_t, k) => k === "build" ? () => ({}) : () => chain() });
globalThis.window = { paint_path: () => el("path") };
mock.module("gpui-kit", () => ({ div: () => el("div"), svg: () => el("svg"), image: () => el("image"), View: class {},
    PathBuilder: { fill: chain }, Background: { linear_gradient: () => ({}) } }));
mock.module("gpui-base", () => ({
    v_flex: () => el("v"), h_flex: () => el("h"),
    InputState: { new: input }, Input: { new: state => Object.assign(el("input"), { state }) },
    Editor: { new: () => el("editor") }, EditorState: { new: editorState }, TextView: {},
    // `at` is where the window last left the strip, set by a test as a layout or a swipe would.
    ScrollHandle: { new: () => (app.strip = { at: 0, view: 0, offset: () => ({ x: app.strip.at, y: 0 }), viewport_size: () => ({ width: app.strip.view, height: 34 }),
        scroll_to_item: i => { app.scrolled.push(i); }, release() {} }) },
}));
mock.module("herdr", () => ({
    spaces: () => app.spaces, panes: () => app.panes, focused: () => app.focused,
    theme: () => new Proxy({}, { get: () => "#000000" }), window: () => ({ platform: "macos" }),
    shared: key => app.shared[key] ?? null, setShared: (key, value) => { app.shared[key] = value; return null; },
    openOverlay: spec => { app.overlays.push(spec); return `o${app.overlays.length}`; }, closeOverlay: () => null,
    run: (name, args) => { app.runs.push([name, args]); }, props: () => app.props,
    nextCommand: () => new Promise(resolve => app.commands.push(resolve)), checking: () => false,
    readTextFile: async path => readFileSync(path, "utf8"), home: () => "/nowhere", appHome: () => "/nowhere", settings: () => ({ zoom: 1 }),
    watchFolder: () => new Promise(() => {}),
    exec: async (cmd, args = [], opts = {}) => {
        const r = Bun.spawnSync([cmd, ...args], { cwd: opts.cwd });
        return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
    },
    writeTextFile: async (path, body, expected) => {
        const now = existsSync(path) ? readFileSync(path, "utf8") : null;
        if (now !== expected) throw new Error("stale snapshot");
        writeFileSync(path, body);
        return null;
    },
}));
