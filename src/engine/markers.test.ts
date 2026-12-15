import { describe, expect, it } from "vitest";
import { findMarkers, splitSegments } from "./markers";

describe("splitSegments", () => {
  it("splits prose and markers on their own lines", () => {
    const s = splitSegments("**Keep it.**\n\n[[compare:hovered, ring1]]\n\n- good roll\n[[item:hovered]]");
    expect(s.map((x) => x.kind)).toEqual(["text", "component", "text", "component"]);
    expect(s[1]).toMatchObject({ name: "compare", args: ["hovered", "ring1"], key: "compare:hovered,ring1" });
  });

  it("leaves a marker in the middle of a line alone", () => {
    expect(splitSegments("see [[item:hovered]] here")).toEqual([{ kind: "text", text: "see [[item:hovered]] here" }]);
  });

  it("holds back a half-streamed marker while streaming", () => {
    for (const tail of ["[", "[[", "[[item", "[[item:hov", "[[compare:hovered,ri]"]) {
      const s = splitSegments(`**Yes.**\n\n${tail}`, true);
      expect(s.map((x) => x.kind)).toEqual(["text", "pending"]);
    }
  });

  it("does not hide ordinary text or a finished answer", () => {
    expect(splitSegments("A list:\n[x] done", true).map((x) => x.kind)).toEqual(["text"]);
    expect(splitSegments("[[item:hovered", false).map((x) => x.kind)).toEqual(["text"]);
    expect(splitSegments("[[item:hovered]]", true).map((x) => x.kind)).toEqual(["component"]);
  });

  it("handles CRLF", () => {
    expect(splitSegments("a\r\n[[item:hovered]]\r\nb").map((x) => x.kind)).toEqual(["text", "component", "text"]);
  });
});

describe("findMarkers", () => {
  it("lists each distinct marker once", () => {
    expect(findMarkers("[[item:hovered]]\ntext\n[[item:hovered]]\n[[item:ring1]]").map((m) => m.key)).toEqual(["item:hovered", "item:ring1"]);
  });
});
