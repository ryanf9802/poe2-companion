import { describe, expect, it } from "vitest";
import { UiohookKey } from "uiohook-napi";
import { matches, parseHotkey } from "./hotkey";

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

describe("what each key fires", () => {
  const plain = parseHotkey("`")!;
  const price = parseHotkey("Control+`")!;
  const press = (ctrl: boolean) => ({ keycode: UiohookKey.Backquote, ctrlKey: ctrl, altKey: false, shiftKey: false });
  it("the plain hotkey doesn't fire the price key, and the price key doesn't fire the hotkey", () => {
    expect(matches(plain, press(false))).toBe(true);
    expect(matches(price, press(false))).toBe(false);
    expect(matches(plain, press(true))).toBe(false);
    expect(matches(price, press(true))).toBe(true);
  });
});
