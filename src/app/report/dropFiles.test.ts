import { describe, expect, it } from "vitest";
import { dropEffectBuffer, dropFilesBuffer } from "./dropFiles";

describe("file copy on the clipboard", () => {
  it("builds the DROPFILES structure byte by byte", () => {
    const b = dropFilesBuffer(["C:\\a b\\é.zip"]);
    // pFiles = 20, pt = (0,0), fNC = 0, fWide = 1
    expect([...b.subarray(0, 20)]).toEqual([20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]);
    // the name in UTF-16, a NUL after it, and one more NUL to end the list
    const name = "C:\\a b\\é.zip";
    expect(b.subarray(20).toString("utf16le")).toBe(`${name}\0\0`);
    expect(b.length).toBe(20 + (name.length + 2) * 2);
    expect([...b.subarray(b.length - 4)]).toEqual([0, 0, 0, 0]);
  });
  it("handles several files and characters outside the basic plane", () => {
    const b = dropFilesBuffer(["C:\\one.zip", "C:\\two \u{1F600}.zip"]);
    expect(b.subarray(20).toString("utf16le")).toBe("C:\\one.zip\0C:\\two \u{1F600}.zip\0\0");
  });
  it("refuses nothing and paths with a NUL", () => {
    expect(() => dropFilesBuffer([])).toThrow();
    expect(() => dropFilesBuffer(["C:\\a\0b"])).toThrow();
    expect(() => dropFilesBuffer([""])).toThrow();
  });
  it("asks for a copy, not a move", () => {
    expect([...dropEffectBuffer()]).toEqual([1, 0, 0, 0]);
  });
});
