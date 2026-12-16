import { describe, expect, it } from "vitest";
import { MAX_ITEMS, STALE_MS, addItemAt, shortText, arrowTakenByRecall, hasText, itemIds, keptOnNewThread, mapItems, modelText, normalize, planAdd, plainText, spacing, splice, units, type Seg } from "./question";

const t = (text: string): Seg => ({ t: text });
const item = (id: string): Seg => ({ item: id });
const insertPlan = { action: "insert", replaceAll: false } as const;

describe("the box as segments", () => {
  it("joins text, drops empties and turns line breaks and non-breaking spaces into spaces", () => {
    expect(normalize([t("a"), t(""), t("b c"), item("x"), t("d\n e")])).toEqual([t("ab c"), item("x"), t("d e")]);
    expect(normalize([t("​")])).toEqual([]);
  });

  it("counts an item as one position", () => {
    expect(units([t("is "), item("a"), t(" ok")])).toBe(7);
    expect(itemIds([item("a"), t(" "), item("b"), item("a")])).toEqual(["a", "b"]);
  });

  it("splices over a selection, an item included", () => {
    const box = [t("is "), item("a"), t(" better?")];
    expect(splice(box, 3, 4, [])).toEqual([t("is  better?")]);
    expect(splice(box, 0, 3, [t("was ")])).toEqual([t("was "), item("a"), t(" better?")]);
    expect(splice(box, 3, 3, [item("b")])).toEqual([t("is "), item("b"), item("a"), t(" better?")]);
  });

  it("tells typed text from items alone", () => {
    expect(hasText([item("a"), t("  ")])).toBe(false);
    expect(hasText([item("a"), t(" x")])).toBe(true);
  });
});

describe("adding an item at the caret", () => {
  it("goes mid-text with a space on each side, and the caret lands after it", () => {
    const r = addItemAt([t("is better than")], { start: 2, end: 2 }, "a", insertPlan);
    expect(r.segs).toEqual([t("is "), item("a"), t(" better than")]);
    expect(r.sel).toEqual({ start: 4, end: 4 });
  });

  it("starts the box with no space before it, and ends it with a space to type after", () => {
    expect(addItemAt([], { start: 0, end: 0 }, "a", insertPlan).segs).toEqual([item("a"), t(" ")]);
    const end = addItemAt([t("compare")], { start: 7, end: 7 }, "a", insertPlan);
    expect(end.segs).toEqual([t("compare "), item("a"), t(" ")]);
    expect(end.sel.start).toBe(units(end.segs));
  });

  it("adds no space where one is already there, or before closing punctuation", () => {
    expect(spacing("is ", " better")).toEqual({ pre: "", post: "" });
    expect(spacing("is", "?")).toEqual({ pre: " ", post: "" });
    expect(spacing("", "")).toEqual({ pre: "", post: " " });
  });

  it("replaces selected text", () => {
    const r = addItemAt([t("is this one better")], { start: 3, end: 12 }, "a", insertPlan);
    expect(plainText(r.segs, () => "A")).toBe("is [A] better");
  });

  it("puts a second item beside the first with a space between", () => {
    const first = addItemAt([], { start: 0, end: 0 }, "a", insertPlan);
    const second = addItemAt(first.segs, first.sel, "b", insertPlan);
    expect(plainText(second.segs, (id) => id.toUpperCase())).toBe("[A] [B]");
  });
});

describe("which items are added", () => {
  const at = (map: Record<string, number>) => (id: string) => map[id];
  it("never adds the same item twice", () => {
    expect(planAdd([item("a")], "a", at({ a: 0 }), 1000)).toEqual({ action: "skip", why: "present" });
  });

  it("stops at 24", () => {
    const box = Array.from({ length: MAX_ITEMS }, (_, i) => item(`i${i}`));
    expect(planAdd(box, "new", () => 0, 0)).toEqual({ action: "skip", why: "full" });
    expect(planAdd(box.slice(1), "new", () => 0, 0)).toEqual({ action: "insert", replaceAll: false });
  });

  it("replaces a forgotten set of items with no text after five minutes, never one with text", () => {
    const now = 10 * STALE_MS;
    expect(planAdd([item("a")], "b", at({ a: now - STALE_MS - 1 }), now)).toEqual({ action: "insert", replaceAll: true });
    expect(planAdd([item("a")], "b", at({ a: now - STALE_MS }), now)).toEqual({ action: "insert", replaceAll: false });
    expect(planAdd([t("is "), item("a")], "b", at({ a: 0 }), now)).toEqual({ action: "insert", replaceAll: false });
  });

  it("goes by the newest item of the set", () => {
    const now = 10 * STALE_MS;
    expect(planAdd([item("a"), item("c")], "b", at({ a: 0, c: now - 1000 }), now)).toEqual({ action: "insert", replaceAll: false });
  });

  it("starts over on a replaced set", () => {
    const r = addItemAt([item("a"), t(" ")], { start: 2, end: 2 }, "b", { action: "insert", replaceAll: true });
    expect(r.segs).toEqual([item("b"), t(" ")]);
  });
});

describe("the question as it is sent and shown", () => {
  const box = [t("is "), item("x1"), t(" better than "), item("x2"), t(" for bleed?")];
  it("gives the model refs in place", () => {
    const refs: Record<string, { ref: string; name: string }> = { x1: { ref: "item1", name: "Bramble Needle" }, x2: { ref: "item2", name: "Doom Song" } };
    expect(modelText(box, (id) => refs[id]!)).toBe("is [item1: Bramble Needle] better than [item2: Doom Song] for bleed?");
  });
  it("shows names in brackets in place", () => {
    expect(plainText(box, (id) => (id === "x1" ? "Bramble Needle" : "Doom Song"))).toBe("is [Bramble Needle] better than [Doom Song] for bleed?");
  });
  it("swaps ids, and writes out an item it can't map", () => {
    expect(mapItems(box, (id) => (id === "x1" ? "item1" : undefined), (id) => `[${id}]`)).toEqual([t("is "), item("item1"), t(" better than [x2] for bleed?")]);
  });
});

describe("recall and new thread", () => {
  it("takes the arrow only at the first or last line with nothing selected", () => {
    expect(arrowTakenByRecall("ArrowUp", 0, 3, true)).toBe(true);
    expect(arrowTakenByRecall("ArrowUp", 1, 3, true)).toBe(false);
    expect(arrowTakenByRecall("ArrowDown", 2, 3, true)).toBe(true);
    expect(arrowTakenByRecall("ArrowDown", 1, 3, true)).toBe(false);
    expect(arrowTakenByRecall("ArrowUp", 0, 3, false)).toBe(false);
  });

  it("keeps only the items copied during this opening, in the box's order", () => {
    const box = [t("hello "), item("old"), t(" and "), item("b"), t(" "), item("a")];
    expect(keptOnNewThread(box, new Set(["a", "b"]))).toEqual([item("b"), t(" "), item("a"), t(" ")]);
    expect(keptOnNewThread(box, new Set())).toEqual([]);
  });
});

describe("a question cut for a line", () => {
  const q = "my equipment: [Undiluted Ultimate Life Flask of the Apprentice] [Doom Crown] and more";
  it("is left alone when it fits", () => expect(shortText(q, 200)).toBe(q));
  it("is never cut in the middle of an item's name", () => {
    const cut = shortText(q, 40);
    expect(cut).toBe("my equipment:…");
    expect(shortText(q, 70)).toBe("my equipment: [Undiluted Ultimate Life Flask of the Apprentice]…");
  });
});
