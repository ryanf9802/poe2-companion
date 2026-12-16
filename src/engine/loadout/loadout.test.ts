import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { GameDataIndex } from "../data/gamedata";
import type { GameData } from "../data/types";
import { parseItem } from "../item/parse";
import mini from "../testdata/mini-game-data.json";
import { buildTags } from "./buildTags";
import { loadoutFacts } from "./facts";
import { GEARSET } from "./fixtures";
import { reviewLoadout, type LoadoutReport } from "./loadout";

const index = new GameDataIndex(mini as GameData);
const reports = (texts: string[]) => texts.map((t) => analyzeItem(parseItem(t), index));
const BUILD = "physical damage druid, Shaman ascendancy, bear skills (Rampage, Maul, Slam, Pounce, Ferocious Roar)";
const skills = { names: ["Rampage", "Maul", "Pounce", "Ferocious Roar"], tags: (n: string) => ({ Rampage: ["Attack", "Melee", "Slam"], Maul: ["Attack", "Melee", "Strike"], Pounce: ["Attack", "Melee"], "Ferocious Roar": ["Warcry"] })[n] };
const share = (r: LoadoutReport, key: keyof LoadoutReport["totals"]) => Object.fromEntries(r.totals[key].parts.map((p) => [p.piece, p.value]));

