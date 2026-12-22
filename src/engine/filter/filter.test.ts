import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAGIC_RING, RARE_HELM, RARE_SWORD_SIMPLE, UNIQUE_BOOTS } from "../item/fixtures";
import { parseItem } from "../item/parse";
import { FilterSource, configFilterKeys, readHeader, strictnessFromName, strictnessOf } from "./active";
import { adviceFacts, strictnessFor } from "./advice";
import { describeFit, renamedFor, reviewFit } from "./fit";
import { describeEvaluation } from "./describe";
import { evaluateItem } from "./evaluate";
import { DIVINE_ORB, FIXTURE_FILTER, FIXTURE_FOLDERS, MAGIC_BELT, NORMAL_IRON_RING, writeFixtureFolder } from "./fixtures";
import { parseFilter } from "./parse";
import type { ActiveFilter, FilterItem } from "./types";

const fi = (text: string, base?: FilterItem["base"]): FilterItem => ({ item: parseItem(text), ...(base ? { base } : {}) });
const run = (filter: string, text: string, ctx = {}, base?: FilterItem["base"]) => evaluateItem(parseFilter(filter), fi(text, base), ctx);

const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), "poe2c-filter-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("config and header", () => {
  it("takes only the two filter keys, in any section", () => {
    expect(configFilterKeys("[A]\nfoo=1\nitem_filter=abc\nitem_filter_loaded_successfully=abc\nitem_filter_sound_volume2=100\n")).toEqual({ selected: "abc", loaded: "abc" });
    expect(configFilterKeys("item_filter=\n")).toEqual({ selected: "" });
    expect(configFilterKeys("nothing=here")).toEqual({});
  });

  it("reads an online filter's header and the strictness line", () => {
    const h = readHeader(FIXTURE_FILTER);
    expect(h).toMatchObject({ name: "Fixture-2semistr-PoE2", version: "1.0.0", filterVersion: "9.9.1.test", updated: "2026-12-01T10:00:00Z", filterType: "Normal", style: "DEFAULT", author: "Test Author" });
    expect(h.strictness).toEqual({ raw: "2-SEMI-STRICT", level: 2, label: "Semi-Strict" });
  });

  it("reads strictness levels and leaves an unknown form as written", () => {
    expect(strictnessOf("6-UBER-PLUS-STRICT")).toMatchObject({ level: 6, label: "Uber-Plus Strict" });
    expect(strictnessOf("CUSTOM")).toEqual({ raw: "CUSTOM" });
  });

  it("stops reading the header at the first line of code", () => {
    expect(readHeader("#name:A\nShow\n#name:B\n").name).toBe("A");
  });
});

