import { describe, expect, it } from "vitest";
import { AutoHide } from "./autoHide";

// An item on the right of a 2048-wide screen; the panel opens on the left.
const panel = { x: 80, y: 250, width: 440, height: 300 };
const item = { x: 1600, y: 400 };

describe("AutoHide", () => {
  it("stays open all the way from the item to the panel", () => {
    const hide = new AutoHide(item);
    for (let x = item.x; x >= 300; x -= 20) expect(hide.moved({ x, y: 400 }, panel)).toBe(false);
  });

  it("allows a curved path to the panel", () => {
    const hide = new AutoHide({ x: 1600, y: 1000 });
    for (let i = 0; i <= 40; i++) expect(hide.moved({ x: 1600 - i * 32, y: 1000 - 640 * Math.sin((i / 40) * (Math.PI / 2)) }, panel)).toBe(false);
  });

  it("closes when the cursor moves away or sideways", () => {
    expect(new AutoHide(item).moved({ x: 1950, y: 400 }, panel)).toBe(true);
    expect(new AutoHide(item).moved({ x: 1600, y: 800 }, panel)).toBe(true);
  });

  it("ignores small movements", () => {
    expect(new AutoHide(item).moved({ x: 1700, y: 500 }, panel)).toBe(false);
  });

  it("after reaching the panel, closes only well away from it", () => {
    const hide = new AutoHide(item);
    hide.moved({ x: 300, y: 400 }, panel);
    expect(hide.moved({ x: 600, y: 400 }, panel)).toBe(false);
    expect(hide.moved({ x: 900, y: 400 }, panel)).toBe(true);
  });
});

describe("AutoHide with the document panel beside the panel", () => {
  const side = { x: 530, y: 250, width: 440, height: 500 };
  it("treats both windows as one area: the far end of the side panel is still inside", () => {
    const hide = new AutoHide({ x: 1600, y: 400 });
    expect(hide.moved({ x: 300, y: 400 }, [panel, side])).toBe(false);
    // 400 px from the panel itself, but over the side panel.
    expect(hide.moved({ x: 960, y: 600 }, [panel, side])).toBe(false);
    expect(hide.moved({ x: 960, y: 600 }, panel)).toBe(true);
  });

  it("closes when the cursor leaves both", () => {
    const hide = new AutoHide({ x: 1600, y: 400 });
    hide.moved({ x: 300, y: 400 }, [panel, side]);
    expect(hide.moved({ x: 1500, y: 900 }, [panel, side])).toBe(true);
  });
});