// The twelve items of a real endgame set. Every number below was added up by hand from the copies.
describe("a real set of twelve items", () => {
  const r = reviewLoadout(reports(GEARSET), { build: BUILD, skills });

  it("finds each piece's slot, counts rings and charms, and says what wasn't sent", () => {
    const by = Object.fromEntries(r.slots.map((s) => [s.slot, s.pieces.length]));
    expect(by).toMatchObject({ weapon: 1, helmet: 1, bodyArmour: 1, gloves: 1, boots: 1, amulet: 1, ring: 2, charm: 3, manaFlask: 1 });
    expect(r.missing.map((m) => m.label)).toEqual(["belt", "life flask"]);
    expect(r.tooMany).toEqual([]);
  });

  it("adds up the elemental resistances with each piece's share: fire 68, cold 41, lightning 104 (the amulet's -10 and the runes included, charms not)", () => {
    expect(r.totals.fire.value).toBe(68);
    expect(r.totals.cold.value).toBe(41);
    expect(r.totals.lightning.value).toBe(104);
    expect(share(r, "fire")).toEqual({ "Briar Grip": 23, "Thorn Bastion": 19, "Gale Stride": 18, "Dusk Band": 9, "Rondel of Fragility": -10, "Hollow Coil": 9 });
    expect(share(r, "cold")).toEqual({ "Gale Stride": 33, "Dusk Band": 9, "Rondel of Fragility": -10, "Hollow Coil": 9 });
    expect(r.totals.chaos.value).toBe(0);
  });

  it("adds up flat life (boots 137, gloves 27 + 20, helmet 18), attributes, defences, movement speed", () => {
    expect(r.totals.lifeFlat.value).toBe(202);
    expect(share(r, "lifeFlat")).toEqual({ "Briar Grip": 47, "Ash Crown": 18, "Gale Stride": 137 });
    expect(r.noLife).toEqual(["Thorn Bastion", "Dusk Band", "Rondel of Fragility", "Hollow Coil"]);
    expect(r.totals.strength.value).toBe(34);
    expect(r.totals.intelligence.value).toBe(27);
    expect(r.totals.armour.value).toBe(376 + 784 + 651);
    expect(r.totals.movement.value).toBe(30);
    expect(r.totals.spirit.value).toBe(0);
  });

  it("measures resistances against the cap: with no area known the endgame's -60 is assumed and said so", () => {
    expect(r.resistance.penalty).toBe(60);
    expect(r.resistance.penaltyAssumed).toBe(true);
    expect(r.resistance.effective).toEqual({ fire: 8, cold: -19, lightning: 44 });
    expect(r.resistance.gap).toEqual({ fire: 67, cold: 94, lightning: 31 });
    const campaign = reviewLoadout(reports(GEARSET), { build: BUILD, area: { act: 3 } });
    expect(campaign.resistance.effective).toEqual({ fire: 48, cold: 21, lightning: 84 });
    expect(campaign.resistance.penaltyAssumed).toBe(false);
  });

  it("takes the player's own numbers over the sums, and the gap to 75 from them", () => {
    const s = reviewLoadout(reports(GEARSET), { build: BUILD, sheet: { fire: 25, cold: 25, lightning: 50, life: 2400 } });
    expect(s.resistance.effective).toEqual({ fire: 25, cold: 25, lightning: 50 });
    expect(s.resistance.gap).toEqual({ fire: 50, cold: 50, lightning: 25 });
    expect(s.resistance.from).toEqual({ fire: "sheet", cold: "sheet", lightning: "sheet" });
    expect(s.lifeFlat).toEqual({ value: 2400, source: "sheet" });
    expect(s.problems[0]!.title).toContain("fire 25 (50 short), cold 25 (50 short), lightning 50 (25 short)");
    // Only what the player gave is replaced.
    const partial = reviewLoadout(reports(GEARSET), { sheet: { fire: 70 } });
    expect(partial.resistance.from).toEqual({ fire: "sheet", cold: "items", lightning: "items" });
    expect(partial.resistance.effective.cold).toBe(-19);
  });

  it("names the amulet's trade-off: what it costs and what it gives", () => {
    const pen = r.penalties.find((p) => p.piece === "Rondel of Fragility")!;
    expect(pen.takes).toEqual(["-10% to all Elemental Resistances"]);
    expect(pen.without).toEqual({ fire: 18, cold: -9, lightning: 54 });
    expect(pen.gives.join("|")).toContain("10% increased Skill Speed");
    expect(pen.gives.join("|")).toContain("22% increased Damage");
  });

  it("finds sockets: none shown on the gloves, body armour and helmet; the boots full and corrupted; one empty on the talisman", () => {
    const by = Object.fromEntries(r.sockets.map((s) => [s.piece, s]));
    for (const n of ["Briar Grip", "Thorn Bastion", "Ash Crown"]) expect(by[n], n).toMatchObject({ sockets: 0, canAdd: true });
    expect(by["Gale Stride"]).toMatchObject({ sockets: 2, filled: 2, empty: 0, corrupted: true, canAdd: false });
    expect(by["Surge of the Tide"]).toMatchObject({ sockets: 2, filled: 1, empty: 1 });
  });

  it("finds the modifiers that do nothing for a physical melee build, and none that do", () => {
    expect(r.dead.map((d) => `${d.piece}: ${d.line}`)).toEqual([
      "Ash Crown: 9% increased Rarity of Items found",
      "Dusk Band: 9% increased Rarity of Items found",
      "Hollow Coil: 28% increased Chaos Damage",
      "Hollow Coil: 15% increased Light Radius",
      "Hollow Coil: 7% increased Rarity of Items found",
    ]);
  });

  it("ranks the problems by rule: resistance, life, dead modifiers, sockets, low tiers, charms and flasks", () => {
    // (Low tiers need the base data's ladders: the small test data has none for these bases; see the test below.)
    expect(r.problems.map((p) => p.kind)).toEqual(["resistance", "life", "dead", "sockets", "consumable"]);
    expect(r.problems[2]!.piece).toBe("Hollow Coil");
    expect(r.problems[1]!.title).toContain("Thorn Bastion");
    expect(r.problems[4]!.reason).toMatch(/item level hardly decides/);
  });

  it("keeps the boots: 137 life and 30% movement speed, corrupted", () => {
    expect(r.keep).toEqual([{ piece: "Gale Stride", why: "137 life, 30% increased movement speed, corrupted, so it can't be changed" }]);
  });

  it("notes the armour mix without condemning it", () => {
    expect(r.notes.join(" ")).toMatch(/Gale Stride give.* evasion or energy shield instead\. That is a mix, not an error/);
    expect(r.problems.some((p) => /evasion/i.test(p.title))).toBe(false);
  });

  it("leaves charms and flasks out of the sums", () => {
    expect(r.consumablesSkipped).toHaveLength(4);
    expect(share(r, "lightning")["Herbal Topaz Charm of the Medic"]).toBeUndefined();
  });

  it("tells the model all of it, with the build at the top and the missing slots as a question, never as empty", () => {
    const facts = loadoutFacts(r, { cardLabel: "ring: Hollow Coil" });
    expect(facts.split("\n")[1]).toMatch(/^Build \(the player's own words/);
    expect(facts).toContain("Fire resistance: 68% (Briar Grip +23%, Thorn Bastion +19%, Gale Stride +18%, Dusk Band +9%, Rondel of Fragility -10%, Hollow Coil +9%)");
    expect(facts).toContain("Not among the items the player sent: belt, life flask.");
    expect(facts).toContain("never call these slots empty");
    expect(facts).toContain("[[market:review]]");
    expect(facts).toContain("Rondel of Fragility takes resistance away");
    expect(facts).toContain("without passives");
  });
});

describe("other sets", () => {
  it("counts two pieces for one slot and an absent second ring", () => {
    const helm = GEARSET[3]!;
    const r = reviewLoadout(reports([helm, helm.replace("Ash Crown", "Other Crown"), GEARSET[5]!]));
    expect(r.tooMany).toEqual([{ slot: "helmet", pieces: ["Ash Crown", "Other Crown"] }]);
    expect(r.missing.map((m) => m.label)).toContain("second ring");
    expect(r.notes.join(" ")).toMatch(/2 pieces were sent for the helmet slot/);
  });

  it("calls a rare weak when most of its modifiers are in low tiers, last before charms and flasks", () => {
    const weakHelm = GEARSET[3]!.replace(/\(Tier: \d+\)/g, "(Tier: 9)");
    const r = reviewLoadout(reports([weakHelm, GEARSET[0]!, GEARSET[7]!, GEARSET[8]!]));
    expect(r.weak).toEqual([{ piece: "Ash Crown", reasons: ["6 of 6 modifiers are three or more tiers below the best its item level allows"] }]);
    expect(r.problems.map((p) => p.kind)).toEqual(expect.arrayContaining(["tier", "consumable"]));
    expect(r.problems.at(-1)!.kind).toBe("consumable");
    expect(r.problems.at(-2)!.kind).toBe("tier");
  });

  it("never offers a socket on a corrupted or a unique piece, and is silent about jewellery", () => {
    const r = reviewLoadout(reports([GEARSET[4]!, GEARSET[0]!, GEARSET[5]!]));
    expect(r.sockets.map((s) => s.piece).sort()).toEqual(["Gale Stride", "Surge of the Tide"]);
    expect(r.sockets.every((s) => !s.canAdd)).toBe(true);
  });

  it("without a build judges nothing but light radius and item rarity, and says so in the facts", () => {
    const r = reviewLoadout(reports(GEARSET));
    expect(r.dead.map((d) => d.reason)).not.toContain("chaos damage, and the build deals none");
    expect(r.dead.some((d) => /light radius/.test(d.reason))).toBe(true);
    expect(loadoutFacts(r)).toContain("No build is saved");
  });

  it("a chaos build keeps its chaos ring", () => {
    const r = reviewLoadout(reports(GEARSET), { build: "chaos damage caster with poison" });
    expect(r.dead.some((d) => /chaos/.test(d.line))).toBe(false);
  });

  it("nothing wrong at the cap, with life on every piece, makes no problems of those kinds", () => {
    const ok = reviewLoadout(reports(GEARSET), { sheet: { fire: 75, cold: 80, lightning: 75 } });
    expect(ok.problems.map((p) => p.kind)).not.toContain("resistance");
    expect(buildTags(BUILD).known).toBe(true);
  });
});
