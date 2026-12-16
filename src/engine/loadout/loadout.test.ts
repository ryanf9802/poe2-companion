import { describe, expect, it } from "vitest";
import { analyzeItem } from "../analyze";
import { GameDataIndex } from "../data/gamedata";
import type { GameData } from "../data/types";
import { parseItem } from "../item/parse";
import mini from "../testdata/mini-game-data.json";
import { buildTags } from "./buildTags";
import { loadoutFacts } from "./facts";
import { CASTER_BUILD, CASTER_SET, GEARSET, GEARSET2, GEARSET2_BUILD } from "./fixtures";
import { reviewLoadout, type LoadoutReport } from "./loadout";
import { runeTableFrom } from "./runes";

const index = new GameDataIndex(mini as GameData);
const reports = (texts: string[]) => texts.map((t) => analyzeItem(parseItem(t), index));
const BUILD = "physical damage druid, Shaman ascendancy, bear skills (Rampage, Maul, Slam, Pounce, Ferocious Roar)";
const skills = { names: ["Rampage", "Maul", "Pounce", "Ferocious Roar"], tags: (n: string) => ({ Rampage: ["Attack", "Melee", "Slam"], Maul: ["Attack", "Melee", "Strike"], Pounce: ["Attack", "Melee"], "Ferocious Roar": ["Warcry"] })[n] };
// The augments table's rune rows that matter here (values as in the game data, 1.0.0.4).
const aug = (name: string, level: number | null, armour: string, martial: string) => ({ name, type: "Rune", requiredLevel: level, effects: `Armour: ${armour} (bonded: +20 to maximum Life) | Martial Weapon: ${martial} (bonded: 20% increased effect of Fully Broken Armour)` });
const RUNES = runeTableFrom([
  aug("Lesser Iron Rune", null, "14% increased Armour, Evasion and Energy Shield", "14% increased Physical Damage"),
  aug("Iron Rune", 15, "16% increased Armour, Evasion and Energy Shield", "16% increased Physical Damage"),
  aug("Greater Iron Rune", 30, "18% increased Armour, Evasion and Energy Shield", "18% increased Physical Damage"),
  aug("Perfect Iron Rune", 50, "20% increased Armour, Evasion and Energy Shield", "20% increased Physical Damage"),
  aug("Lesser Desert Rune", null, "+10% to Fire Resistance", "Adds 4 to 6 Fire Damage"),
  aug("Greater Desert Rune", 30, "+18% to Fire Resistance", "Adds 13 to 16 Fire Damage"),
  aug("Perfect Desert Rune", 50, "+22% to Fire Resistance", "Adds 20 to 25 Fire Damage"),
  aug("Lesser Glacial Rune", null, "+10% to Cold Resistance", "Adds 3 to 5 Cold Damage"),
  aug("Greater Glacial Rune", 30, "+18% to Cold Resistance", "Adds 10 to 14 Cold Damage"),
  aug("Perfect Glacial Rune", 50, "+22% to Cold Resistance", "Adds 15 to 20 Cold Damage"),
  aug("Storm Rune", 15, "+14% to Lightning Resistance", "Adds 1 to 20 Lightning Damage"),
  aug("Greater Storm Rune", 30, "+18% to Lightning Resistance", "Adds 1 to 40 Lightning Damage"),
  aug("Perfect Storm Rune", 50, "+22% to Lightning Resistance", "Adds 1 to 60 Lightning Damage"),
]);
const share = (r: LoadoutReport, key: keyof LoadoutReport["totals"]) => Object.fromEntries(r.totals[key].parts.map((p) => [p.piece, p.value]));

// What a mid-range roll is on every slot (the game data's middle tier at the character's level; here fixed so the tests don't depend on the data).
const POT = () => ({ life: 80, resistance: 21 });

