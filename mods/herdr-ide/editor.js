// Role "editor": a tabbed editor for one Herdr tab. Created with props {tab, file, on, line, find};
// later files arrive through shared(OPEN). Files on another machine open read-only, because writeTextFile writes only on this computer.
import { div, image, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, TextView, ScrollHandle } from "gpui-base";
import { props, panes, focused, run, shared, setShared, nextCommand, readTextFile, writeTextFile, watchFolder, exec, theme, settings, home, appHome, window, checking, openOverlay } from "herdr";
import { MOD, OPEN, PREVIEWS, TABS, movesSince } from "./open.js";
import { menuHeight } from "./menu.js";
import { basename, follow } from "./paths.js";
import { entryName, toRemove, inUse, entriesFrom, CACHE_LIMIT_KB } from "./cache.js";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html", md: "markdown", mdx: "markdown" };
const MARKDOWN = new Set(["md", "mdx", "markdown"]);
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const BINARY = new Set(["ico", "bmp", "tif", "tiff", "heic", "psd", "mp3", "wav", "flac", "ogg", "m4a", "mp4", "mov", "mkv", "avi", "webm",
    "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "tar", "jar", "dmg", "pkg", "iso", "exe", "dll", "so", "dylib", "o", "a", "class", "wasm",
    "woff", "woff2", "ttf", "otf", "eot", "sqlite", "db", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "key", "pages", "numbers", "odt", "ods"]);
const PDF_PAGES = 50;
const mac = () => window()?.platform === "macos";
const CACHE = "cache/herdr-ide";

// Writes each page of a PDF as <out>/<n>.png, at most `max`, through PDFKit; prints the page count and each page's height over width.
// The ratio is read from the rendered page, since the media box ignores the page's rotation.
const PDFKIT = `ObjC.import("PDFKit"); ObjC.import("AppKit");
function run([file, out, width, max]) {
    const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(file)), ratios = [];
    if (doc.isNil()) throw new Error("not a PDF");
    for (let i = 0; i < Math.min(doc.pageCount, Number(max)); i++) {
        const page = doc.pageAtIndex(i), w = Number(width);
        const img = page.thumbnailOfSizeForBox($.NSMakeSize(w, w * 4), $.kPDFDisplayBoxMediaBox);
        const ok = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $())
            .writeToFileAtomically(out + "/" + (i + 1) + ".png", true);
        if (!ok) throw new Error("cannot write page " + (i + 1));
        ratios.push(img.size.height / img.size.width);
    }
    return JSON.stringify({ pageCount: Number(doc.pageCount), ratios });
}`;

const extOf = file => basename(file).includes(".") ? basename(file).split(".").pop().toLowerCase() : "";
const kindOf = ext => ext === "svg" ? "text" : IMAGE.has(ext) ? "image" : ext === "pdf" ? "pdf" : BINARY.has(ext) ? "binary" : "text";

const dirOf = file => file.slice(0, file.lastIndexOf("/")) || "/";

// image() reads only paths inside the app folder, so previews go through a cache there.
// Tools are called by their /usr/bin path, so GNU coreutils ahead on PATH cannot change their options.
async function cacheName(file) {
    const st = await exec("/usr/bin/stat", ["-f", "%m-%z", file]);
    if (st.code) throw new Error(st.stderr.trim());
    await exec("/bin/mkdir", ["-p", `${appHome()}/${CACHE}`]);
    return `${CACHE}/${entryName(file, st.stdout.trim())}`;
}

