import { describe, expect, it } from "vitest";
import type { Row } from "../data/tables";
import { applyWikiItems, itemKey, type WikiItemsFile } from "./items";

const wiki = (items: WikiItemsFile["items"]): WikiItemsFile => ({ schema: 1, builtAt: "x", source: "x", items: [...items, ...Array.from({ length: 100 }, (_, i) => ({ n: `Filler ${i}`, c: "StackableCurrency" }))] });
const row = (name: string, cls = "Stackable Currency"): Row => ({ name, class: cls, description: "d" });

describe("items of Path of Exile 1 in the export", () => {
  it("spells names alike in both sources", () => {
    expect(itemKey("Hinekora&#039;s Lock")).toBe(itemKey("Hinekora's Lock"));
    expect(itemKey("Uncut Skill Gem (Level 12)")).toBe(itemKey("Uncut Skill Gem"));
  });
  it("drops the items the PoE2 wiki's item table doesn't list, by class in the report", () => {
    const { rows, report } = applyWikiItems([row("Orb of Alchemy"), row("Aberrant Fossil"), row("Rusted Reliquary Scarab", "Map Fragment"), row("Uncut Spirit Gem (Level 4)", "Uncut Reservation Gem Stackable")], wiki([{ n: "Orb of Alchemy", c: "StackableCurrency" }, { n: "Uncut Spirit Gem", c: "UncutReservationGemStackable" }]));
    expect(rows.map((r) => r.name)).toEqual(["Orb of Alchemy", "Uncut Spirit Gem (Level 4)"]);
    expect(report.dropped).toEqual({ "Stackable Currency": ["Aberrant Fossil"], "Map Fragment": ["Rusted Reliquary Scarab"] });
  });
  it("marks what the wiki says was removed, with the version", () => {
    const { rows, report } = applyWikiItems([row("Omen of Corruption", "Omen")], wiki([{ n: "Omen of Corruption", c: "Omen", r: "0.5.0" }]));
    expect(rows[0]).toMatchObject({ removed: "0.5.0" });
    expect(report.removed).toEqual([{ name: "Omen of Corruption", version: "0.5.0" }]);
  });
  it("keeps an item the table lacks but a wiki page has, and drops nothing without a real list", () => {
    expect(applyWikiItems([row("Expedition Logbook", "Expedition2Logbooks")], wiki([]), ["Expedition Logbook"]).rows).toHaveLength(1);
    expect(applyWikiItems([row("Aberrant Fossil")], undefined).rows).toHaveLength(1);
    expect(applyWikiItems([row("Aberrant Fossil")], { schema: 1, builtAt: "x", source: "x", items: [] }).rows).toHaveLength(1);
  });
});
