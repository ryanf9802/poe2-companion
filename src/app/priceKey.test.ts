import { describe, expect, it } from "vitest";
import { priceAccelerator, priceKeyLabel } from "./priceKey";

describe("the price key", () => {
  it("is Ctrl plus the hotkey, and follows it when it changes", () => {
    expect(priceAccelerator("`")).toBe("Control+`");
    expect(priceKeyLabel("`")).toBe("Ctrl+`");
    expect(priceAccelerator("F2")).toBe("Control+F2");
    expect(priceAccelerator("Alt+`")).toBe("Control+Alt+`");
    expect(priceKeyLabel("Alt+`")).toBe("Ctrl+Alt+`");
  });
  it("has none when the hotkey already uses Ctrl", () => {
    expect(priceAccelerator("Control+F2")).toBeUndefined();
    expect(priceAccelerator("ctrl+q")).toBeUndefined();
    expect(priceKeyLabel("Control+F2")).toBeUndefined();
  });
});
