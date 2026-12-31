import { describe, expect, it } from "vitest";
import type { GameTables } from "../data/tablesQuery";
import type { ParsedItem } from "../item/types";
import { index } from "./fixtures";
import { planJewelMarket } from "./jewel";

const row = (id: string, text: string, bases: string[], kind = "normal") => ({ id, name: "Vivid", text, generation: "prefix", kind, level: 1, groups: [id], bases });
const rows = [
  row("a", "(2-4)% increased Attack Speed", ["Emerald", "Diamond"]),
  row("b", "(5-10)% increased Armour", ["Ruby", "Diamond"]),
  row("c", "Notable Passive Skills in Radius also grant (2-3)% increased Attack Speed", ["Time-Lost Emerald"]),
  row("d", "(9-9)% increased Cast Speed", ["Emerald"], "desecrated"),
];
const tables = { rows: () => rows } as unknown as GameTables;
const texts = (r: ReturnType<typeof planJewelMarket>) => (r && "card" in r ? r.card.rows.map((x) => x.text) : r);
const attached = (baseType: string) => ({ label: "this item", item: { itemClass: "Jewels", baseType, properties: {}, mods: [{ kind: "explicit", text: "3% increased Attack Speed" }] } as unknown as ParsedItem });

describe("market filters for jewels", () => {
  it("plans a colour's ordinary stats, leaving out desecrated ones", () => {
    const plan = planJewelMarket({ slot: "emerald", stats: ["attack speed", "cast speed"] }, { index }, tables);
    expect(texts(plan)).toEqual(["#% increased Attack Speed"]);
    expect(plan && "card" in plan && plan.card.notes).toContain("Base type: Emerald.");
  });
  it("searches Time-Lost jewels with the radius wording", () => {
    expect(texts(planJewelMarket({ slot: "time-lost jewel", stats: ["attack speed"] }, { index }, tables))).toEqual(["Notable Passive Skills in Radius also grant #% increased Attack Speed"]);
  });
  it("takes the kind, colour and values to beat from an attached jewel", () => {
    const plan = planJewelMarket({ stats: ["attack speed"] }, { index, baseline: attached("Emerald") }, tables);
    expect(plan && "card" in plan && plan.card.rows[0]).toMatchObject({ min: 4, current: 3, basis: "yours" });
  });
  it("leaves other kinds of item alone", () => {
    for (const slot of ["ring", "Ruby Ring", "jewellery", "helmet"]) expect(planJewelMarket({ slot }, { index, baseline: attached("Emerald") }, tables)).toBeUndefined();
    expect(planJewelMarket({}, { index }, tables)).toBeUndefined();
  });
});
