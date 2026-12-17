import { describe, expect, it } from "vitest";
import { addPriceCheck, MAX_PRICE_CHECKS, normalizePriceChecks, type PriceCheckRecord } from "./priceChecks";

const rec = (id: string, at: number): PriceCheckRecord => ({ id, at, startedAt: at - 5, name: "Doom Crown", rarity: "Rare", q: "Price check: [Doom Crown]", text: "**x**", context: "facts" });

describe("recent price checks", () => {
  it("keeps the newest, newest first, and no more than the limit", () => {
    let list: PriceCheckRecord[] = [];
    for (let i = 0; i < MAX_PRICE_CHECKS + 5; i++) list = addPriceCheck(list, rec(`p${i}`, i));
    expect(list).toHaveLength(MAX_PRICE_CHECKS);
    expect(list[0]!.id).toBe(`p${MAX_PRICE_CHECKS + 4}`);
    expect(list.at(-1)!.id).toBe("p5");
  });
  it("replaces a check with the same id", () => {
    const list = addPriceCheck([rec("a", 1)], { ...rec("a", 2), text: "later" });
    expect(list).toHaveLength(1);
    expect(list[0]!.text).toBe("later");
  });
  it("loads what was saved, drops what is malformed, and survives a file of nothing", () => {
    const saved = { version: 1, checks: [rec("a", 1), { id: 5 }, null, { id: "b", name: "x", text: "y", at: 9 }] };
    expect(normalizePriceChecks(JSON.parse(JSON.stringify(saved))).map((c) => c.id)).toEqual(["b", "a"]);
    expect(normalizePriceChecks(undefined)).toEqual([]);
    expect(normalizePriceChecks("junk")).toEqual([]);
  });
});