// SVG from its root element's width and height or viewBox; other images through sips.
async function imageSize(file, ext) {
    let w = NaN, h = NaN;
    if (ext === "svg") {
        const tag = /<svg\b[^>]*>/.exec((await readTextFile(file).catch(() => null)) ?? "")?.[0] ?? "";
        const attr = name => Number(new RegExp(`\\s${name}=["']([\\d.]+)(?:px)?["']`).exec(tag)?.[1]);
        const box = /viewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/.exec(tag);
        [w, h] = attr("width") && attr("height") ? [attr("width"), attr("height")] : box ? [Number(box[1]), Number(box[2])] : [NaN, NaN];
    } else {
        const out = (await exec("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]).catch(() => null))?.stdout ?? "";
        [w, h] = [Number(/pixelWidth: (\d+)/.exec(out)?.[1]), Number(/pixelHeight: (\d+)/.exec(out)?.[1])];
    }
    return w && h ? { max: w, ratio: h / w } : { max: null, ratio: 1 };
}

// A preview is a list of pages: `src` for image(), `max` its natural width or null to fill the pane, `ratio` its height over width.
async function imagePages(file, ext) {
    const src = `${await cacheName(file)}.${ext}`;
    const ln = await exec("/bin/ln", ["-sf", file, `${appHome()}/${src}`]);
    if (ln.code) throw new Error(ln.stderr.trim());
    return { pages: [{ src, ...(await imageSize(file, ext)) }], pageCount: 1, entry: basename(src) };
}

async function pdfPages(file) {
    const dir = await cacheName(file), abs = `${appHome()}/${dir}`;
    let meta = JSON.parse((await readTextFile(`${abs}/meta.json`)) ?? "null");
    if (!meta) {
        await exec("/bin/mkdir", ["-p", abs]);
        const r = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", PDFKIT, file, abs, "1600", String(PDF_PAGES)], { timeout: 120000 });
        if (r.code) throw new Error(r.stderr.trim() || "the PDF could not be rendered");
        meta = JSON.parse(r.stdout);
        await writeTextFile(`${abs}/meta.json`, JSON.stringify(meta), null).catch(() => {});
    } else await exec("/usr/bin/touch", [abs]);
    return { pages: meta.ratios.map((ratio, i) => ({ src: `${dir}/${i + 1}.png`, max: null, ratio })), pageCount: meta.pageCount, entry: basename(dir) };
}

// Deletes what cache.js picks, keeping the previews of every tab that shows an editor pane, this one's included.
async function pruneCache(current, tab) {
    const cwd = `${appHome()}/${CACHE}`, each = cmd => exec("/usr/bin/find", [".", "-mindepth", "1", "-maxdepth", "1", "-exec", ...cmd, "{}", "+"], { cwd });
    const [du, st] = await Promise.all([each(["/usr/bin/du", "-sk"]), each(["/usr/bin/stat", "-f", "%m\t%N"])]);
    const tabs = new Set([tab, ...panes().filter(p => p.mod === MOD).map(p => p.tab)]);
    const gone = toRemove(entriesFrom(du.stdout, st.stdout), current, inUse(shared(PREVIEWS), tabs), CACHE_LIMIT_KB);
    if (gone.length) await exec("/bin/rm", ["-rf", "--", ...gone], { cwd });
}

// Smart case, as in ripgrep: a query with a capital letter matches case.
function matches(text, query) {
    if (!query) return [];
    const exact = query !== query.toLowerCase(), hay = exact ? text : text.toLowerCase(), needle = exact ? query : query.toLowerCase();
    const out = [];
    for (let i = hay.indexOf(needle); i !== -1 && out.length < 10000; i = hay.indexOf(needle, i + needle.length)) out.push(i);
    return out;
}

export class EditorPane {
    init(initial, cx) {
        const p = initial ?? props() ?? {};
        this.tab = p.tab ?? null;
        this.buffers = [];
        this.active = null;
        this.finder = null;
        // The unsaved tabs a close is waiting on, until Save, Discard or Cancel answers.
        this.asking = null;
        this.seen = shared(OPEN)?.seq ?? null;
        this.tabsSeen = shared(TABS)?.seq ?? null;
        this.movedSeen = movesSince(null).last;
        // Lets Cmd-W reach the pane while a preview, which takes no keyboard, is shown.
        this.handle = cx.focus_handle();
        // `widths` are the tabs' measured widths in script px, by buffer; `shown` the active tab last revealed;
        // `hidden` the tabs at least partly scrolled out of view on each side, nearest first.
        this.strip = { scroll: ScrollHandle.new(), widths: new Map(), width: 0, shown: null, wheel: 0, hidden: { left: [], right: [] }, measuring: false };
        const saved = this.saved();
        const shown = shared(PREVIEWS)?.[this.tab] ?? {};
        for (const f of saved?.files ?? []) this.open(f.file, f.on ?? null, cx, { select: false, entry: f.on ? null : shown[f.file] ?? null });
        this.select(this.buffers[saved?.active] ?? this.buffers[0] ?? null);
        if (p.file) this.open(p.file, p.on ?? null, cx, { line: p.line, find: p.find });
        // `herdr-app do herdr-ide.open:<path>[:<line>]` opens a local file in the shown editor, for scripts and agents;
        // `close` is Cmd-W, bound in the mod's keys.json section, since Herdr's global tab.close outranks on_key_down.
        if (!checking()) cx.spawn(async cx => {
            for (;;) {
                const c = await nextCommand();
                const m = /^open:(.+?)(?::(\d+))?$/.exec(c);
                if (m && m[1].startsWith("/")) { this.open(m[1], null, cx, { line: m[2] ? Number(m[2]) : null }); cx.notify(); }
                else if (c === "close" && this.hasKeyboard() && this.active) { this.close([this.active]); cx.notify(); }
                else if (c === "close") run("tab.close", {});
            }
        });
    }

    hasKeyboard() {
        const f = focused();
        return f?.tab === this.tab && f.terminal === null && panes().some(p => p.pane === f.pane && p.mod === MOD);
    }

    storageKey() {
        return `herdr-ide:${this.tab}`;
    }

    saved() {
        try { return JSON.parse(localStorage.getItem(this.storageKey()) ?? "null"); } catch { return null; }
    }

    persist() {
        if (checking()) return;
        const files = this.buffers.map(b => ({ file: b.file, on: b.on }));
        try { localStorage.setItem(this.storageKey(), JSON.stringify({ files, active: this.buffers.indexOf(this.active) })); } catch {}
        const all = shared(PREVIEWS) ?? {}, mine = Object.fromEntries(this.buffers.filter(b => b.entry).map(b => [b.file, b.entry]));
        if (JSON.stringify(all[this.tab] ?? {}) !== JSON.stringify(mine)) setShared(PREVIEWS, { ...all, [this.tab]: mine });
    }

    // `entry` is the preview the tab showed last session, kept protected from pruning until the preview loads again.
    open(file, on, cx, { select = true, line = null, find = null, entry = null } = {}) {
        let b = this.buffers.find(x => x.file === file && x.on === on);
        if (!b) {
            const ext = extOf(file);
            b = { file, on, ext, kind: kindOf(ext), pages: null, pageCount: 0, entry, previewSeq: 0, code: null, base: null, error: null, conflict: false, preview: ext === "svg" && !on, goto: null };
            this.buffers.push(b);
            this.load(b, cx);
            if (!on && !checking() && b.kind === "text") this.watch(b, cx);
        }
        if (select) this.select(b);
        if (line) this.goto(b, line, find);
        this.persist();
    }

    // Selects `find` on 1-based `line`, or puts the cursor at the line's start; waits for the file to load.
    goto(b, line, find) {
        if (!b.code) { b.goto = { line, find }; return; }
        b.goto = null;
        b.preview = false;
        const text = b.code.value();
        let start = 0;
        for (let n = 1; n < line; n++) {
            const next = text.indexOf("\n", start);
            if (next === -1) break;
            start = next + 1;
        }
        const end = text.indexOf("\n", start) === -1 ? text.length : text.indexOf("\n", start);
        const hit = find ? matches(text.slice(start, end), find)[0] : undefined;
        b.code.set_selected_range(hit === undefined ? { start, end: start } : { start: start + hit, end: start + hit + find.length });
        if (b === this.active) b.code.focus();
    }

    select(b) {
        this.active = b;
        this.strip.shown = null;
        if (b && !b.preview && b.code) b.code.focus();
        else if (b) this.handle.focus();
        if (this.finder) this.find(0);
    }

    // Closes saved tabs at once; unsaved ones wait for Save, Discard or Cancel. The caller notifies.
    close(list) {
        const unsaved = list.filter(b => this.dirty(b));
        for (const b of list) if (!unsaved.includes(b)) this.remove(b);
        if (unsaved.length) {
            this.asking = [...new Set([...(this.asking ?? []), ...unsaved])];
            if (!unsaved.includes(this.active)) this.select(unsaved[0]);
            this.handle.focus();
        }
        this.persist();
    }

    // Save keeps open a tab whose save failed or that changed again meanwhile; every answer gives the editor back the keyboard.
    answer(choice, cx) {
        const list = this.asking ?? [];
        this.asking = null;
        if (choice === "discard") for (const b of list) this.remove(b);
        if (choice === "save") cx.spawn(async cx => {
            for (const b of list) if (this.buffers.includes(b) && await this.write(b) && !this.dirty(b) && this.buffers.includes(b)) this.remove(b);
            this.select(this.active);
            this.persist();
            cx.notify();
        });
        this.select(this.active);
        this.persist();
        cx.notify();
    }

    remove(b) {
        const i = this.buffers.indexOf(b);
        if (i === -1) return;
        this.buffers.splice(i, 1);
        b.code?.release();
        const waiting = this.asking?.filter(x => x !== b) ?? [];
        this.asking = waiting.length ? waiting : null;
        if (this.active === b) this.select(this.buffers[Math.min(i, this.buffers.length - 1)] ?? null);
    }

    load(b, cx) {
        if ((b.kind !== "text" || b.preview && b.ext === "svg") && !b.on && !checking()) this.loadPreview(b, cx);
        if (b.kind !== "text") return;
        cx.spawn(async cx => {
            try {
                const text = await readTextFile(b.file, { on: b.on }).catch(e => {
                    if (/valid UTF-8/.test(String(e))) return "\0";
                    throw e;
                });
                if (!this.buffers.includes(b)) return;
                if (text !== null && text.includes("\0")) {
                    b.code?.release();
                    Object.assign(b, { kind: "binary", code: null, base: null, error: null, conflict: false, preview: false });
                    return;
                }
                b.base = text;
                const t = theme();
                b.code?.release();
                b.code = EditorState.new({ language: LANG[b.ext] ?? b.ext, value: text ?? "", readonly: Boolean(b.on),
                    font_family: settings().font_family, font_size: 13, soft_wrap: MARKDOWN.has(b.ext),
                    syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
                b.code.on("change", (_e, cx) => { b.closing = false; cx.notify(); });
                b.error = null; b.conflict = false;
                if (b.goto) this.goto(b, b.goto.line, b.goto.find);
                else if (b === this.active) b.code.focus();
            } catch (e) { b.error = `Cannot open: ${e}`; }
            finally { cx.notify(); }
        });
    }

    // Only the latest request lands, so a slow earlier render cannot replace a newer one.
    // The entry is shared before pruning, so other panes' prunes keep it.
    loadPreview(b, cx) {
        if (b.kind === "binary" || !mac()) return;
        const seq = ++b.previewSeq;
        cx.spawn(async cx => {
            try {
                const preview = await (b.kind === "pdf" ? pdfPages(b.file) : imagePages(b.file, b.ext));
                if (seq !== b.previewSeq || !this.buffers.includes(b)) return;
                Object.assign(b, preview, { error: null });
                this.persist();
                await pruneCache(preview.entry, this.tab).catch(() => {});
            } catch (e) { if (seq === b.previewSeq) b.error = `No preview: ${e.message ?? e}`; }
            finally { cx.notify(); }
        });
    }

    openExternally(b, cx) {
        cx.spawn(async cx => {
            const r = await exec("/usr/bin/open", [b.file]).catch(e => ({ code: 1, stderr: String(e) }));
            b.error = r.code ? `Cannot open: ${r.stderr.trim()}` : null;
            cx.notify();
        });
    }

    preview(t, b) {
        const where = b.on ? `On ${b.on}: previews and Open in default app work only for files on this computer.`
            : !mac() ? "Previews and Open in default app need macOS." : null;
        const bar = h_flex().flex_none().px(12).py(6).items_center().border_b(1).border_color(t.border).text_size(12).text_color(t.dim)
            .child(where ?? this.button(t, "open-external", "Open in default app", (_e, cx) => this.openExternally(b, cx)));
        if (where) return v_flex().flex_1().min_h(0).child(bar);
        const width = Math.max(64, (this.previewWidth ?? 800) - 32);
        const pages = (b.pages ?? []).map(p => {
            const w = Math.min(width, p.max ?? width);
            return image(p.src).w(w).h(w * p.ratio).flex_none();
        });
        const note = b.kind === "binary" ? "Not a text file."
            : !b.pages ? (b.error ? "" : "Rendering…")
            : !b.pages.length ? "No pages to show."
            : b.pageCount > b.pages.length ? `First ${b.pages.length} of ${b.pageCount} pages.`
            : this.dirty(b) ? "Showing the saved file." : "";
        return v_flex().flex_1().min_h(0).child(bar)
            .child(v_flex().id(`file-preview-${this.buffers.indexOf(b)}`).flex_1().min_h(0).p(16).gap(12).items_center().overflow_y_scrollbar()
                .on_size_change((size, cx) => {
                    if (size.width === this.previewWidth) return;
                    this.previewWidth = size.width;
                    cx.notify();
                })
                .children(pages)
                .when(Boolean(note), el => el.child(div().text_size(12).text_color(t.dim).child(note))));
    }

    // Local tabs under a renamed path take the new path and load again from it, unless they hold unsaved edits;
    // under a trashed one they close, asking first for unsaved ones. The caller notifies.
    retarget({ from, to }, cx) {
        const trashed = [];
        for (const b of [...this.buffers]) {
            if (b.on) continue;
            const file = follow(b.file, from, to);
            if (file === null) { b.trashed = true; trashed.push(b); continue; }
            if (file === b.file) continue;
            const watched = b.kind === "text" ? dirOf(b.file) : null;
            b.file = file;
            if (b.preview && !MARKDOWN.has(extOf(file)) && extOf(file) !== "svg") b.preview = false;
            if (!this.dirty(b)) {
                b.code?.release();
                b.ext = extOf(file);
                Object.assign(b, { kind: kindOf(b.ext), code: null, base: null, pages: null, pageCount: 0, entry: null, error: null, conflict: false, preview: b.ext === "svg" });
                this.load(b, cx);
            }
            if (b.kind === "text" && watched !== dirOf(file) && !checking()) this.watch(b, cx);
        }
        this.close(trashed);
    }

    dirty(b) {
        return Boolean(b?.code) && b.code.value() !== (b.base ?? "");
    }

    // A change on disk reloads a clean buffer; a dirty one is left alone and the save reports the conflict.
    // A rename into another folder starts a new watch, and this one ends.
    watch(b, cx) {
        const dir = dirOf(b.file);
        cx.spawn(async cx => {
            while (this.buffers.includes(b)) {
                await watchFolder(dir);
                if (!this.buffers.includes(b) || b.kind !== "text" || dirOf(b.file) !== dir) return;
                const text = await readTextFile(b.file).catch(() => undefined);
                if (text === undefined || text === b.base) continue;
                if (!this.dirty(b) && text !== null) { b.base = text; b.code?.set_value(text); }
                else b.conflict = true;
                cx.notify();
            }
        });
    }

    save(b, cx) {
        if (!this.dirty(b)) return;
        cx.spawn(async cx => { await this.write(b); cx.notify(); });
    }

    // Answers whether the buffer's text reached the file.
    async write(b) {
        if (!b.code || b.on) return false;
        const text = b.code.value();
        // A trashed file is gone, so its save creates it again.
        try { await writeTextFile(b.file, text, b.trashed ? null : b.base); b.base = text; b.trashed = false; b.conflict = false; b.error = null; return true; }
        catch { b.conflict = true; b.error = "Changed on disk since it was opened. Reload discards your edits."; return false; }
    }

    openFinder() {
        const code = this.active?.code;
        if (!code) return;
        const { start, end } = code.selected_range(), picked = code.value().slice(start, end);
        if (!this.finder) {
            const state = InputState.new({ placeholder: "Find" });
            state.on("change", (_e, cx) => { this.find(0); cx.notify(); });
            state.on("submit", (_e, cx) => { if (this.finder.skipSubmit) this.finder.skipSubmit = false; else this.find(1); cx.notify(); });
            this.finder = { state, hits: [], at: -1, skipSubmit: false };
        }
        if (picked && !picked.includes("\n")) this.finder.state.set_value(picked);
        this.finder.state.focus();
        this.find(0);
    }

    closeFinder() {
        this.finder?.state.release?.();
        this.finder = null;
        this.active?.code?.focus();
    }

    // step 0 picks the first hit at or after the cursor; 1 and -1 move to the next or previous, wrapping.
    find(step) {
        const f = this.finder, code = this.active?.code;
        if (!f) return;
        const query = f.state.value();
        f.hits = code ? matches(code.value(), query) : [];
        if (!f.hits.length) { f.at = -1; return; }
        const cursor = code.selected_range().start;
        const next = f.hits.findIndex(h => h >= cursor);
        if (step === 0 || f.at < 0) f.at = next === -1 ? 0 : next;
        else f.at = (f.at + step + f.hits.length) % f.hits.length;
        code.set_selected_range({ start: f.hits[f.at], end: f.hits[f.at] + query.length });
    }

    keys(e, cx) {
        const b = this.active, k = e.keystroke;
        // Shift-Enter may or may not also fire the input's submit; a later plain Enter must not be swallowed.
        if (this.finder && k !== "shift-enter") this.finder.skipSubmit = false;
        // Only while the bar has the keyboard, so Enter in the text or the find field stays theirs.
        if (this.asking && this.handle.is_focused() && (k === "enter" || k === "escape")) this.answer(k === "enter" ? "save" : "cancel", cx);
        else if (k === "cmd-s") this.save(b, cx);
        else if (k === "cmd-f") this.openFinder();
        else if (k === "cmd-g" && this.finder) this.find(1);
        else if (k === "cmd-shift-g" && this.finder) this.find(-1);
        else if (k === "shift-enter" && this.finder) { this.finder.skipSubmit = true; this.find(-1); }
        else if (k === "escape" && this.finder) this.closeFinder();
        else return;
        cx.stop_propagation();
        cx.notify();
    }

    button(t, id, label, onClick) {
        return div().id(id).px(8).py(2).rounded(5).text_size(12).text_color(t.muted).cursor_pointer()
            .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);
    }

    // The scroll position settles only after layout, so the hidden tabs are read a moment after anything moves.
    measure(cx) {
        const strip = this.strip;
        if (strip.measuring) return;
        strip.measuring = true;
        cx.timer.after(30, cx => {
            strip.measuring = false;
            const off = strip.scroll.offset().x, view = strip.scroll.viewport_size().width, hidden = { left: [], right: [] };
            let x = 0;
            for (const b of view > 0 ? this.buffers : []) {
                const w = strip.widths.get(b) ?? 0;
                if (x < off - 1) hidden.left.unshift(b);
                else if (x + w > off + view + 1) hidden.right.push(b);
                x += w;
            }
            const key = h => `${h.left.map(b => this.buffers.indexOf(b))}|${h.right.map(b => this.buffers.indexOf(b))}`;
            if (key(hidden) !== key(strip.hidden)) { strip.hidden = hidden; cx.notify(); }
        });
    }

    // A vertical wheel the strip did not take: one tab per notch, or per 40 px of a smooth scroll; up goes back.
    wheel(e, cx) {
        const strip = this.strip, off = strip.scroll.offset().x, view = strip.scroll.viewport_size().width;
        if (Math.abs(e.delta.x) > Math.abs(e.delta.y) || view <= 0) return;
        strip.wheel += e.delta_lines?.y ? Math.sign(e.delta_lines.y) * 40 : e.delta.y;
        if (Math.abs(strip.wheel) < 40) return;
        const back = strip.wheel > 0, edges = [];
        strip.wheel = 0;
        let x = 0;
        for (const b of this.buffers) { const w = strip.widths.get(b) ?? 0; edges.push([x, x + w]); x += w; }
        const i = back ? edges.findLastIndex(([l]) => l < off - 1) : edges.findIndex(([, r]) => r > off + view + 1);
        if (i === -1) return;
        strip.scroll.scroll_to_item(i);
        cx.notify();
    }

    tabs(t, cx) {
        const strip = this.strip, at = this.buffers.indexOf(this.active);
        // scroll_to_item only queues a request, which runs after layout, so it is allowed here.
        if (at !== -1 && (this.active !== strip.shown?.b || at !== strip.shown.at)) { strip.shown = { b: this.active, at }; strip.scroll.scroll_to_item(at); }
        const reveal = cx => { if (at !== -1) { strip.scroll.scroll_to_item(at); cx.notify(); } this.measure(cx); };
        const shape = `${this.buffers.length}|${at}`;
        if (shape !== strip.shape) { strip.shape = shape; this.measure(cx); }
        const hidden = side => strip.hidden[side].filter(b => this.buffers.includes(b));
        // A count of the tabs off that side; a click lists them.
        const more = (side, list) => h_flex().id(`editor-more-${side}`).h(22).mx(4).mb(6).px(7).flex_none().self_end().items_center().rounded(11)
            .text_size(11.5).bg(t.raised).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => openOverlay({ mod: MOD, kind: "popup", width: 220,
                height: menuHeight({ role: "hidden", files: list }), props: { role: "hidden", tab: this.tab, files: list.map(b => ({ file: b.file, on: b.on })) } }))
            .child(side === "left" ? `‹ ${list.length}` : `${list.length} ›`);
        const rect = PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
        const fade = side => div().absolute().top(0).h_full().w(36).when(side === "left", el => el.left(0)).when(side === "right", el => el.right(0))
            .child(globalThis.window.paint_path(rect, Background.linear_gradient(side === "left" ? 270 : 90, `${t.surface}00`, t.surface)).absolute().top(0).left(0).size_full());
        const left = hidden("left"), right = hidden("right");
        const tabs = this.buffers.map((b, i) => {
            const on = b === this.active, same = this.buffers.some(x => x !== b && basename(x.file) === basename(b.file));
            const parent = b.file.slice(0, b.file.lastIndexOf("/"));
            return h_flex().id(`editor-tab-${i}`).h_full().flex_none().pl(12).pr(6).gap(6).items_center().border_r(1).border_color(t.border).cursor_pointer()
                .bg(on ? t.background : t.surface).text_color(on ? t.foreground : t.muted).hover(s => s.text_color(t.foreground))
                .on_size_change((size, cx) => {
                    const w = size.width / settings().zoom;
                    if (w === strip.widths.get(b)) return;
                    strip.widths.set(b, w);
                    if (on) reveal(cx);
                    else this.measure(cx);
                })
                .on_click((_e, cx) => { this.select(b); this.persist(); cx.notify(); })
                .on_mouse_down("middle", (_e, cx) => { cx.stop_propagation(); this.close([b]); cx.notify(); })
                .on_mouse_down("right", (_e, cx) => {
                    cx.stop_propagation();
                    openOverlay({ mod: MOD, kind: "popup", width: 180, height: menuHeight({ role: "tabs" }), props: { role: "tabs", tab: this.tab, file: b.file, on: b.on } });
                })
                .child(div().text_size(12).child(basename(b.file)))
                .when(same, el => el.child(div().text_size(11).text_color(t.dim).child(basename(parent))))
                .child(h_flex().id(`editor-close-${i}`).w(18).h(18).rounded(4).items_center().justify_center().text_size(11)
                    .text_color(this.dirty(b) ? t.foreground : t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
                    .on_click((_e, cx) => { cx.stop_propagation(); this.close([b]); cx.notify(); })
                    .child(this.dirty(b) ? "●" : "×"));
        });
        return h_flex().id("editor-tabs").h(34).flex_none().min_w(0).bg(t.surface).border_b(1).border_color(t.border)
            .on_scroll_wheel((e, cx) => { this.wheel(e, cx); this.measure(cx); })
            .when(left.length > 0, el => el.child(more("left", left)))
            .child(div().relative().flex_1().min_w(0).h_full()
                .child(h_flex().id("editor-tab-strip").size_full().items_end().overflow_x_scroll().track_scroll(strip.scroll)
                    .on_size_change((size, cx) => {
                        if (size.width === strip.width) return;
                        strip.width = size.width;
                        reveal(cx);
                    })
                    .children(tabs))
                .when(left.length > 0, el => el.child(fade("left")))
                .when(right.length > 0, el => el.child(fade("right"))))
            .when(right.length > 0, el => el.child(more("right", right)));
    }

    askBar(t) {
        const names = this.asking.map(b => basename(b.file));
        const question = names.length === 1 ? `Save changes to ${names[0]} before closing?` : `Save changes to ${names.length} files before closing? ${names.join(", ")}`;
        return h_flex().id("ask").flex_none().px(12).py(6).gap(6).items_center().border_b(1).border_color(t.border).bg(t.surface)
            .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground).child(question))
            .child(this.button(t, "ask-cancel", "Cancel", (_e, cx) => this.answer("cancel", cx)))
            .child(this.button(t, "ask-discard", "Discard", (_e, cx) => this.answer("discard", cx)))
            .child(this.button(t, "ask-save", "Save", (_e, cx) => this.answer("save", cx)));
    }

    // A choice from an editor tab's menu, for this pane's tab; nothing when that tab has closed meanwhile.
    runTabMenu({ file, on, action }) {
        const b = this.buffers.find(x => x.file === file && x.on === (on ?? null));
        if (!b) return;
        if (action === "select") { this.select(b); this.persist(); }
        else if (action === "close") this.close([b]);
        else if (action === "others") this.close(this.buffers.filter(x => x !== b));
        else if (action === "all") this.close([...this.buffers]);
        else if (action === "saved") this.close(this.buffers.filter(x => !this.dirty(x)));
    }

    finderBar(t) {
        const f = this.finder, count = !f.state.value() ? "" : f.hits.length ? `${f.at + 1} of ${f.hits.length}` : "No results";
        return h_flex().h(36).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
            .child(h_flex().flex_1().h(26).px(8).rounded(6).items_center().border_1().border_color(t.border).bg(t.input ?? t.surface)
                .child(Input.new(f.state).flex_1()))
            .child(div().w(76).text_right().text_size(11).text_color(t.dim).child(count))
            .child(this.button(t, "find-prev", "↑", (_e, cx) => { this.find(-1); cx.notify(); }))
            .child(this.button(t, "find-next", "↓", (_e, cx) => { this.find(1); cx.notify(); }))
            .child(this.button(t, "find-close", "×", (_e, cx) => { this.closeFinder(); cx.notify(); }));
    }

    // Requests from the tree, a tab menu or a rename arrive in render, which refuses focus and selection changes; a task acts on them.
    requests(cx) {
        const todo = [];
        const request = shared(OPEN);
        if (request && request.seq !== this.seen) {
            this.seen = request.seq;
            if (request.tab === this.tab) todo.push(cx => this.open(request.file, request.on ?? null, cx, { line: request.line, find: request.find }));
        }
        const choice = shared(TABS);
        if (choice && choice.seq !== this.tabsSeen) {
            this.tabsSeen = choice.seq;
            if (choice.tab === this.tab) todo.push(() => this.runTabMenu(choice));
        }
        const { moves, last } = movesSince(this.movedSeen);
        if (moves.length) {
            this.movedSeen = last;
            todo.push(cx => { for (const m of moves) this.retarget(m, cx); });
        }
        if (todo.length) cx.spawn(async cx => {
            await null;
            for (const act of todo) act(cx);
            cx.notify();
        });
    }

    render(cx) {
        this.requests(cx);
        const t = theme(), b = this.active;
        const root = v_flex().id("editor").track_focus(this.handle).size_full().min_w(0).min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
        if (!b) return root.child(div().p(16).text_color(t.dim).child("Click a file in the Files panel to open it here."));
        const where = b.file.replace(home(), "~");
        const md = MARKDOWN.has(b.ext), svg = b.ext === "svg";
        return root
            .on_key_down((e, cx) => this.keys(e, cx))
            .child(this.tabs(t, cx))
            .when(Boolean(this.asking), el => el.child(this.askBar(t)))
            .child(h_flex().h(28).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
                .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(b.on ? `${b.on}:${where}` : where))
                .when(Boolean(b.on), el => el.child(div().text_size(11).text_color(t.dim).child("read-only")))
                .when(b.conflict, el => el.child(this.button(t, "reload", "Reload", (_e, cx) => this.load(b, cx))))
                .when(md || svg, el => el.child(this.button(t, "mode", b.preview ? "Edit" : "Preview", (_e, cx) => {
                    b.preview = !b.preview;
                    if (!b.preview) b.code?.focus();
                    else if (svg && !b.on) this.loadPreview(b, cx);
                    cx.notify();
                })))
                .when(this.dirty(b) && !b.on, el => el.child(this.button(t, "save", "Save", (_e, cx) => this.save(b, cx)))))
            .when(Boolean(this.finder), el => el.child(this.finderBar(t)))
            .when(Boolean(b.error), el => el.child(div().px(12).py(6).text_size(12).text_color(t.ansi1).child(b.error)))
            .child(b.kind !== "text" || (svg && b.preview) ? this.preview(t, b)
                : !b.code ? div().p(12).text_color(t.dim).child(b.error ? "" : "Loading…")
                : b.preview ? div().flex_1().min_h(0).px(20).py(16).child(TextView.markdown(`preview-${this.buffers.indexOf(b)}`, b.code.value()).scrollable(true).selectable(true).size_full())
                : Editor.new(b.code).flex_1().min_h(0));
    }
}
