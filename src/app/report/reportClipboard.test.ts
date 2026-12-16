import { describe, expect, it } from "vitest";
import { makeReportClipboard } from "./reportClipboard";

/** A simulated clipboard: text and a file, and a change number, as the real one has. */
function sim() {
  const c = { text: "", file: undefined as string | undefined, seq: 1, fail: false };
  const keeper = makeReportClipboard({
    copyFile: async (f) => {
      if (c.fail) return false;
      c.file = f;
      c.text = "";
      c.seq++;
      return true;
    },
    sequence: () => c.seq,
  });
  /** The app's item copy: saves the text, clears, the game copies the item, and the text is written back (which drops a file). */
  const itemCopy = async (): Promise<void> => {
    const previous = c.text;
    const held = keeper.holds();
    c.text = "";
    c.file = undefined;
    c.seq++;
    c.text = "Item Class: Rings";
    c.seq++;
    c.text = previous;
    c.seq++;
    await keeper.restore(held);
  };
  return { c, keeper, itemCopy };
}

describe("the report on the clipboard", () => {
  it("survives an item copy: it is put back afterwards", async () => {
    const { c, keeper, itemCopy } = sim();
    expect(await keeper.copy("C:\\r.zip")).toBe(true);
    await itemCopy();
    expect(c.file).toBe("C:\\r.zip");
    await itemCopy();
    expect(c.file).toBe("C:\\r.zip");
  });
  it("is not put back over something the player copied since", async () => {
    const { c, keeper, itemCopy } = sim();
    await keeper.copy("C:\\r.zip");
    c.file = undefined;
    c.text = "something else";
    c.seq++;
    await itemCopy();
    expect(c.file).toBeUndefined();
    expect(c.text).toBe("something else");
  });
  it("does nothing when the report was never copied, or the copy failed", async () => {
    const { c, keeper, itemCopy } = sim();
    await itemCopy();
    expect(c.file).toBeUndefined();
    c.fail = true;
    expect(await keeper.copy("C:\\r.zip")).toBe(false);
    c.fail = false;
    await itemCopy();
    expect(c.file).toBeUndefined();
  });
  it("gives up quietly when putting it back fails, and doesn't try again", async () => {
    const { c, keeper, itemCopy } = sim();
    await keeper.copy("C:\\r.zip");
    c.fail = true;
    await itemCopy();
    c.fail = false;
    await itemCopy();
    expect(c.file).toBeUndefined();
  });
});
