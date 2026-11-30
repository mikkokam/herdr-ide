// Path rules for the tree's New, Rename and Delete; plain functions so bun can test them without Herdr.

// The folder, relative to the root, that a new item made from a row goes in: the row itself when it is a folder.
export const folderFor = (path, dir) => dir ? path : path.slice(0, Math.max(0, path.lastIndexOf("/")));

export function nameError(name) {
    const n = name.trim();
    if (!n) return "Type a name.";
    if (n === "." || n === "..") return "That name is reserved.";
    if (n.includes("/")) return "A name cannot contain /.";
    return null;
}

// Where an open file is after `from` moved to `to`: null when `to` is null (deleted), the file itself when not under `from`.
export function follow(file, from, to) {
    if (file !== from && !file.startsWith(`${from}/`)) return file;
    return to === null ? null : to + file.slice(from.length);
}
