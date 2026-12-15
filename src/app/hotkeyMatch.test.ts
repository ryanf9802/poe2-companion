import { describe, expect, it } from "vitest";
import { sameHotkey } from "./hotkeyMatch";

describe("sameHotkey", () => {
  it("matches the plain key", () => {
    expect(sameHotkey("`", "`")).toBe(true);
    expect(sameHotkey("`", "-")).toBe(false);
  });
  it("ignores case, modifier order and Ctrl vs Control", () => {
    expect(sameHotkey("Alt+`", "alt+`")).toBe(true);
    expect(sameHotkey("Control+Alt+X", "alt+ctrl+x")).toBe(true);
  });
  it("doesn't match a different set of modifiers or nothing at all", () => {
    expect(sameHotkey("Alt+`", "`")).toBe(false);
    expect(sameHotkey("Control+Shift+F2", "Control+F2")).toBe(false);
    expect(sameHotkey("", "")).toBe(false);
  });
});