// The twelve items of a real endgame set. Every number below was added up by hand from the copies.
describe("a real set of twelve items", () => {
  const r = reviewLoadout(reports(GEARSET), { build: BUILD, skills, runes: RUNES, level: 62, potential: POT });
  const L = Object.fromEntries(r.pieces.map((p) => [p.name, p.label])) as Record<string, string>;

  it("names every piece slot first, so the player knows which one is meant", () => {
    expect(L["Gale Stride"]).toBe("your boots (Gale Stride)");
    expect(L["Rondel of Fragility"]).toBe("your amulet (Rondel of Fragility)");
    // Two rings are told apart by what the other doesn't have.
    expect(L["Dusk Band"]).toBe("your ring with mana (Dusk Band)");
    expect(L["Hollow Coil"]).toBe("your ring with chaos damage (Hollow Coil)");
    expect(L["Herbal Ruby Charm of the Medic"]).toBe("your charm for fire (Herbal Ruby Charm of the Medic)");
  });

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
    expect(share(r, "fire")).toEqual({ [L["Briar Grip"]!]: 23, [L["Thorn Bastion"]!]: 19, [L["Gale Stride"]!]: 18, [L["Dusk Band"]!]: 9, [L["Rondel of Fragility"]!]: -10, [L["Hollow Coil"]!]: 9 });
    expect(share(r, "cold")).toEqual({ [L["Gale Stride"]!]: 33, [L["Dusk Band"]!]: 9, [L["Rondel of Fragility"]!]: -10, [L["Hollow Coil"]!]: 9 });
    expect(r.totals.chaos.value).toBe(0);
  });

  it("adds up flat life (boots 137, gloves 27 + 20, helmet 18), attributes, defences, movement speed", () => {
    expect(r.totals.lifeFlat.value).toBe(202);
    expect(share(r, "lifeFlat")).toEqual({ [L["Briar Grip"]!]: 47, [L["Ash Crown"]!]: 18, [L["Gale Stride"]!]: 137 });
    // The unique amulet can't be crafted on and is no candidate: it isn't listed as lacking life.
    expect(r.noLife).toEqual([L["Thorn Bastion"]!, L["Dusk Band"]!, L["Hollow Coil"]!]);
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
    expect(s.problems[0]!.title).toContain("fire 25% (50 short), cold 25% (50 short), lightning 50% (25 short)");
    const partial = reviewLoadout(reports(GEARSET), { sheet: { fire: 70 } });
    expect(partial.resistance.from).toEqual({ fire: "sheet", cold: "items", lightning: "items" });
    expect(partial.resistance.effective.cold).toBe(-19);
  });

  it("names the amulet's trade-off: what it costs and what it gives", () => {
    const pen = r.penalties.find((p) => p.piece === L["Rondel of Fragility"])!;
    expect(pen.takes).toEqual(["-10% to all Elemental Resistances"]);
    expect(pen.without).toEqual({ fire: 18, cold: -9, lightning: 54 });
    expect(pen.gives.join("|")).toContain("10% increased Skill Speed");
    expect(pen.gives.join("|")).toContain("22% increased Damage");
  });

  it("finds sockets: none shown on the gloves, body armour and helmet; the boots full and corrupted; the talisman full (two Lesser Iron Runes read as one line)", () => {
    const by = Object.fromEntries(r.sockets.map((s) => [s.piece, s]));
    for (const n of ["Briar Grip", "Thorn Bastion"]) expect(by[L[n]!], n).toMatchObject({ sockets: 0, canAdd: true });
    // The helmet is one of the pieces the plan replaces: no socket is added to it.
    expect(by[L["Ash Crown"]!]).toMatchObject({ sockets: 0, canAdd: false });
    expect(by[L["Ash Crown"]!]!.advice).toBeUndefined();
    expect(by[L["Gale Stride"]!]).toMatchObject({ sockets: 2, filled: 2, empty: 0, corrupted: true, canAdd: false });
    expect(by[L["Surge of the Tide"]!]).toMatchObject({ sockets: 2, filled: 2, empty: 0 });
  });

  it("calls a socket empty only when it is certain: without the rune table the talisman says nothing about it", () => {
    const blind = reviewLoadout(reports(GEARSET), { build: BUILD });
    const t = blind.sockets.find((s) => s.piece === L["Surge of the Tide"])!;
    expect(t.filled).toBeUndefined();
    expect(t.empty).toBeUndefined();
    expect(loadoutFacts(blind)).toContain("runes can't be counted");
    expect(blind.problems.some((p) => /empty rune sockets/.test(p.title))).toBe(false);
  });

  it("suggests runes per kind of item from the table: resistance runes for armour, never for the weapon, never a Perfect one", () => {
    const gloves = r.sockets.find((s) => s.piece === L["Briar Grip"])!;
    expect(gloves.advice).toMatch(/^Greater Glacial Rune \(\+18% to Cold Resistance, needs level 30\)$/);
    for (const s of r.sockets) expect(s.advice ?? "").not.toMatch(/Perfect/);
    const talisman = reviewLoadout(reports([GEARSET[0]!.replace("Sockets: S S ", "Sockets: S S S ")]), { build: BUILD, runes: RUNES, level: 62 }).sockets[0]!;
    expect(talisman).toMatchObject({ sockets: 3, filled: 2, empty: 1 });
    expect(talisman.advice).toMatch(/^Greater Iron Rune \(18% increased Physical Damage, needs level 30\)$/);
  });

  it("finds low runes that a better one could replace: the Greater rune, never a Perfect one, by the level, even on corrupted items", () => {
    expect(r.runeUpgrades.map((u) => u.piece)).toEqual([L["Surge of the Tide"], L["Gale Stride"]]);
    expect(r.runeUpgrades[0]!.text).toContain("2 x Lesser Iron Rune (14% increased Physical Damage) could be Greater Iron Rune (18% increased Physical Damage, needs level 30) each: +8% increased Physical Damage");
    expect(r.runeUpgrades[1]!.text).toContain("1 x Lesser Glacial Rune (+10% to Cold Resistance) could be Greater Glacial Rune (+18% to Cold Resistance, needs level 30) each: +8 cold resistance");
    expect(r.runeUpgrades[1]!.text).toContain("even on a corrupted item");
    expect(r.runeUpgrades.some((u) => /Desert/.test(u.text))).toBe(false);
    expect(r.runeUpgrades.every((u) => !/Perfect/.test(u.text))).toBe(true);
    const low = reviewLoadout(reports(GEARSET), { build: BUILD, runes: RUNES, level: 20 });
    expect(low.runeUpgrades[0]?.text ?? "").not.toContain("Greater");
    expect(r.problems.map((p) => p.kind)).toContain("runes");
  });

  it("gives each fix its size: new sockets with resistance runes are worth far more than the boots' upgrade", () => {
    const sockets = r.problems.find((p) => p.kind === "sockets")!;
    expect(sockets.reason).toContain("Size: about +36 resistance in total across 2 sockets");
    expect(r.problems.find((p) => p.kind === "runes")!.reason).toContain("your boots (Gale Stride) +8 cold resistance");
    expect(r.problems.find((p) => p.kind === "runes")!.reason).toContain("small next to new sockets");
  });

  it("lists open prefixes and suffixes, and says none has when every rare is full", () => {
    expect(r.open).toEqual([]);
    expect(loadoutFacts(r)).toContain("Open affixes: none");
    expect(r.problems[0]!.fix).toContain("no piece has an open suffix");
    // A piece with an open suffix that the plan doesn't replace: the advice is to add it there.
    const helm = GEARSET[3]!.replace(/\{ Suffix Modifier "of Plunder"[^}]*\}\n9\(6-10\)% increased Rarity of Items found\n/, "");
    const open = reviewLoadout(reports([helm, GEARSET[1]!, GEARSET[2]!, GEARSET[5]!, GEARSET[7]!, GEARSET[7]!.replace("Hollow Coil", "Other Coil")]), { build: BUILD, potential: POT, sheet: { fire: 75, cold: 75, lightning: 75 } });
    expect(open.candidates.slice(0, 3).map((c) => c.piece)).not.toContain("your helmet (Ash Crown)");
    expect(open.open).toEqual([{ piece: "your helmet (Ash Crown)", prefixes: 0, suffixes: 1, life: true, resistance: true }]);
  });

  it("doesn't present item sums as his real resistances, and says what the area is when it is known", () => {
    expect(r.problems[0]!.title).toBe("Resistances look far short of the 75% cap: cold is 41% from gear and endgame takes 60% away (94 short of the cap)");
    expect(r.problems[0]!.reason).toContain("from gear fire 68%, cold 41%, lightning 104%, before the 60%");
    expect(r.problems[0]!.reason).toContain("Ask for the three numbers from the character screen");
    expect(loadoutFacts(r)).toContain("THESE ARE ITEM SUMS, NOT THE PLAYER'S REAL RESISTANCES");
    const known = reviewLoadout(reports(GEARSET), { build: BUILD, area: { endgame: true } });
    expect(known.resistance.penaltyAssumed).toBe(false);
    expect(loadoutFacts(known)).not.toContain("isn't known");
    expect(loadoutFacts(known)).toContain("The player's area is known, so 60% is used");
  });

  it("finds the modifiers that do nothing for a physical melee build, and none that do", () => {
    expect(r.dead.map((d) => `${d.piece}: ${d.line}`)).toEqual([
      `${L["Ash Crown"]}: 9% increased Rarity of Items found`,
      `${L["Dusk Band"]}: 9% increased Rarity of Items found`,
      `${L["Hollow Coil"]}: 28% increased Chaos Damage`,
      `${L["Hollow Coil"]}: 15% increased Light Radius`,
      `${L["Hollow Coil"]}: 7% increased Rarity of Items found`,
    ]);
  });

  it("ranks the problems by rule: resistance, life, what to replace first, sockets, runes, charms and flasks", () => {
    expect(r.problems.map((p) => p.kind)).toEqual(["resistance", "life", "replace", "sockets", "runes", "consumable"]);
    expect(r.problems[2]!.piece).toBe(L["Hollow Coil"]);
    expect(r.problems[1]!.title).toContain(L["Thorn Bastion"]!);
    expect(r.problems.at(-1)!.reason).toMatch(/item level hardly decides/);
  });

  it("puts the ring with the chaos damage first by the score, and keeps the boots out of it", () => {
    expect(r.candidates.map((c) => c.piece)[0]).toBe(L["Hollow Coil"]);
    expect(r.candidates.map((c) => c.piece)).not.toContain(L["Gale Stride"]);
    // Three of its six modifiers do nothing for the build: that, not one dead modifier, is what puts it first.
    expect(r.candidates[0]!.parts.join(" ")).toContain("3 of its 6 modifiers do nothing for the build");
    expect(r.candidates.every((c) => c.piece !== L["Rondel of Fragility"] && c.piece !== L["Surge of the Tide"])).toBe(true);
  });

  it("keeps the boots for the 137 of the 202 flat life they give, not for their movement speed", () => {
    expect(r.keep).toEqual([{ piece: L["Gale Stride"]!, why: "137 of the 202 flat life from gear, corrupted: its modifiers can't be changed (runes can)" }]);
  });

  it("gives a path: runes first with their size, then the pieces to replace, never a single rune as the plan", () => {
    expect(r.path.length).toBeGreaterThanOrEqual(4);
    expect(r.path[0]!.text).toContain("add a socket with an Artificer's Orb, then socket Greater");
    expect(r.path.some((s) => s.phase === "replace" && s.text.includes("Hollow Coil") && s.text.includes("(no life)"))).toBe(true);
    expect(r.path.some((s) => s.text.startsWith("Life: no life modifier on"))).toBe(true);
    expect(r.path.filter((s) => s.phase === "cheap").length).toBeGreaterThanOrEqual(2);
    expect(r.path.reduce((n, s) => n + s.resistance, 0)).toBeGreaterThan(100);
    expect(loadoutFacts(r)).toContain("so one step alone is never the plan");
  });

  it("notes the armour mix without condemning it", () => {
    expect(r.notes.join(" ")).toMatch(/your boots \(Gale Stride\) give.* evasion or energy shield instead\. That is a mix, not an error/);
    expect(r.problems.some((p) => /evasion/i.test(p.title))).toBe(false);
  });

  it("leaves charms and flasks out of the sums", () => {
    expect(r.consumablesSkipped).toHaveLength(4);
    expect(r.totals.lightning.parts.some((p) => /Charm/.test(p.piece))).toBe(false);
  });

  it("tells the model all of it, with the build at the top, slot-first names and the missing slots as a question, never as empty", () => {
    const facts = loadoutFacts(r, { cardLabel: L["Hollow Coil"]! });
    expect(facts.split("\n")[1]).toMatch(/^Build \(the player's own words/);
    expect(facts).toContain(`Fire resistance: 68% (${L["Briar Grip"]} +23%, ${L["Thorn Bastion"]} +19%, ${L["Gale Stride"]} +18%, ${L["Dusk Band"]} +9%, ${L["Rondel of Fragility"]} -10%, ${L["Hollow Coil"]} +9%)`);
    expect(facts).toContain("Not among the items the player sent: belt, life flask.");
    expect(facts).toContain(`${L["Surge of the Tide"]} (weapon): 2 sockets, 2 filled`);
    expect(facts).toContain("never call these slots empty");
    expect(facts).toContain("[[market:review]]");
    expect(facts).toContain(`${L["Rondel of Fragility"]} takes resistance away`);
    expect(facts).toContain("refer to every piece the way the facts do, slot first");
  });
});

