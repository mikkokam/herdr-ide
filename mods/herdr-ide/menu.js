// The right-click menus, styled after Herdr's `menu`. ↑/↓ move, Enter runs, Esc closes.
// Role "menu", on a tree row: props { path, root, dir, blank, overlay }; `blank` is a click on the tree's empty space,
// which offers only New file and New folder in the root. Groups run new, open, reveal, copy, change, as in Zed and VS Code.
// Role "tabs", on an editor tab: props { tab, file, on, overlay }; the editor pane of `tab` runs the choice.
// Role "hidden", from a count at either end of the tab strip: props { tab, files: [{ file, on }], overlay }; a choice selects that tab.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, props, setShared, closeOverlay, openOverlay, theme } from "herdr";
import { MOD, EDIT, TABS, announceMove, openInEditor } from "./open.js";
import { basename, relativeTo } from "./paths.js";

const ROW = 31, RULE = 9, PAD = 10;

function tabGroups({ tab, file, on }) {
    const close = action => () => setShared(TABS, { tab, file, on, action, seq: Date.now() });
    return [[["Close", close("close")], ["Close others", close("others")], ["Close all", close("all")], ["Close saved", close("saved")]]];
}

function groups(p = {}) {
    if (p.role === "tabs") return tabGroups(p);
    if (p.role === "hidden") return [(p.files ?? []).map(({ file, on }) => [basename(file), () => setShared(TABS, { tab: p.tab, file, on, action: "select", seq: Date.now() })])];
    const { path, root, dir, blank } = p;
    const relative = relativeTo(root, path);
    const edit = action => () => setShared(EDIT, { action, path: relative, root, dir, seq: Date.now() });
    const make = [["New file", edit("file")], ["New folder", edit("folder")]];
    if (blank) return [make];
    return [
        make,
        dir ? [["Open in Zed", () => exec("open", ["-a", "Zed", path])]]
            : [["Open", () => openInEditor(path)],
               ["Open in Zed", () => exec("open", ["-a", "Zed", path])],
               ["Open with default app", () => exec("open", [path])]],
        [["Reveal in Finder", () => exec("open", ["-R", path])]],
        [["Copy path", cx => cx.write_to_clipboard(path)],
         ["Copy relative path", cx => cx.write_to_clipboard(relative)]],
        [["Rename", edit("rename")],
         ["Delete", () => openOverlay({ mod: MOD, kind: "dialog", width: 380, height: 170, props: { role: "trash", path, root } })]],
    ];
}

// The popup's height for the menu these props open; a long list scrolls.
export function menuHeight(p) {
    const g = groups({ path: "", ...p });
    return Math.min(PAD + ROW * 10, PAD + ROW * g.flat().length + RULE * (g.length - 1));
}

export class Menu {
    init(_props, cx) {
        this.at = 0;
        this.handle = cx.focus_handle();
        this.handle.focus();
    }

    choose(i, cx) {
        const it = groups(props() ?? undefined).flat()[i];
        closeOverlay(props().overlay);
        it?.[1](cx);
    }

    render() {
        const t = theme(), g = groups(props() ?? undefined), count = g.flat().length;
        let i = 0;
        return v_flex().id("menu").track_focus(this.handle).w_full().h_full().min_h(0).overflow_y_scroll().p(5).bg(t.popover).text_size(12.8)
            .on_key_down((e, cx) => {
                if (e.key === "down") this.at = (this.at + 1) % count;
                else if (e.key === "up") this.at = (this.at + count - 1) % count;
                else if (e.key === "enter") return this.choose(this.at, cx);
                else if (e.key === "escape") return closeOverlay(props().overlay);
                else return;
                cx.notify();
            })
            .children(g.flatMap((items, n) => [
                ...(n ? [div().h(1).my(4).mx(4).flex_none().bg(t.border)] : []),
                ...items.map(([label]) => {
                    const at = i++;
                    return h_flex().id(`menu-${at}`).h(ROW).flex_none().px(8).rounded(7).items_center().text_color(t.foreground)
                        .when(at === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
                        .on_click((_e, cx) => this.choose(at, cx)).child(div().flex_1().child(label));
                }),
            ]));
    }
}

// Role "trash", the dialog Delete opens. Props { path, root, overlay }.
export class TrashDialog {
    init(_props, cx) {
        this.error = null;
        this.busy = false;
        this.handle = cx.focus_handle();
        this.handle.focus();
    }

    yes(cx) {
        if (this.busy) return;
        const { path, overlay } = props();
        this.busy = true;
        cx.spawn(async cx => {
            const r = await exec("/usr/bin/trash", [path]).catch(e => ({ code: 1, stderr: String(e) }));
            this.busy = false;
            // trash logs through NSLog; the quoted text after the error code is the readable part.
            if (r.code) { this.error = `Cannot move to Trash: ${/Code=-?\d+ "([^"]+)"/.exec(r.stderr)?.[1] ?? r.stderr.trim()}`; return cx.notify(); }
            announceMove(path, null);
            closeOverlay(overlay);
        });
    }

    render() {
        const t = theme(), p = props() ?? {};
        const name = basename(p.path ?? ""), relative = relativeTo(p.root, p.path ?? "");
        const button = (id, label, primary, onClick) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
            .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
            .cursor_pointer().hover(s => s.opacity(0.88)).on_click(onClick).child(label);
        return v_flex().id("files-trash").track_focus(this.handle).size_full().min_h(0).p(18).gap(12).bg(t.popover).text_size(13)
            .on_key_down((e, cx) => {
                if (e.key === "enter") this.yes(cx);
                else if (e.key === "escape") closeOverlay(p.overlay);
                else return;
                cx.stop_propagation();
            })
            .child(h_flex().items_center().child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().text_color(t.foreground).child(`Move ${name} to the Trash?`))
                .child(div().text_size(11).text_color(t.dim).child("Esc")))
            .child(div().flex_1().min_h(0).text_color(this.error ? t.ansi1 : t.muted).child(this.error ?? `${relative}. You can put it back from the Trash.`))
            .child(h_flex().justify_end().gap(8).text_size(12)
                .child(button("trash-no", "Cancel", false, () => closeOverlay(p.overlay)))
                .child(button("trash-yes", this.busy ? "Moving…" : "Move to Trash", true, (_e, cx) => this.yes(cx))));
    }
}
