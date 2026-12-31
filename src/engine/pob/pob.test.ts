import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { characterText } from "../../answer/context";
import { parseLogLine } from "../profile/log";
import { createProfile } from "../profile";
import { readBuild, readItem, type PobBuild } from "./build";
import { buildCard, withBuild } from "./card";
import { decodeCode, looksLikeLink } from "./code";
import { originOf, type BuildData, type Passive } from "./describe";
import { itemLines } from "./lines";
import { lookUpBuild, sumStats } from "./lookup";
import { buildIndex, buildMatches, searchBuild } from "./search";
import { chooseBuild, fits, staleReason, type Choice, type FoundBuild } from "./select";
import { composeXml, parseXml, stripComments } from "./xml";

// huntress-ritualist and warrior-warbringer are real Path of Building for PoE2 builds (see THIRD_PARTY_NOTICES.md); titan-slam is
// written by hand in the shape PoB saves, with the numbers and sections a real save has.
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}.xml`, import.meta.url), "utf8");
const huntress = fixture("huntress-ritualist");
const warrior = fixture("warrior-warbringer");
const titan = fixture("titan-slam");
/** PoB set to calculate a bare default attack, with the real skills elsewhere and a weapon-swap unique. */
const duelistXml = fixture("duelist-default-main");

/** How PoB makes a share code (ImportTab.lua): zlib, then base64 with - and _. */
const code = (xml: string): string => deflateSync(xml).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");

const passives: Record<number, Passive> = {
  30115: { name: "Hulking Form", kind: "notable", area: "Titan" },
  5642: { name: "Behemoth", kind: "notable", area: "" },
  32349: { name: "Giant's Blood", kind: "keystone", area: "" },
  6839: { name: "Stun Buildup", kind: "small", area: "" },
  7204: { name: "Stun Buildup", kind: "small", area: "" },
  1887: { name: "Armour", kind: "small", area: "" },
};
const texts: Record<string, string> = { "Hulking Form|Titan": "50% increased effect of Small Passive Skills", "Behemoth|": "3% increased maximum Life", "Stun Buildup|": "15% increased Stun Buildup" };
const data: BuildData = {
  passive: (id) => passives[id],
  passiveText: (name, area) => texts[`${name}|${area}`],
  gemSource: (name) => (name === "Mace Strike" || name === "Raise Shield" || name === "Sword Slash" ? "weapon" : "gem"),
  gemText: (name) => (name === "Eviscerate" ? "Consumes your Frenzy Charges to teleport to enemies" : undefined),
};

const now = 1_000 * 60 * 60 * 24;
const chosen = (xml = titan, over: Partial<PobBuild> = {}): Choice => ({ switched: false, found: { key: "k", name: "League/Titan", pasted: false, savedAt: now - 2 * 3_600_000, build: { ...readBuild(xml)!, ...over } } });
const look = (section: string, filter = ""): string => lookUpBuild(chosen(), data, section, filter, now);

describe("reading a PoB build", () => {
  it("models the whole file: numbers, config, skills with their origin, items, tree and notes", () => {
    const b = readBuild(titan)!;
    expect(b).toMatchObject({ className: "Warrior", ascendancy: "Titan", level: 42, notes: "Lightning resistance next, then a better mace." });
    expect(b.stats.find((s) => s.stat === "LightningResist")!.value).toBe("-14");
    expect(b.config).toEqual([{ name: "resistancePenalty", value: "-20" }, { name: "conditionEnemyHeavyStunned", value: "true" }]);
    expect(b.skills.map((s) => [s.gems[0]!.name, s.source ?? ""])).toEqual([["Earthshatter", ""], ["Leap Slam", ""], ["Infernal Cry", ""], ["Mace Strike", "Default Attack"], ["Raise Shield", "Item:2:Gloom Ward, Braced Tower Shield"]]);
    expect(b.spec!.attributes.strength).toEqual([7218, 13075]);
    expect(b.gear.map((g) => g.slot)).toEqual(["Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Ring 1", "Boots"]);
  });

  it("reads real builds: supports, unique items and jewels", () => {
    const b = readBuild(huntress)!;
    const main = b.skills.find((s) => s.main)!;
    expect(main.gems.filter((g) => g.support).map((g) => g.name)).toEqual(["Bursting Plague", "Nova Projectiles I", "Escalating Poison", "Tacati's Ire", "Arakaali's Lust"]);
    expect(b.gear.find((g) => g.slot === "Belt")!.item).toMatchObject({ rarity: "UNIQUE", title: "Headhunter", base: "Heavy Belt" });
    expect(b.spec!.jewels).toHaveLength(5);
    expect(b.spec!.nodes.length).toBeGreaterThan(100);
  });

  it("keeps what it doesn't model", () => {
    const b = readBuild(titan.replace("</PathOfBuilding2>", '<SomethingNew a="1"><Inner/></SomethingNew></PathOfBuilding2>'))!;
    expect(lookUpBuild({ ...chosen(), found: { ...chosen().found, build: b } }, data, "raw", "somethingnew", now)).toContain('<SomethingNew a="1">');
  });

  it("reads Windows line endings the same", () => {
    expect(readBuild(warrior.replace(/\r?\n/g, "\r\n"))!.items).toEqual(readBuild(warrior.replace(/\r\n/g, "\n"))!.items);
  });

  it("refuses a file cut short anywhere, and other XML", () => {
    for (const end of [0, 10, 500, 5000, Math.floor(huntress.length / 2), huntress.trimEnd().length - 3]) expect(readBuild(huntress.slice(0, end))).toBeUndefined();
    expect(readBuild(`<PathOfBuilding><Build level="1"/></PathOfBuilding>`)).toBeUndefined();
    expect(parseXml(`<a b="&lt;x&gt;">y &amp; z</a>`)).toEqual({ elem: "a", attrib: { b: "<x>" }, children: ["y & z"] });
    const node = parseXml(titan)!;
    expect(parseXml(composeXml(node))).toEqual(node);
  });

  it("leaves no comment behind, nested, unclosed or pieced together", () => {
    expect(stripComments("a<!-- one -->b<!--\ntwo\n-->c")).toBe("abc");
    expect(stripComments("a<!-- <!-- nested --> -->b")).toBe("a -->b");
    expect(stripComments("a<!-- never closed <b/>")).toBe("a");
    expect(stripComments("a<!<!-- x -->-- y -->b")).toBe("ab");
    expect(stripComments("<<!---->!-- z")).toBe("");
    expect(parseXml("<a><!-- <b> -->c</a>")).toEqual({ elem: "a", attrib: {}, children: ["c"] });
    expect(parseXml("<a><!-- </a>")).toBeUndefined();
  });

  it("shows an item's lines without PoB's bookkeeping or the server's id, with tags, ranges and the chosen variant only", () => {
    const item = readItem("Rarity: UNIQUE\nDoom\nMace\nUnique ID: abc\nSelected Variant: 2\nImplicits: 1\n{enchant}{rune}Bonded: 1% x\n{variant:1}old\n{variant:2}{range:0.25}+(1-3) to Level\n{disabled}not this\nCorrupted")!;
    expect(itemLines(item)).toEqual(["Bonded: 1% x (implicit, enchant, rune)", "+(1-3) to Level (rolled 25% up its range)", "not this (switched off)", "Corrupted"]);
  });
});

describe("a pasted code", () => {
  it("decodes to the build's XML, with or without line breaks", () => {
    const c = code(warrior);
    expect(decodeCode(c)).toBe(warrior);
    expect(decodeCode(` ${c.slice(0, 80)}\n${c.slice(80)} `)).toBe(warrior);
  });

  it("is refused when it isn't one", () => {
    for (const bad of ["", "hello world", "https://pobb.in/abc", code(warrior).slice(0, 100)]) expect(decodeCode(bad)).toBeUndefined();
    expect(looksLikeLink("https://pobb.in/abc")).toBe(true);
    expect(looksLikeLink(code(warrior))).toBe(false);
  });
});

const found = (build: Partial<PobBuild>, savedAt: number, name = "x"): FoundBuild => ({ key: name, name, pasted: false, savedAt, build: { ...readBuild(titan)!, className: "Warrior", ascendancy: "Titan", level: 42, ...build } });
const duelist = { className: "Duelist", ascendancy: "Master at Arms", level: 94 };

describe("choosing the build", () => {
  const titanChar = { className: "Titan", level: 42, levelAt: 1_000 };

  it("matches class or ascendancy, and a level near the character's", () => {
    const b = found({}, 0).build;
    expect(fits(b, { className: "Titan", level: 42 })).toBe(true);
    expect(fits(b, { className: "Warrior", level: 50 })).toBe(true);
    expect(fits(b, { className: "Amazon", level: 42 })).toBe(false);
    // A plan well above the character, or an import long outgrown.
    expect(fits(b, { className: "Titan", level: 20 })).toBe(false);
    expect(fits(b, { className: "Titan", level: 70 })).toBe(false);
  });

  it("takes the most recently saved one that fits the logged character", () => {
    const list = [found({}, 1, "old"), found({}, 2, "new"), found(duelist, 3, "other class"), found({ level: 95 }, 4, "plan")];
    expect(chooseBuild(list, { character: titanChar })).toMatchObject({ found: { name: "new" }, switched: false });
    expect(chooseBuild(list, { character: { className: "Monk", level: 41 } })).toBeUndefined();
    expect(chooseBuild(list)!.found.name).toBe("plan");
  });

  it("takes a build saved since the last login over the logged character, when that login came after its last level-up", () => {
    const list = [found({}, 1_500, "Raxitan"), found(duelist, 3_000, "Master at Arms")];
    expect(chooseBuild(list, { character: titanChar, loginAt: 2_000 })).toMatchObject({ found: { name: "Master at Arms" }, switched: true });
    // No login since the level-up: the log still has the right character.
    expect(chooseBuild(list, { character: titanChar })!.found.name).toBe("Raxitan");
    expect(chooseBuild(list, { character: titanChar, loginAt: 500 })!.found.name).toBe("Raxitan");
    // A level-up after the login: the log has named who is being played.
    expect(chooseBuild(list, { character: { ...titanChar, levelAt: 2_500 }, loginAt: 2_000 })!.found.name).toBe("Raxitan");
    // Nothing saved since the login.
    expect(chooseBuild(list, { character: titanChar, loginAt: 4_000 })!.found.name).toBe("Raxitan");
    // Saved since the login, for the logged character: not a switch.
    expect(chooseBuild([found({}, 3_000, "again")], { character: titanChar, loginAt: 2_000 })!.switched).toBe(false);
  });

  it("keeps a chosen build until the choice is undone, and ignores one that is gone", () => {
    const list = [found({}, 2, "Raxitan"), found(duelist, 1, "Master at Arms")];
    expect(chooseBuild(list, { character: titanChar, chosen: "Master at Arms" })).toMatchObject({ found: { name: "Master at Arms" }, switched: true });
    expect(chooseBuild(list, { character: titanChar, chosen: "deleted" })!.found.name).toBe("Raxitan");
  });

  it("reads the login line from the game log", () => {
    expect(parseLogLine("2026/12/31 14:26:55 123456 abc [INFO Client 1234] Connected to lon01.login.pathofexile2.com in 13ms.")).toEqual({ type: "login", at: new Date(2026, 11, 31, 14, 26, 55).getTime() });
    expect(parseLogLine("2026/12/31 14:26:55 1 a [INFO Client 1] Connecting to instance server at 1.2.3.4:6112")).toBeUndefined();
  });
});

describe("an out of date build", () => {
  const day = 86_400_000;

  it("is one well below the character's level, or saved days ago", () => {
    expect(staleReason(found({ level: 40 }, 0), { className: "Titan", level: 44 }, day)).toBeUndefined();
    expect(staleReason(found({ level: 40 }, 0), { className: "Titan", level: 45 }, day)).toBe("your character is level 45, this build level 40");
    expect(staleReason(found({ level: 40 }, 0), { className: "Witch", level: 90 }, day)).toBeUndefined();
    expect(staleReason(found({ level: 40 }, 0), undefined, 4 * day)).toBe("it was saved 4 days ago");
  });
});

describe("the build card", () => {
  const card = buildCard(chosen(), data, now);

  it("says PoB's main numbers, the penalty used, skills and gear, and where the rest is", () => {
    expect(card).toContain('Build from the PoB build "League/Titan", saved 2 h ago: Warrior / Titan, level 42.');
    expect(card).toContain("PoB's numbers are for Earthshatter, the skill PoB was set to calculate, with the build's config, as of that save: hit DPS 614, average hit 721, uses/s 0.85, hit chance 88%, crit chance 5%.");
    expect(card).toContain("Life 912, mana 184, spirit 30, armour 1323, evasion 91, block 28%.");
    expect(card).toContain("Resistances (with a -20% penalty): fire 38, cold 12, lightning -14, chaos 0.");
    expect(card).toContain("Lowest max hit taken: lightning 792, Str 142 (needs 96), Dex 31, Int 22.");
    expect(card).toContain("Skills: Earthshatter; Leap Slam; Infernal Cry; Mace Strike (not a gem); Raise Shield (not a gem).");
    expect(card).toContain("Gear: Weapon: Doom Breaker, Marauding Mace; Off hand: Gloom Ward");
    expect(card).toContain("in the build tool");
    expect(card).not.toContain("Brutality");
    expect(card.length).toBeLessThan(1_500);
  });

  it("says PoB's default penalty when none was set", () => {
    expect(buildCard(chosen(titan, { config: [] }), data, now)).toContain("(with PoB's default endgame penalty)");
  });

  it("says whose build it is when the player has switched character", () => {
    const text = buildCard({ ...chosen(), switched: true }, data, now, { name: "Raxitan", className: "Titan", level: 42 });
    expect(text).toContain("The game log last saw Raxitan (Titan 42), and this build is another character");
  });

  it("goes into the character block after the player's own line and the logged character", () => {
    const profile = { ...createProfile("Nadoros", "Titan", 42), build: "Slam warrior" };
    expect(withBuild(characterText(profile), card)).toBe(`Build: Slam warrior\nCharacter: Nadoros, level 42 Titan\n${card}`);
    expect(withBuild(undefined, undefined)).toBeUndefined();
  });
});

describe("the build tool", () => {
  it("lists every number PoB saved, or those asked for", () => {
    expect(look("stats")).toContain("TotalEHP: 2104.7");
    expect(look("stats", "resist")).toMatch(/FireResist: 38\n.*ColdResist: 12\nLightningResist: -14/s);
    expect(look("stats", "resist")).not.toContain("Armour");
  });

  it("gives skills with supports and levels, and says which aren't gems", () => {
    const text = look("skills");
    expect(text).toContain("- Earthshatter (gem level 11, quality 0%) [the skill PoB calculates]: supports Brutality I, Heft, Fist of War I");
    expect(text).toContain("- Mace Strike (from your weapon Doom Breaker, Marauding Mace; not a gem, no gem level to raise): supports Rapid Attacks I");
    expect(text).toContain("- Raise Shield (from your Gloom Ward, Braced Tower Shield; not a gem, no gem level to raise): no supports");
    expect(look("skills", "heft")).not.toContain("Leap Slam");
  });

  it("leaves a bare default attack out of the groups, but names it", () => {
    const b = readBuild(titan.replace(/<Gem [^>]*nameSpec="Rapid Attacks I"[^>]*\/>/, ""))!;
    const group = b.skills.find((s) => s.source === "Default Attack")!;
    expect(originOf(b, group, group.gems[0]!, data).defaultAttack).toBe(true);
    const text = lookUpBuild({ ...chosen(), found: { ...chosen().found, build: b } }, data, "skills", "", now);
    expect(text).toContain("Default weapon attacks with nothing socketed (not gems): Mace Strike.");
  });

  it("gives items by slot or name, with their modifiers", () => {
    const text = look("items", "weapon");
    expect(text).toContain("Weapon: Doom Breaker, Marauding Mace (rare)");
    expect(text).toContain("Rune: Greater Iron Rune");
    expect(text).toContain("25% increased Physical Damage (implicit, enchant, rune)");
    expect(text).not.toMatch(/Corpse Crown|Unique ID|0123456789/);
    expect(look("items", "bramble")).toContain("+(20-30)% to Fire Resistance (implicit, rolled 50% up its range)");
  });

  it("gives passives with their effects and adds up the small ones", () => {
    const text = look("passives");
    expect(text).toContain("Ascendancy:\n- Hulking Form: 50% increased effect of Small Passive Skills");
    expect(text).toContain("Keystones:\n- Giant's Blood: (effect not in the game data)");
    expect(text).toContain("- 30% increased Stun Buildup");
    expect(text).toContain("- 1x Armour");
    expect(text).toContain("Attribute passives: 2 to Strength");
    expect(look("passives", "hulking")).not.toContain("Behemoth");
    expect(sumStats(["+8 to Strength", "+12 to Strength", "Never deal Critical Hits"])).toEqual(["+20 to Strength", "Never deal Critical Hits"]);
  });

  it("gives the config, the notes and the file's own XML, never the account section", () => {
    expect(look("config")).toContain("resistancePenalty: -20");
    expect(look("notes")).toContain("Lightning resistance next, then a better mace.");
    expect(look("raw", "Config")).toContain('<Input name="resistancePenalty" number="-20"/>');
    expect(look("raw", "Items:Doom")).toContain("Doom Breaker");
    for (const filter of ["Import", "", "Items"]) expect(look("raw", filter)).not.toMatch(/lastAccountHash|not-a-real-hash|0123456789abcdef/);
  });

  it("says what there is when asked for what there isn't", () => {
    expect(look("skills", "Fireball")).toContain("Its skills: Earthshatter,");
    expect(look("items", "amulet")).toContain("Slots in use: Weapon,");
    expect(look("nonsense")).toContain('There is no section "nonsense"');
  });

  it("cuts a very long answer and says so", () => {
    const text = lookUpBuild(chosen(warrior), data, "raw", "Items", now);
    expect(text.length).toBeLessThan(12_100);
    expect(text).toContain("cut off here");
  });
});

describe("PoB's selected skill", () => {
  it("is said to be only what PoB calculates, with the most supported skills as a hint", () => {
    const card = buildCard(chosen(duelistXml), data, now);
    expect(card).toContain("PoB's numbers are for Sword Slash, the skill PoB was set to calculate");
    expect(card).toContain("That is a default attack, so those damage numbers may not reflect the skills the player uses.");
    expect(card).toContain("Most supported: Eviscerate (4 supports), Infernal Step (1 support).");
    expect(card).not.toMatch(/main/i);
  });

  it("is doubted too when it has no supports", () => {
    const xml = titan.replace('mainSocketGroup="1"', 'mainSocketGroup="3"');
    expect(buildCard(chosen(xml), data, now)).toContain("That is a skill with no supports");
    expect(buildCard(chosen(), data, now)).not.toContain("may not reflect");
  });
});

describe("searching the build", () => {
  const find = (term: string): string => lookUpBuild(chosen(duelistXml), data, "search", term, now);

  it("finds a term on items of both weapon sets and in gem descriptions, each line with where it is", () => {
    const text = find("frenzy charges");
    expect(text).toContain("- Weapon: Oro's Sacrifice, Twilight Longsword: Gain 1 Frenzy Charge every 1 second while at maximum Sacrificial Flame");
    expect(text).toContain("- Weapon (weapon set 2): Verdant Fang, Sanctuary Sword: 25% chance to gain a Frenzy Charge on Hit");
    expect(text).toContain("- Skill: Eviscerate: Consumes your Frenzy Charges");
  });

  it("searches passives, notes and item sets not in use", () => {
    expect(searchBuild(buildIndex(chosen(), data), "aftershock").hits).toEqual([]);
    expect(searchBuild(buildIndex(chosen(), data), "lightning resistance").hits[0]).toMatchObject({ where: "Notes" });
    expect(searchBuild(buildIndex(chosen(), data), "maximum life").hits.map((h) => h.where)).toContain("Passive (notable)");
    const two = duelistXml.replace("</ItemSet>", '</ItemSet><ItemSet id="2" title="Bossing"><Slot itemId="2" name="Weapon 1"/></ItemSet>');
    expect(searchBuild(buildIndex(chosen(two), data), "parry").hits[0]!.where).toBe('Weapon (weapon set 2), Weapon in item set "Bossing": Verdant Fang, Sanctuary Sword');
  });

  it("gives the swap weapon by PoB's slot name too", () => {
    for (const filter of ["Weapon 1 Swap", "set 2", "swap"]) expect(lookUpBuild(chosen(duelistXml), data, "items", filter, now)).toContain("Verdant Fang");
  });

  it("says when nothing has every word, or nothing at all", () => {
    expect(find("frenzy banana")).toContain('No line has all of "frenzy banana"');
    expect(find("banana")).toContain("Nothing in the build");
    expect(find("")).toContain("Give the word");
  });

  it("brings the lines a question points at, and none for a general one", () => {
    const matches = buildMatches(chosen(duelistXml), data, "how do I generate frenzy charges")!;
    expect(matches).toContain("Oro's Sacrifice");
    expect(matches).toContain("Verdant Fang");
    expect(matches.split("\n").length).toBeLessThanOrEqual(10);
    expect(buildMatches(chosen(duelistXml), data, "tell me about my build")).toBeUndefined();
  });
});