describe("the active filter", () => {
  const source = (dir: string | undefined) => new FilterSource(() => dir);

  it("finds an online filter by its id", async () => {
    const dir = temp();
    writeFixtureFolder(dir, FIXTURE_FOLDERS.online!);
    const a = await source(dir).active();
    expect(a).toMatchObject({ status: "ok", source: "online", name: "Fixture-2semistr-PoE2", loadedOk: true, filterVersion: "9.9.1.test" });
    expect(a.strictness?.label).toBe("Semi-Strict");
  });

  it("finds a local .filter file and names it after the file", async () => {
    const dir = temp();
    writeFixtureFolder(dir, FIXTURE_FOLDERS.local!);
    const a = await source(dir).active();
    expect(a).toMatchObject({ status: "ok", source: "local", name: "My Filter", file: "My Filter.filter" });
    expect(a.strictness?.level).toBe(2);
  });

  it("says why there is none", async () => {
    expect((await source(undefined).active()).status).toBe("no-folder");
    expect((await source(temp()).active()).status).toBe("no-config");
    const none = temp();
    writeFixtureFolder(none, FIXTURE_FOLDERS.none!);
    expect((await source(none).active()).status).toBe("none-selected");
    const missing = temp();
    writeFixtureFolder(missing, { config: "item_filter=Gone\nitem_filter_loaded_successfully=Gone\n", files: {} });
    expect((await source(missing).active()).status).toBe("file-missing");
  });

  it("flags a loaded value that doesn't match what is selected", async () => {
    const dir = temp();
    writeFixtureFolder(dir, { config: "item_filter=ER174xSj\nitem_filter_loaded_successfully=Other\n", files: { "OnlineFilters/ER174xSj": FIXTURE_FILTER } });
    const a = await source(dir).active();
    expect(a.status).toBe("ok");
    expect(a.loadedOk).toBe(false);
    expect(a.notes.join(" ")).toMatch(/last loaded "Other"/);
    writeFixtureFolder(dir, { config: "item_filter=ER174xSj\nitem_filter_loaded_successfully=\n", files: {} });
    expect((await source(dir).active()).loadedOk).toBe(false);
  });

  it("never reads outside the folder", async () => {
    const dir = temp();
    writeFixtureFolder(dir, { config: "item_filter=..\\..\\secret\n", files: {} });
    const a = await source(dir).active();
    expect(a.status).toBe("file-missing");
    expect(a.notes.join(" ")).toMatch(/plain file name/);
  });

  it("evaluates, and notices a changed file", async () => {
    const dir = temp();
    writeFixtureFolder(dir, FIXTURE_FOLDERS.online!);
    const s = source(dir);
    const first = await s.evaluate(fi(DIVINE_ORB));
    expect(first.evaluation?.outcome).toBe("show");
    writeFixtureFolder(dir, { files: { "OnlineFilters/ER174xSj": "Hide\n\tClass == \"Stackable Currency\"\n" } });
    const second = await s.evaluate(fi(DIVINE_ORB));
    expect(second.evaluation?.outcome).toBe("hide");
  });

  it("resolves an Import beside the filter, and treats a missing one as unknown", async () => {
    const dir = temp();
    writeFixtureFolder(dir, { config: "item_filter=a.filter\nitem_filter_loaded_successfully=a.filter\n", files: { "a.filter": 'Import "b.filter"\nShow\n', "b.filter": 'Hide\n\tClass == "Rings"\n' } });
    expect((await source(dir).evaluate(fi(NORMAL_IRON_RING))).evaluation?.outcome).toBe("hide");
    writeFixtureFolder(dir, { files: { "a.filter": 'Import "gone.filter"\nShow\n' } });
    const lost = (await source(dir).evaluate(fi(NORMAL_IRON_RING))).evaluation!;
    expect(lost.certain).toBe(false);
    expect(lost.candidates.some((c) => /gone\.filter/.test(c.unknown.join(" ")))).toBe(true);
  });
});

describe("parsing", () => {
  it("reads blocks, conditions, operators, quoted lists, actions and Continue", () => {
    const f = parseFilter(FIXTURE_FILTER);
    expect(f.blocks).toHaveLength(8);
    const deco = f.blocks[2]!;
    expect(deco).toMatchObject({ kind: "Show", continues: true, section: "Rare Decorators", tag: "$type->decorators $tier->widerares" });
    expect(deco.conditions.map((c) => [c.name, c.op, c.values])).toEqual([["Rarity", "=", ["Rare"]], ["Width", ">=", ["2"]]]);
    expect(deco.actions).toEqual(["SetBorderColor 220 220 0"]);
    const hide = f.blocks[5]!;
    expect(hide.kind).toBe("Hide");
    expect(hide.conditions[1]).toMatchObject({ name: "Class", op: "==", values: ["Rings", "Amulets", "Belts"] });
  });

  it("ignores commented-out code and keeps '#' inside quotes", () => {
    const f = parseFilter('#Show\n#\tClass "X"\nHide # tag\n\tBaseType "A # B" # trailing\n');
    expect(f.blocks).toHaveLength(1);
    expect(f.blocks[0]!.conditions[0]!.values).toEqual(["A # B"]);
    expect(f.blocks[0]!.tag).toBe("tag");
  });

  it("takes != and ! as not equal, and an operator glued to its number", () => {
    const f = parseFilter("Show\n\tClass != \"Rings\"\n\tItemLevel >=5\n\tQuality ! 3\n");
    expect(f.blocks[0]!.conditions.map((c) => c.op)).toEqual(["!=", ">=", "!="]);
  });
});

