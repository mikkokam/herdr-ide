// herdr-ide: one view per props.role, since Herdr refuses imports across mod folders.
import { View } from "gpui-kit";
import { props } from "herdr";
import { Files } from "./files.js";
import { EditorPane } from "./editor.js";
import { Menu, TrashDialog } from "./menu.js";

const ROLES = { files: Files, editor: EditorPane, menu: Menu, tabs: Menu, trash: TrashDialog };

export default class Ide extends View {
    init(p, cx) {
        const role = (p ?? props())?.role;
        this.view = new (ROLES[role] ?? Files)();
        this.view.init(p, cx);
    }

    render(cx) {
        return this.view.render(cx);
    }
}