// A second real set: sixteen items, two weapon sets, far-short resistances (the player's own: 8, 12, 9) and 320 flat life.
describe("a second real set: two weapon sets, resistances far short", () => {
  const r = reviewLoadout(reports(GEARSET2), { build: GEARSET2_BUILD, runes: RUNES, level: 68, potential: POT, sheet: { fire: 8, cold: 12, lightning: 9 } });
  const L = Object.fromEntries(r.pieces.map((p) => [p.name, p.label])) as Record<string, string>;

  it("counts weapon set one only: the short sword and the buckler the player doesn't care about are in no sum, score or fix", () => {
    expect(r.pieces.filter((p) => !p.active).map((p) => p.name).sort()).toEqual(["Crimson Ward", "Wolf Hunger"]);
    expect(r.inactive.map((x) => x.piece).sort()).toEqual([L["Crimson Ward"], L["Wolf Hunger"]].sort());
    expect(r.inactive[0]!.why).toContain("don't care about");
    // The buckler's +24 dexterity and its stun threshold would have counted: they don't.
    expect(r.totals.dexterity.value).toBe(50);
    expect(r.totals.evasion.parts.some((p) => /Crimson Ward/.test(p.piece))).toBe(false);
    const everywhere = JSON.stringify([r.candidates, r.keep, r.dead, r.minor, r.open, r.sockets, r.weak]);
    expect(everywhere).not.toMatch(/Crimson Ward|Wolf Hunger/);
    expect(r.slots.find((s) => s.slot === "weapon")!.pieces).toEqual([L["Sable Fang"]]);
  });

  it("without the build line naming the sets, the first weapon is the main one and the rest aren't counted (and it says so)", () => {
    const blind = reviewLoadout(reports(GEARSET2), { runes: RUNES, level: 68 });
    expect(blind.pieces.filter((p) => !p.active).map((p) => p.name).sort()).toEqual(["Crimson Ward", "Wolf Hunger"]);
    expect(blind.notes.join(" ")).toContain("doesn't say which set is the main one");
  });

  it("flat added elemental damage on a weapon is minor, never dead; added lightning damage as a percentage on a ring is dead", () => {
    expect(r.minor.map((m) => m.line)).toEqual(["Adds 7 to 8 Cold Damage"]);
    expect(r.dead.map((d) => d.line)).toEqual(["19% increased Lightning Damage"]);
    expect(r.dead.every((d) => !/Adds/.test(d.line))).toBe(true);
    expect(loadoutFacts(r)).toContain("not a reason to replace anything");
  });

  it("never says to add life to a sword: what can roll comes from the item, and the open affixes say what they can be used for", () => {
    // Weapons can't roll maximum life or resistance: no weapon is ever in the life list, the open list or the candidates.
    expect(r.noLife.every((n) => !/sword|buckler/.test(n))).toBe(true);
    expect(r.open.filter((o) => /sword|buckler/.test(o.piece))).toEqual([]);
    // With the game data saying a base can't roll life, an open prefix doesn't make "add life" advice.
    const noLifeBoots = reviewLoadout(reports(GEARSET2), { build: GEARSET2_BUILD, sheet: { fire: 8, cold: 12, lightning: 9 }, canRoll: (rep, what) => !(what === "life" && /Boots/.test(rep.item.itemClass)) });
    expect(noLifeBoots.noLife.some((n) => /boots/.test(n))).toBe(false);
  });

  it("adds no craft, socket or small rune upgrade to a piece the plan replaces, unless the gain is large, and then calls it a stopgap", () => {
    // The boots' Storm rune (+8 lightning) is dropped: the same plan replaces the boots.
    expect(r.runeUpgrades.map((u) => u.piece)).not.toContain(L["Tide Stride"]);
    expect(loadoutFacts(r)).not.toContain("Lesser Storm Rune");
    // Dropping the replacement from the plan (a score of 3 candidates only) brings the upgrade back; with a big enough gain it stays as a stopgap.
    const big = reviewLoadout(reports(GEARSET2), { build: GEARSET2_BUILD, runes: runeTableFrom([{ name: "Lesser Storm Rune", type: "Rune", requiredLevel: null, effects: "Armour: +10% to Lightning Resistance | Martial Weapon: Adds 1 to 2 Lightning Damage" }, { name: "Greater Storm Rune", type: "Rune", requiredLevel: 30, effects: "Armour: +30% to Lightning Resistance | Martial Weapon: Adds 1 to 4 Lightning Damage" }]), level: 68, potential: POT, sheet: { fire: 8, cold: 12, lightning: 9 } });
    const boots = big.runeUpgrades.find((u) => /Tide Stride/.test(u.piece));
    expect(boots?.points).toBe(20);
    expect(boots?.text).toContain("A stopgap: you are replacing this piece.");
  });

  it("only crafts on what can be crafted: corrupted and unique pieces have no open affixes", () => {
    for (const o of r.open) expect(o.piece).not.toMatch(/Bone Locket|Deathblow|Vile Knight|Sable Fang/);
    // The boots have an open suffix but are the second piece to replace: nothing is crafted on them.
    expect(r.open).toEqual([]);
  });

  it("chooses what to replace by the score: the ring with no life and only its implicit, the boots, the belt; never a weapon, a unique or a kept piece", () => {
    expect(r.candidates.map((c) => c.piece).slice(0, 3)).toEqual([L["Gleam Loop"], L["Tide Stride"], L["Eddy Cinch"]]);
    expect(r.candidates.map((c) => c.piece)).not.toContain(L["Dread Loop"]);
    expect(r.candidates.map((c) => c.piece)).not.toContain(L["Bone Locket"]);
    expect(r.candidates.every((c) => !["weapon", "offhand"].includes(c.slot))).toBe(true);
    expect(r.candidates.map((c) => c.piece)).not.toContain(L["Deathblow"]);
    expect(r.candidates.map((c) => c.piece)).not.toContain(L["The Vile Knight"]);
    expect(r.problems.find((p) => p.kind === "replace")!.piece).toBe(L["Gleam Loop"]);
  });

  it("keeps a piece only for what it gives of the life or resistance that is missing, never for movement speed", () => {
    expect(r.keep.map((k) => k.piece).sort()).toEqual([L["Bone Locket"], L["Dread Loop"]].sort());
    expect(JSON.stringify(r.keep)).not.toMatch(/movement/i);
    expect(r.keep.find((k) => k.piece === L["Dread Loop"])!.why).toBe("95 of the 320 flat life from gear");
  });

  it("shows a path with several named steps and what together they bring against the 65 gap, runes included", () => {
    expect(r.resistance.gap).toEqual({ fire: 67, cold: 63, lightning: 66 });
    expect(r.path.length).toBeGreaterThanOrEqual(4);
    expect(r.path[0]!.text).toContain('swap the "18% increased Armour, Evasion and Energy Shield" rune for Greater');
    expect(r.path[0]!.text).toContain("you lose that defence bonus");
    const facts = loadoutFacts(r);
    expect(facts).toContain("Path to the cap (the gap is fire 67, cold 63, lightning 66");
    expect(facts).toMatch(/Together these bring about \+\d+ of the 196 missing resistance points/);
  });

  it("with the sheet's 8, 12 and 9 the first line is the player's numbers; the gap is not a rune's +8", () => {
    expect(r.problems[0]!.title).toBe("Elemental resistances are below the 75% cap: fire 8% (67 short), lightning 9% (66 short), cold 12% (63 short)");
    expect(r.problems[0]!.reason).toContain("Together these bring about");
  });

  it("ends with the first replacement's Market card need: life and resistance on a ring, not the boots' rune", () => {
    expect(r.problems.find((p) => p.kind === "replace")!.reason).toContain("no life");
  });
});