describe("evaluating", () => {

  it("shows a Divine Orb by the currency block and names it", () => {
    const e = run(FIXTURE_FILTER, DIVINE_ORB);
    expect(e).toMatchObject({ outcome: "show", certain: true, decidedBy: { kind: "Show", section: "Currency", tag: "$type->currency $tier->divine" } });
    expect(e.decidedBy!.line).toBeGreaterThan(10);
  });

  it("hides a normal ring at area level 65 and above, and not below", () => {
    const hidden = run(FIXTURE_FILTER, NORMAL_IRON_RING, { areaLevel: 70 });
    expect(hidden).toMatchObject({ outcome: "hide", certain: true, decidedBy: { kind: "Hide", section: "Hiding Rules" } });
    const shown = run(FIXTURE_FILTER, NORMAL_IRON_RING, { areaLevel: 60 });
    expect(shown).toMatchObject({ outcome: "show", certain: true, decidedBy: { tag: "$type->rest $tier->default" } });
  });

  it("can't tell without the area level, and says which condition", () => {
    const e = run(FIXTURE_FILTER, NORMAL_IRON_RING);
    expect(e.outcome).toBe("unknown");
    expect(e.certain).toBe(false);
    const hide = e.candidates.find((c) => c.outcome === "hide")!;
    expect(hide.unknown.join(" ")).toMatch(/AreaLevel >= 65: the area level isn't in the copied item/);
  });

  it("is still sure of the outcome when the open blocks agree", () => {
    const filter = "Hide\n\tAreaLevel >= 10\n\tClass == \"Rings\"\nHide\n\tClass == \"Rings\"\n";
    const e = run(filter, NORMAL_IRON_RING);
    expect(e.outcome).toBe("hide");
    expect(e.certain).toBe(false);
    expect(e.candidates.map((c) => c.block.line)).toEqual([1, 4]);
  });

  it("applies Continue: the style block matches, the later block decides", () => {
    const rare = `Item Class: Rings\nRarity: Rare\nGlyph Eye\nIron Ring\n--------\nItem Level: 70\n--------\n+10 to Strength`;
    const filter = 'Show\n\tRarity Rare\n\tQuality >= 0\n\tSetBorderColor 1 2 3\n\tContinue\nHide\n\tRarity Rare\n';
    const e = run(filter, rare);
    expect(e).toMatchObject({ outcome: "hide", certain: true, decidedBy: { kind: "Hide", line: 6 } });
    expect(e.alsoMatched.map((b) => b.line)).toEqual([1]);
    // With nothing after it, a Continue block's own result stands.
    expect(run("Hide\n\tRarity Rare\n\tContinue\n", rare)).toMatchObject({ outcome: "hide", certain: true });
  });

  it("a Continue block that can't be settled only styles the item when a later block decides", () => {
    const e = run(FIXTURE_FILTER, `Item Class: Rings\nRarity: Rare\nGlyph Eye\nIron Ring\n--------\nItem Level: 70\n--------\n+10 to Strength`, { areaLevel: 80 });
    expect(e.certain).toBe(true);
    expect(e.stylingOnly.map((c) => c.block.tag)).toEqual(["$type->decorators $tier->widerares"]);
    expect(e.stylingOnly[0]!.unknown.join(" ")).toMatch(/Width/);
  });

  it("falls back to showing the item when no block matches", () => {
    expect(run("Hide\n\tClass == \"Rings\"\n", RARE_HELM)).toMatchObject({ outcome: "show", defaulted: true, certain: true });
  });

  it("BaseType with == is exact; without it, a part of the name", () => {
    const helm = (op: string, name: string) => run(`Hide\n\tBaseType ${op} "${name}"\n`, RARE_HELM).outcome;
    expect(helm("==", "Gallant Helm")).toBe("hide");
    expect(helm("==", "Gallant")).toBe("show");
    expect(helm("=", "Gallant")).toBe("hide");
    expect(helm("", "gallant")).toBe("hide");
    expect(helm("!=", "Gallant Helm")).toBe("show");
  });

  it("an exact BaseType on a magic item is open unless the base is known", () => {
    expect(run('Hide\n\tBaseType == "Leather Belt"\n', MAGIC_BELT).outcome).toBe("unknown");
    // A listed base that isn't in the name at all can't be the item's base.
    expect(run('Hide\n\tBaseType == "Plate Belt" "Iron Ring"\n', MAGIC_BELT).outcome).toBe("show");
    expect(run('Hide\n\tBaseType != "Plate Belt"\n', MAGIC_BELT).outcome).toBe("hide");
    expect(run('Hide\n\tBaseType == "Leather Belt"\n', MAGIC_BELT, {}, { name: "Leather Belt" }).outcome).toBe("hide");
    expect(run('Hide\n\tBaseType == "Leather Belt"\n', MAGIC_BELT, {}, { name: "Plate Belt" }).outcome).toBe("show");
    // A part of the name needs no base.
    expect(run('Hide\n\tBaseType "Leather Belt"\n', MAGIC_BELT).outcome).toBe("hide");
  });

  it("Rarity compares in order and lists mean any", () => {
    const rarity = (cond: string, text = MAGIC_RING) => run(`Hide\n\tRarity ${cond}\n`, text).outcome;
    expect(rarity("<= Magic")).toBe("hide");
    expect(rarity("< Magic")).toBe("show");
    expect(rarity("Normal Magic")).toBe("hide");
    expect(rarity("Rare Unique")).toBe("show");
    expect(rarity("> Rare", UNIQUE_BOOTS)).toBe("hide");
    expect(rarity("Normal", DIVINE_ORB)).toBe("hide");
  });

  it("Class matches a part of the name, or all of it with ==", () => {
    expect(run('Hide\n\tClass "Sword"\n', RARE_SWORD_SIMPLE).outcome).toBe("hide");
    expect(run('Hide\n\tClass == "Sword"\n', RARE_SWORD_SIMPLE).outcome).toBe("show");
    expect(run('Hide\n\tClass == "Two Hand Swords"\n', RARE_SWORD_SIMPLE).outcome).toBe("hide");
  });

  it("numbers: ItemLevel, Quality, StackSize and every operator", () => {
    const hits = (cond: string, text: string) => run(`Hide\n\t${cond}\n`, text).outcome === "hide";
    expect(hits("ItemLevel >= 34", RARE_SWORD_SIMPLE)).toBe(true);
    expect(hits("ItemLevel > 34", RARE_SWORD_SIMPLE)).toBe(false);
    expect(hits("ItemLevel = 34", RARE_SWORD_SIMPLE)).toBe(true);
    expect(hits("ItemLevel 33 34 35", RARE_SWORD_SIMPLE)).toBe(true);
    expect(hits("ItemLevel != 34", RARE_SWORD_SIMPLE)).toBe(false);
    expect(hits("ItemLevel <= 33", RARE_SWORD_SIMPLE)).toBe(false);
    expect(hits("ItemLevel < 35", RARE_SWORD_SIMPLE)).toBe(true);
    expect(hits("Quality >= 20", RARE_SWORD_SIMPLE)).toBe(true);
    expect(hits("Quality > 0", RARE_HELM)).toBe(false);
    expect(hits("StackSize >= 1", DIVINE_ORB)).toBe(true);
    expect(hits("StackSize >= 5", DIVINE_ORB)).toBe(false);
    // Not stackable: no stack to test.
    expect(hits("StackSize >= 1", RARE_HELM)).toBe(false);
  });

  it("an item whose copy has no item level leaves ItemLevel open", () => {
    const e = run("Hide\n\tItemLevel >= 1\n", "Item Class: Stackable Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 1/20");
    expect(e.outcome).toBe("unknown");
  });

  it("Sockets counts the sockets in the copy", () => {
    const socketed = `${RARE_HELM}\n--------\nSockets: S S`.replace("Item Level: 62\n--------\n", "Item Level: 62\n--------\nSockets: S S\n--------\n").replace("\n--------\nSockets: S S", "");
    expect(run("Hide\n\tSockets >= 2\n", socketed).outcome).toBe("hide");
    expect(run("Hide\n\tSockets > 2\n", socketed).outcome).toBe("show");
    expect(run("Hide\n\tSockets >= 1\n", RARE_HELM).outcome).toBe("show");
    expect(run('Hide\n\tSockets >= "3R"\n', socketed).outcome).toBe("unknown");
  });

  it("flags: Corrupted, Mirrored, Identified", () => {
    expect(run("Hide\n\tCorrupted True\n", RARE_SWORD_SIMPLE).outcome).toBe("hide");
    expect(run("Hide\n\tCorrupted False\n", RARE_SWORD_SIMPLE).outcome).toBe("show");
    expect(run("Hide\n\tCorrupted False\n", RARE_HELM).outcome).toBe("hide");
    expect(run("Hide\n\tMirrored True\n", RARE_HELM).outcome).toBe("show");
    expect(run("Hide\n\tIdentified False\n", RARE_HELM).outcome).toBe("show");
  });

  it("AreaLevel is open without it and exact with it", () => {
    expect(run("Hide\n\tAreaLevel >= 65\n", RARE_HELM).outcome).toBe("unknown");
    expect(run("Hide\n\tAreaLevel >= 65\n", RARE_HELM, { areaLevel: 65 }).outcome).toBe("hide");
    expect(run("Hide\n\tAreaLevel < 65\n", RARE_HELM, { areaLevel: 65 }).outcome).toBe("show");
  });

  it("a failing condition ends a block even when another is open", () => {
    expect(run('Hide\n\tAreaLevel >= 65\n\tClass == "Rings"\n', RARE_HELM).outcome).toBe("show");
  });

  it("conditions the copy can't settle stay open, with a reason; ones the item can't have are false", () => {
    const open = (cond: string, text = RARE_HELM) => run(`Hide\n\t${cond}\n`, text);
    expect(open("Width >= 2").candidates[0]!.unknown.join(" ")).toMatch(/size in the inventory/);
    expect(open("BaseArmour >= 100").outcome).toBe("unknown");
    expect(run("Hide\n\tBaseArmour >= 100\n", RARE_HELM, {}, { name: "Gallant Helm", props: { armour: 120 } }).outcome).toBe("hide");
    expect(open("SomethingNew 3").candidates[0]!.unknown.join(" ")).toMatch(/isn't a condition the app can read/);
    expect(open("UnidentifiedItemTier >= 2").outcome).toBe("show");
    expect(open("HasExplicitMod \"Wicked\"").outcome).toBe("unknown");
    expect(open("TwiceCorrupted True").outcome).toBe("show");
    expect(open("TwiceCorrupted True", RARE_SWORD_SIMPLE).outcome).toBe("unknown");
    expect(open("IsVaalUnique True").outcome).toBe("show");
    expect(open("WaystoneTier >= 1").outcome).toBe("show");
  });

  it("HasExplicitMod reads the affix names of a detailed copy", () => {
    const adv = `Item Class: Two Hand Swords\nRarity: Rare\nMorbid Saw\nRippled Longsword\n--------\nItem Level: 34\n--------\n{ Prefix Modifier "Wicked" (Tier: 6) — Damage, Physical, Attack }\n67(65-84)% increased Physical Damage\n{ Suffix Modifier "of Skill" (Tier: 8) — Attack, Speed }\n5(5-7)% increased Attack Speed`;
    expect(run('Hide\n\tHasExplicitMod "Wicked"\n', adv).outcome).toBe("hide");
    expect(run('Hide\n\tHasExplicitMod >= 2 "Wicked" "of Skill"\n', adv).outcome).toBe("hide");
    expect(run('Hide\n\tHasExplicitMod >= 3 "Wicked" "of Skill"\n', adv).outcome).toBe("show");
  });

  it("a Minimal block gives a small result", () => {
    expect(run('Minimal\n\tClass == "Rings"\n', NORMAL_IRON_RING).outcome).toBe("minimal");
  });

  it("is quick on a big filter", () => {
    const big = Array.from({ length: 3000 }, (_, i) => `Show\n\tBaseType == "Thing ${i}"\n\tWidth >= 2\n\tContinue\n`).join("") + "Hide\n\tClass == \"Rings\"\n";
    const t = Date.now();
    const e = run(big, NORMAL_IRON_RING);
    expect(e.outcome).toBe("hide");
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("what the model is told", () => {
  it("names the deciding block, the filter and the area level", () => {
    const e = run(FIXTURE_FILTER, NORMAL_IRON_RING, { areaLevel: 70 });
    const text = describeEvaluation({ status: "ok", name: "Fixture", file: "x", source: "online", notes: [], strictness: { raw: "2-SEMI-STRICT", level: 2, label: "Semi-Strict" } }, fi(NORMAL_IRON_RING), e, 70);
    expect(text).toMatch(/HIDES it/);
    expect(text).toMatch(/Hide block at line \d+ \[Hiding Rules \/ \$type->hiding \$tier->lowjewellery\]/);
    expect(text).toMatch(/Area level: 70/);
  });

  it("says it can't tell and doesn't pick", () => {
    const e = run(FIXTURE_FILTER, NORMAL_IRON_RING);
    const text = describeEvaluation({ status: "ok", name: "Fixture", file: "x", source: "online", notes: [] }, fi(NORMAL_IRON_RING), e, undefined);
    expect(text).toMatch(/CAN'T TELL/);
    expect(text).toMatch(/Area level: not known/);
    expect(text).toMatch(/AreaLevel >= 65/);
  });
});

describe("setup advice", () => {
  it("recommends Semi-Strict and never Very Strict while levelling", () => {
    for (const level of [10, 30, 60]) expect(strictnessFor(level).avoid).toMatch(/Very Strict/);
    expect(strictnessFor(30).recommendText).toMatch(/Semi-Strict/);
    expect(adviceFacts("setup", 30)).toMatch(/level 30 character \(levelling\): recommend/);
  });

  it("says Path of Building codes don't work in game", () => {
    expect(adviceFacts("build_guides")).toMatch(/does NOT take Path of Building codes or pobb\.in links/);
    expect(adviceFacts("build_guides")).toMatch(/BuildPlanner/);
  });
});

const neversink = (level: number, source: "online" | "local" = "online", extra: Partial<ActiveFilter> = {}): ActiveFilter => {
  const tags = ["0soft", "1regular", "2semistr", "3strict", "4verystr", "5uberstr", "6uberplu"];
  return { status: "ok", name: `NeverSink-${tags[level]}-PoE2`, source, author: "NeverSink", strictness: strictnessFromName(`NeverSink-${tags[level]}-PoE2`)!, notes: [], ...extra };
};

describe("filter strictness from the name", () => {
  it("reads NeverSink's tag when the header has no TYPE line", () => {
    expect(strictnessFromName("NeverSink-2semistr-PoE2")).toMatchObject({ level: 2, label: "Semi-Strict" });
    expect(strictnessFromName("NeverSink-3strict-PoE2")).toMatchObject({ level: 3, label: "Strict" });
    expect(strictnessFromName("NeverSink-4verystr-PoE2")).toMatchObject({ level: 4, label: "Very Strict" });
    expect(strictnessFromName("NeverSink-6uberplu-PoE2")).toMatchObject({ level: 6, label: "Uber-Plus Strict" });
    expect(strictnessFromName("My Filter")).toBeUndefined();
    expect(strictnessFromName("Fixture-3semistr")).toBeUndefined();
  });

  it("gives the active filter that strictness", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "poe2c-fit-"));
    dirs.push(dir);
    writeFixtureFolder(dir, FIXTURE_FOLDERS.neversinkSemi!);
    const a = await new FilterSource(() => dir).active();
    expect(a).toMatchObject({ name: "NeverSink-2semistr-PoE2", strictness: { level: 2, label: "Semi-Strict" } });
  });
});

describe("is the filter right for the level", () => {
  it("fits while levelling on Regular, Semi-Strict or Strict, and wants looser at Very Strict and above", () => {
    for (const have of [1, 2, 3]) expect(reviewFit(neversink(have), 30).verdict).toBe("fits");
    const r = reviewFit(neversink(4), 20);
    expect(r.verdict).toBe("consider-looser");
    expect(r.target).toMatchObject({ level: 2, label: "Semi-Strict", filterName: "NeverSink-2semistr-PoE2" });
    expect(reviewFit(neversink(6), 64).verdict).toBe("consider-looser");
  });

  it("fits in endgame on Strict to Uber Strict, and wants stricter below that", () => {
    const edges = { 64: "fits", 65: "consider-stricter" } as const;
    expect(reviewFit(neversink(3), 64).verdict).toBe(edges[64]);
    expect(reviewFit(neversink(2), 65).verdict).toBe(edges[65]);
    for (const have of [3, 4, 5]) expect(reviewFit(neversink(have), 92).verdict).toBe("fits");
    expect(reviewFit(neversink(6), 92).verdict).toBe("consider-looser");
  });

  it("suggests Strict to a level 92 character on Semi-Strict, naming the filter and the link", () => {
    const fit = reviewFit(neversink(2), 92);
    expect(fit).toMatchObject({ verdict: "consider-stricter", target: { level: 3, label: "Strict", filterName: "NeverSink-3strict-PoE2" } });
    const text = describeFit(fit);
    expect(text).toMatch(/VERDICT: consider stricter/);
    expect(text).toMatch(/Switch to: Strict \(3\), named "NeverSink-3strict-PoE2"/);
    expect(text).toContain("https://www.pathofexile.com/account/view-profile/NeverSink-3349/item-filters");
    expect(text).toMatch(/Options > Game/);
    expect(text).toMatch(/Community opinion/);
    expect(text).toMatch(/can't install, switch or change a filter/);
  });

  it("says it can't tell without a level, and gives both stages", () => {
    const fit = reviewFit(neversink(2), undefined);
    expect(fit.verdict).toBe("unknown-level");
    expect(describeFit(fit)).toMatch(/not known to the app[\s\S]*levelling[\s\S]*endgame/);
  });

  it("only knows NeverSink's scale: another author's filter gets general advice", () => {
    const other: ActiveFilter = { status: "ok", name: "Some-Filter", source: "local", author: "Someone", strictness: { raw: "2", level: 2, label: "Semi-Strict" }, notes: [] };
    const fit = reviewFit(other, 92);
    expect(fit.verdict).toBe("other-author");
    expect(fit.target).toBeUndefined();
    expect(describeFit(fit)).toMatch(/only knows NeverSink's strictness scale/);
  });

  it("can't tell when the strictness can't be read, or there is no filter", () => {
    expect(reviewFit({ ...neversink(2), strictness: undefined }, 50).verdict).toBe("unknown-strictness");
    expect(reviewFit({ status: "no-config", notes: ["none"] }, 50).verdict).toBe("no-filter");
  });

  it("says whether the filter is followed online or a local file, and gives both sets of steps", () => {
    expect(describeFit(reviewFit(neversink(1, "local"), 92))).toMatch(/a local \.filter file[\s\S]*the app never does this for you/i);
    expect(describeFit(reviewFit(neversink(1, "online"), 92))).toMatch(/online \(followed on pathofexile\.com\)/);
  });

  it("builds the other strictness's filter name only from a name that follows the pattern", () => {
    expect(renamedFor("NeverSink-2semistr-PoE2", 4)).toBe("NeverSink-4verystr-PoE2");
    expect(renamedFor("My Filter", 4)).toBeUndefined();
  });
});
