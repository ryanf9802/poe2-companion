import { describe, expect, it } from "vitest";
import { UiohookKey } from "uiohook-napi";
import { parseHotkey } from "./hotkey";

describe("parseHotkey", () => {
  it("parses a bare backquote", () => {
    expect(parseHotkey("`")).toEqual({ keycode: UiohookKey.Backquote, ctrl: false, alt: false, shift: false });
  });

  it("parses modifiers, letters, digits and function keys", () => {
    expect(parseHotkey("Alt+`")).toMatchObject({ keycode: UiohookKey.Backquote, alt: true });
    expect(parseHotkey("Control+Shift+Q")).toMatchObject({ keycode: UiohookKey.Q, ctrl: true, shift: true, alt: false });
    expect(parseHotkey("F2")).toMatchObject({ keycode: UiohookKey.F2 });
    expect(parseHotkey("Control+5")).toMatchObject({ keycode: UiohookKey[5], ctrl: true });
    expect(parseHotkey("num7")).toMatchObject({ keycode: UiohookKey.Numpad7 });
  });

  it("rejects unknown keys", () => {
    expect(parseHotkey("Control+Banana")).toBeUndefined();
    expect(parseHotkey("")).toBeUndefined();
  });
});
