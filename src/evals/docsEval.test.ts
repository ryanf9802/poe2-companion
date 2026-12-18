import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDoc, failed, type Doc } from "../engine/docs";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import { runCheck, type Subject } from "./checks";
import { loadCases } from "./cases";
import { seededDocs } from "./docs";
import type { CheckSpec, EvalCase } from "./types";

const root = path.resolve(import.meta.dirname, "../..");
const doc = (spec: Parameters<typeof createDoc>[1]): Doc => {
  const r = createDoc([], spec, 1);
  if (failed(r)) throw new Error(r.error);
  return r.doc;
};
const subject = (docs: Doc[], placed: string | null = docs[0]?.id ?? null): Subject => ({ text: "**Done.**", sources: [], components: placed ? { [`doc:${placed}`]: { type: "doc", id: placed } } : {}, lookups: [], wikiText: "", docs });
const check = (spec: CheckSpec, s: Subject) => runCheck(spec, s, { engine: {} as never });

const sheet = doc({ title: "Plan", kind: "sheet", columns: [{ name: "Item" }, { name: "Qty", type: "number" }, { name: "Cost", type: "number", formula: "=Qty*3", footer: "=SUM(Cost)" }], rows: [{ Item: "Exalted Orb", Qty: 4 }, { Item: "Chaos Orb", Qty: 2 }] });
const list = doc({ title: "Armour", kind: "list", columns: [{ name: "Name" }], check: "Seen", copyColumn: "Name", rows: [{ Name: "Rusted Cuirass" }, { Name: "Fur Plate" }, { Name: "Chain Mail" }] });

describe("the document check", () => {
  it("looks at the document the answer placed, as the thread holds it", async () => {
    expect((await check({ type: "document", kind: "sheet", minRows: 2, formula: true, noErrors: true, number: 18 }, subject([sheet]))).ok).toBe(true);
    expect((await check({ type: "document", kind: "list", minRows: 3, has: ["rusted", "^Fur Plate$"], notHas: ["Runeforged"], copy: true, ticked: 0 }, subject([list]))).ok).toBe(true);
  });

  it("fails with the reason", async () => {
    const out = async (spec: CheckSpec, s: Subject) => (await check(spec, s)).detail;
    expect(await out({ type: "document" }, subject([list], null))).toMatch(/no document in the answer/);
    expect(await out({ type: "document", kind: "sheet" }, subject([list]))).toMatch(/it is a list/);
    expect(await out({ type: "document", minRows: 9 }, subject([list]))).toMatch(/3 rows/);
    expect(await out({ type: "document", has: ["Full Plate"], notHas: ["Chain"] }, subject([list]))).toMatch(/no row Full Plate; has a row Chain/);
    expect(await out({ type: "document", ticked: 2 }, subject([list]))).toMatch(/0 ticked/);
    expect(await out({ type: "document", formula: true }, subject([list]))).toMatch(/no formula/);
    expect(await out({ type: "document", number: 99 }, subject([sheet]))).toMatch(/no 99 in it/);
    expect(await out({ type: "document", copy: true }, subject([sheet]))).toMatch(/no Copy buttons/);
    const broken = doc({ title: "B", kind: "sheet", columns: [{ name: "A", type: "number" }, { name: "B", type: "number" }], rows: [{ A: 1, B: "=A/0" }] });
    expect(await out({ type: "document", noErrors: true }, subject([broken]))).toMatch(/errors: #DIV\/0!/);
  });
});

describe("the document cases", async () => {
  const cases = await loadCases(path.join(root, "evals", "cases"));
  const mine = cases.filter((c) => c.id.startsWith("docs-"));

  it("load, with the neutral wording and a source", () => {
    expect(mine.map((c) => c.id)).toEqual(["docs-body-armour-all-bases", "docs-follow-up-unticked", "docs-follow-up-remove-ticked", "docs-sheet-formula-total", "docs-follow-up-same-shape-helmets"]);
    for (const c of mine) expect(c.source).toMatch(/#130/);
  });

  it("seed a follow-up's document by the tool's own code, with the player's ticks", () => {
    const data: GameData = {
      gameVersion: "1.0.0.4",
      source: "t",
      builtAt: "",
      implicits: {},
      mods: [],
      bases: ["Rusted Cuirass", "Fur Plate", "Chain Mail", "Iron Cuirass"].map((name, i) => ({ name, itemClass: "Body Armour", tags: [name === "Chain Mail" ? "str_dex_armour" : "str_armour", "body_armour"], dropLevel: i, requirements: { level: i, str: 0, dex: 0, int: 0 }, props: { armour: 10 }, implicits: [] })),
    };
    const c = mine.find((x) => x.id === "docs-follow-up-unticked") as EvalCase;
    const seeded = seededDocs(c, new GameDataIndex(data), undefined);
    const d = seeded.docs()[0]!;
    expect(d.rows.map((r) => [r.cells[1], r.cells[0]])).toEqual([["Rusted Cuirass", true], ["Fur Plate", true], ["Iron Cuirass", false], ["Chain Mail", true]]);
    expect(seeded.touched.size).toBe(0);
    expect(seededDocs({ ...c, documents: undefined }, undefined, undefined).docs()).toEqual([]);
    expect(() => seededDocs({ ...c, documents: [{ ...c.documents![0]!, ticked: ["Nope"] }] }, new GameDataIndex(data), undefined)).toThrow(/no row "Nope"/);
  });
});
