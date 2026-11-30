import { test, expect } from "bun:test";
import { folderFor, nameError, follow, relativeTo } from "../mods/herdr-ide/paths.js";

test("a new item on a folder row goes inside the folder", () => {
    expect(folderFor("src/lib", true)).toBe("src/lib");
});

test("a new item on a file row goes in the file's folder", () => {
    expect(folderFor("src/lib/a.js", false)).toBe("src/lib");
});

test("a new item on a top-level file row goes in the root", () => {
    expect(folderFor("a.js", false)).toBe("");
});

test("the root itself is the empty relative path", () => {
    expect(relativeTo("/r", "/r")).toBe("");
    expect(relativeTo("/r", "/r/a/b")).toBe("a/b");
    expect(relativeTo("/r", "/rx/a")).toBe("/rx/a");
});

test("a name must be one path segment", () => {
    expect(nameError("a.js")).toBeNull();
    expect(nameError(" .env ")).toBeNull();
    for (const bad of ["", "  ", ".", "..", "a/b"]) expect(nameError(bad)).not.toBeNull();
});

test("an open file follows a rename of itself or a folder above it", () => {
    expect(follow("/r/a.js", "/r/a.js", "/r/b.js")).toBe("/r/b.js");
    expect(follow("/r/src/a.js", "/r/src", "/r/lib")).toBe("/r/lib/a.js");
});

test("an open file under a deleted path is gone", () => {
    expect(follow("/r/src/a.js", "/r/src", null)).toBeNull();
    expect(follow("/r/a.js", "/r/a.js", null)).toBeNull();
});

test("a file beside the moved path is left alone", () => {
    expect(follow("/r/srcx/a.js", "/r/src", null)).toBe("/r/srcx/a.js");
    expect(follow("/r/b.js", "/r/a.js", "/r/c.js")).toBe("/r/b.js");
});