describe("other sets", () => {
  it("headlines the element that is lowest after the penalty, not the best one", () => {
    const r = reviewLoadout(reports(CASTER_SET), { build: CASTER_BUILD });
    // From gear: fire 86, cold 119, lightning 82: lightning is the lowest and cold the best.
    expect(r.problems[0]!.title).toBe("Resistances look far short of the 75% cap: lightning is 82% from gear and endgame takes 60% away (about 22%, 53 short of the cap)");
    const near = reviewLoadout(reports(CASTER_SET), { build: CASTER_BUILD, area: { act: 4 } });
    expect(near.problems[0]!.title).toBe("Resistances look short of the 75% cap: lightning is 82% from gear and this area takes 30% away (about 52%, 23 short of the cap)");
  });

  it("counts two pieces for one slot and an absent second ring", () => {
    const helm = GEARSET[3]!;
    const r = reviewLoadout(reports([helm, helm.replace("Ash Crown", "Other Crown"), GEARSET[5]!]));
    expect(r.tooMany).toEqual([{ slot: "helmet", pieces: ["your helmet (Ash Crown)", "your helmet (Other Crown)"] }]);
    expect(r.missing.map((m) => m.label)).toContain("second ring");
    expect(r.notes.join(" ")).toMatch(/2 pieces were sent for the helmet slot/);
  });

  it("folds low tiers into the score of the piece instead of a list of weak pieces", () => {
    const weakHelm = GEARSET[3]!.replace(/\(Tier: \d+\)/g, "(Tier: 9)");
    const r = reviewLoadout(reports([weakHelm, GEARSET[0]!, GEARSET[7]!, GEARSET[8]!]), { level: 60 });
    expect(r.weak).toEqual([{ piece: "your helmet (Ash Crown)", reasons: ["6 of 6 modifiers are three or more tiers below the best its item level allows"] }]);
    expect(r.problems.map((p) => p.kind)).not.toContain("tier" as never);
    expect(r.candidates.find((c) => c.piece === "your helmet (Ash Crown)")!.parts.join(" ")).toContain("6 of 6 modifiers three or more tiers below");
  });

  it("never offers a socket on a corrupted or a unique piece, and is silent about jewellery", () => {
    const r = reviewLoadout(reports([GEARSET[4]!, GEARSET[0]!, GEARSET[5]!]));
    expect(r.sockets.map((s) => s.piece).sort()).toEqual(["your boots (Gale Stride)", "your talisman (Surge of the Tide)"]);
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
