import { describe, expect, it } from "vitest";
import { MAGIC_RING, RARE_SWORD_ADVANCED, RARE_VEST, UNIQUE_BOOTS } from "../item/fixtures";
import {
  applyLogEvents,
  blocksOffhand,
  clearSlot,
  createProfile,
  deriveDefenceTags,
  deserialize,
  emptyProfile,
  looksLikeBuildStatement,
  newRecordSession,
  pickSlot,
  gearRows,
  notMyCharacter,
  recordingSummary,
  savedAnything,
  recordItem,
  setBuild,
  undoRecord,
  equippedFor,
  formatAge,
  isStale,
  parseLogLine,
  parseLogText,
  profileSummary,
  serialize,
  setSlot,
  slotChoices,
  staleSlots,
  STALE_DAYS,
} from "./index";

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const DAY = 86_400_000;

const LOG = `2026/12/14 19:20:01 100 abc [INFO Client 1] : You have entered Clearfell.
2026/12/14 19:23:45 200 abc [INFO Client 1] : Bob (Mercenary) is now level 11
2026/12/14 19:30:00 300 abc [INFO Client 1] Connecting to instance server at 1.2.3.4
2026/12/14 19:31:10 400 abc [INFO Client 1] : Bob (Mercenary) is now level 12
garbage line (with parens) is now level x`;

describe("log parsing", () => {
  it("reads level lines with name, class and time", () => {
    const e = parseLogLine("2026/12/14 19:23:45 200 abc [INFO Client 1] : Bob (Mercenary) is now level 11");
    expect(e).toMatchObject({ type: "level", name: "Bob", className: "Mercenary", level: 11 });
    expect(e).toHaveProperty("at", new Date(2026, 11, 14, 19, 23, 45).getTime());
  });
  it("ignores other lines and handles CRLF", () => {
    expect(parseLogLine("2026/12/14 19:20:01 100 abc [INFO Client 1] : You have entered Clearfell.")).toBeUndefined();
    expect(parseLogText(LOG.replace(/\n/g, "\r\n"))).toHaveLength(2);
  });
  it("keeps names with spaces", () => {
    expect(parseLogLine("x [INFO Client 1] : Some Name (Witchhunter) is now level 40")).toMatchObject({ name: "Some Name", className: "Witchhunter", level: 40 });
  });
  it("rejects absurd levels", () => {
    expect(parseLogLine("x [INFO Client 1] : A (B) is now level 0")).toBeUndefined();
  });
});

describe("profile from the log", () => {
  it("creates and levels a profile", () => {
    const p = applyLogEvents(undefined, parseLogText(LOG))!;
    expect(p.character).toMatchObject({ name: "Bob", className: "Mercenary", level: 12 });
  });
  const at = (t: string, text: string) => `2026/12/14 ${t} 1 abc [INFO Client 1] : ${text}`;
  const PARTY = [
    at("20:00:00", "Friend has joined the area."),
    at("20:01:00", "Friend (Shaman) is now level 58"),
    at("20:02:00", "Nadoros (Master at Arms) is now level 58"),
    at("20:03:00", "Friend (Shaman) is now level 59"),
    at("20:04:00", "Nadoros (Master at Arms) is now level 59"),
    at("20:05:00", "Friend (Shaman) is now level 60"),
    at("20:06:00", "Stranger (Witch) is now level 62"),
  ].join("\n");
  it("picks the player, not a party member or a stranger in town", () => {
    expect(applyLogEvents(undefined, parseLogText(PARTY))?.character).toMatchObject({ name: "Nadoros", className: "Master at Arms", level: 59 });
  });
  it("keeps gear when others level up and when the log is read again after a restart", () => {
    let p = applyLogEvents(undefined, parseLogText(PARTY))!;
    p = setSlot(p, "ring1", MAGIC_RING, NOW);
    p = applyLogEvents(deserialize(serialize(p)), parseLogText(PARTY))!;
    p = applyLogEvents(p, parseLogText(at("21:00:00", "Friend (Shaman) is now level 61")))!;
    p = applyLogEvents(p, parseLogText(at("21:01:00", "Stranger (Witch) is now level 63")))!;
    expect(p.character?.name).toBe("Nadoros");
    expect(p.gear.ring1).toBeDefined();
  });
  it("drops a character that turns out to be someone else, but not the gear", () => {
    const p = setSlot(createProfile("Friend", "Shaman", 60), "ring1", MAGIC_RING, NOW);
    const q = applyLogEvents(p, parseLogText(at("20:00:00", "Friend has left the area.")))!;
    expect(q.character).toBeUndefined();
    expect(q.gear.ring1).toBeDefined();
  });
  it("parks gear and build when the player switches character, and brings them back", () => {
    const p = setSlot(setBuild(createProfile("Bob", "Mercenary", 12), "Crossbows"), "ring1", MAGIC_RING, NOW);
    const alt = applyLogEvents(p, parseLogText([at("20:00:00", "Alice (Witch) is now level 2"), at("20:05:00", "Alice (Witch) is now level 3")].join("\n")))!;
    expect(alt.character?.name).toBe("Alice");
    expect(alt.gear).toEqual({});
    expect(alt.build).toBeUndefined();
    const back = applyLogEvents(deserialize(serialize(alt)), parseLogText(at("21:00:00", "Bob (Mercenary) is now level 13")))!;
    expect(back.character).toMatchObject({ name: "Bob", level: 13 });
    expect(back.gear.ring1?.raw).toBe(MAGIC_RING);
    expect(back.build).toBe("Crossbows");
  });
  it("finds the right character after \"not me\"", () => {
    const wrong = setSlot(applyLogEvents(undefined, parseLogText(LOG))!, "ring1", MAGIC_RING, NOW);
    const q = applyLogEvents(notMyCharacter(wrong), parseLogText(`${LOG}\n${PARTY}`))!;
    expect(q.character?.name).toBe("Nadoros");
    expect(q.gear.ring1).toBeDefined();
  });
  it("never lowers the level of the same character", () => {
    const p = applyLogEvents(createProfile("Bob", "Mercenary", 12), parseLogText("x [INFO Client 1] : Bob (Mercenary) is now level 5"))!;
    expect(p.character?.level).toBe(12);
  });
});

describe("slots", () => {
  it("maps item classes to slot choices", () => {
    expect(slotChoices("Rings")).toEqual(["ring1", "ring2"]);
    expect(slotChoices("Body Armours")).toEqual(["bodyArmour"]);
    expect(slotChoices("Two Hand Swords")).toEqual(["weapon1", "weapon2"]);
    expect(slotChoices("Shields")).toEqual(["offhand1", "offhand2"]);
    expect(slotChoices("Waystones")).toEqual([]);
  });
  it("sets, replaces and clears a slot", () => {
    let p = createProfile("Bob", "Mercenary", 12);
    p = setSlot(p, "bodyArmour", RARE_VEST, NOW);
    expect(p.gear.bodyArmour?.syncedLevel).toBe(12);
    expect(p.gear.bodyArmour?.item.baseType).toBe("Leather Vest");
    p = setSlot(p, "bodyArmour", RARE_VEST, NOW + 1000);
    expect(p.gear.bodyArmour?.syncedAt).toBe(NOW + 1000);
    expect(clearSlot(p, "bodyArmour").gear.bodyArmour).toBeUndefined();
  });
  it("rejects the wrong slot", () => {
    expect(() => setSlot(createProfile("B", "C", 1), "helmet", RARE_VEST, NOW)).toThrow();
  });
  it("a two-hander empties that set's off-hand", () => {
    let p = createProfile("Bob", "Mercenary", 12);
    const shield = "Item Class: Shields\nRarity: Normal\nSplintered Tower Shield\n--------\nItem Level: 10";
    p = setSlot(setSlot(p, "offhand1", shield, NOW), "offhand2", shield, NOW);
    expect(p.gear.offhand1?.item.itemClass).toBe("Shields");
    p = setSlot(p, "weapon1", RARE_SWORD_ADVANCED, NOW);
    expect(p.gear.offhand1).toBeUndefined();
    expect(p.gear.offhand2).toBeDefined();
  });
  it("finds the equipped item for an item class", () => {
    let p = createProfile("Bob", "Mercenary", 12);
    p = setSlot(p, "ring2", MAGIC_RING, NOW);
    expect(equippedFor(p, "Rings").map((x) => x.slot)).toEqual(["ring2"]);
    expect(equippedFor(p, "Boots")).toEqual([]);
  });
  it("derives defence tags from gear", () => {
    const p = setSlot(createProfile("Bob", "Mercenary", 12), "bodyArmour", RARE_VEST, NOW);
    expect(deriveDefenceTags(p)).toContain("evasion");
    expect(deriveDefenceTags({ ...p, defenceTags: ["armour"] })).toEqual(["armour"]);
  });
});

describe("staleness", () => {
  const base = setSlot(createProfile("Bob", "Mercenary", 10), "ring1", MAGIC_RING, NOW);
  const entry = base.gear.ring1!;
  it("is fresh right after syncing", () => {
    expect(isStale(base, entry, NOW)).toBe(false);
  });
  it("goes stale with days", () => {
    expect(isStale(base, entry, NOW + (STALE_DAYS + 1) * DAY)).toBe(true);
  });
  it("goes stale with levels", () => {
    const later = { ...base, character: { ...base.character!, level: 15 } };
    expect(isStale(later, entry, NOW)).toBe(true);
    expect(staleSlots(later, NOW)).toEqual(["ring1"]);
    expect(staleSlots(base, NOW)).toEqual([]);
  });
  it("formats ages", () => {
    expect(formatAge(NOW, NOW + 10_000)).toBe("just now");
    expect(formatAge(NOW, NOW + 5 * 60_000)).toBe("5 min ago");
    expect(formatAge(NOW, NOW + 3 * 3_600_000)).toBe("3 h ago");
    expect(formatAge(NOW, NOW + 2 * DAY)).toBe("2 d ago");
  });
});

describe("storage", () => {
  const p = setSlot(setSlot(createProfile("Bob", "Mercenary", 12, 5), "ring1", MAGIC_RING, NOW), "bodyArmour", RARE_VEST, NOW);
  it("round-trips and re-parses gear from the raw text", () => {
    const text = serialize({ ...p, damageTags: ["lightning"] });
    expect(JSON.parse(text).schemaVersion).toBe(4);
    expect(JSON.parse(text).gear.ring1.item).toBeUndefined();
    const back = deserialize(text)!;
    expect(back.damageTags).toEqual(["lightning"]);
    expect(back.gear.bodyArmour?.item.baseType).toBe("Leather Vest");
    expect(back.gear.ring1?.syncedAt).toBe(NOW);
    expect(back.character?.levelAt).toBe(5);
  });
  it("rejects corrupt, unknown-version and malformed data", () => {
    expect(deserialize("{nope")).toBeUndefined();
    expect(deserialize("null")).toBeUndefined();
    expect(deserialize(JSON.stringify({ schemaVersion: 99 }))).toBeUndefined();
  });
  it("drops an unparseable gear entry but keeps the rest", () => {
    const d = JSON.parse(serialize(p));
    d.gear.ring1.raw = 42;
    expect(deserialize(JSON.stringify(d))?.gear.ring1).toBeUndefined();
  });
});

describe("profileSummary", () => {
  it("lists the build and gear with staleness", () => {
    const p = setSlot(createProfile("Bob", "Mercenary", 12), "bodyArmour", RARE_VEST, NOW);
    const text = profileSummary({ ...p, damageTags: ["lightning"] }, NOW + 3 * DAY);
    expect(text).toContain("Character: Bob, level 12 Mercenary");
    expect(text).toContain("damage: lightning");
    expect(text).toContain("Body armour [synced 3 d ago]: Grim Shell, Leather Vest");
    expect(profileSummary(p, NOW + 10 * DAY)).toContain("POSSIBLY STALE");
  });
  it("says so when no gear is recorded", () => {
    expect(profileSummary(createProfile("Bob", "Mercenary", 1), NOW)).toContain("none recorded");
  });
});

describe("build description", () => {
  it("sets, collapses whitespace, caps length and clears", () => {
    const p = setBuild(undefined, "  Armour/evasion   Duelist,\n physical melee ");
    expect(p.build).toBe("Armour/evasion Duelist, physical melee");
    expect(p.character).toBeUndefined();
    expect(setBuild(p, "x".repeat(500)).build).toHaveLength(200);
    expect(setBuild(p, "   ").build).toBeUndefined();
  });
  it("leads the summary even with no character or gear", () => {
    expect(profileSummary(setBuild(undefined, "Duelist, melee"), NOW)).toBe("Build: Duelist, melee\nEquipped gear: none recorded.");
    expect(profileSummary(emptyProfile(), NOW)).toBe("");
  });
  it("puts the build before the character line", () => {
    const text = profileSummary(setBuild(createProfile("Bob", "Mercenary", 12), "Crossbow ammo build"), NOW);
    expect(text.split("\n")[0]).toBe("Build: Crossbow ammo build");
    expect(text).toContain("Character: Bob");
  });
  it("is adopted by the first character", () => {
    const p = setSlot(setBuild(undefined, "Duelist"), "ring1", MAGIC_RING, NOW);
    const adopted = applyLogEvents(p, parseLogText(LOG))!;
    expect(adopted.character?.name).toBe("Bob");
    expect(adopted.build).toBe("Duelist");
    expect(adopted.gear.ring1).toBeDefined();
  });
  it("round-trips, and migrates older files: gear and build stay, the unreliable character goes", () => {
    const back = deserialize(serialize(setBuild(createProfile("Bob", "Mercenary", 3), "Duelist")))!;
    expect(back.build).toBe("Duelist");
    const v2 = JSON.stringify({ schemaVersion: 2, build: "Duelist", character: { name: "Friend", className: "Shaman", level: 60 }, damageTags: [], defenceTags: [], skills: [], gear: { ring1: { raw: MAGIC_RING, syncedAt: NOW } } });
    const old = deserialize(v2)!;
    expect(old.schemaVersion).toBe(4);
    expect(old.skills).toEqual([]);
    expect(old.character).toBeUndefined();
    expect(old.build).toBe("Duelist");
    expect(old.gear.ring1).toBeDefined();
  });
  it("round-trips a profile with no character", () => {
    const back = deserialize(serialize(setBuild(undefined, "Duelist")))!;
    expect(back.character).toBeUndefined();
    expect(back.build).toBe("Duelist");
  });
  it("spots questions that state a build", () => {
    expect(looksLikeBuildStatement("I'm a Witchhunter using crossbows, is this ring good?")).toBe(true);
    expect(looksLikeBuildStatement("How does armour work?")).toBe(false);
    expect(looksLikeBuildStatement("What does the witch ascendancy do?")).toBe(false);
  });
});

const item = (cls: string, name: string) => `Item Class: ${cls}
Rarity: Rare
${name}
Some Base
--------
Item Level: 20
--------
+5 to Strength`;
const SWORD = item("One Hand Swords", "Sword A");
const SWORD2 = item("One Hand Swords", "Sword B");
const SHIELD = item("Shields", "Shield A");
const SHIELD2 = item("Shields", "Shield B");
const HELM = item("Helmets", "Helm A");
const RING2 = MAGIC_RING.replace("Glinting Iron Ring of the Lynx", "Glinting Iron Ring of the Fox");

describe("gear recording", () => {
  const rec = (steps: string[]) => {
    let p = emptyProfile();
    let s = newRecordSession();
    for (const raw of steps) {
      const r = recordItem(p, s, raw, NOW);
      if (!r.ok) throw new Error(r.message);
      p = r.profile;
      s = r.session;
    }
    return { p, s };
  };

  it("fills Ring 1 then Ring 2, and refuses a third", () => {
    const { p, s } = rec([MAGIC_RING, RING2]);
    expect(p.gear.ring1?.item.name ?? p.gear.ring1?.item.baseType).toContain("Lynx");
    expect(p.gear.ring2?.raw).toBe(RING2);
    const third = recordItem(p, s, item("Rings", "Ring C"), NOW);
    expect(third).toMatchObject({ ok: false, message: expect.stringContaining("Both rings") });
  });
  it("fills weapon set 1 then set 2, off-hands likewise", () => {
    const { p } = rec([SWORD, SHIELD, SWORD2, SHIELD2]);
    expect(Object.keys(p.gear).sort()).toEqual(["offhand1", "offhand2", "weapon1", "weapon2"]);
    expect(p.gear.weapon2?.raw).toBe(SWORD2);
    expect(p.gear.offhand2?.raw).toBe(SHIELD2);
  });
  it("a two-hander leaves that set's off-hand unused and sends off-hands to the other set", () => {
    const { p, s } = rec([RARE_SWORD_ADVANCED, SHIELD]);
    expect(p.gear.weapon1?.item.itemClass).toBe("Two Hand Swords");
    expect(p.gear.offhand1).toBeUndefined();
    expect(p.gear.offhand2?.raw).toBe(SHIELD);
    expect(gearRows(p, s).find((c) => c.slot === "offhand1")?.state).toBe("unused");
  });
  it("moves an off-hand scanned before its two-hander's set was known to the other set", () => {
    const { p, s } = rec([SHIELD, RARE_SWORD_ADVANCED, SWORD]);
    expect(p.gear.weapon1?.item.itemClass).toBe("Two Hand Swords");
    expect(p.gear.offhand1).toBeUndefined();
    expect(p.gear.offhand2?.raw).toBe(SHIELD);
    expect(p.gear.weapon2?.raw).toBe(SWORD);
    expect([...s.filled].sort()).toEqual(["offhand2", "weapon1", "weapon2"]);
  });
  it("records flasks and charms", () => {
    const { p } = rec([item("Life Flasks", "Life"), item("Mana Flasks", "Mana"), item("Charms", "C1"), item("Charms", "C2"), item("Charms", "C3")]);
    expect(Object.keys(p.gear).sort()).toEqual(["charm1", "charm2", "charm3", "lifeFlask", "manaFlask"]);
  });
  it("keeps something recorded earlier in its own slot", () => {
    const before = setSlot(setSlot(emptyProfile(), "ring1", MAGIC_RING, NOW - DAY), "ring2", RING2, NOW - DAY);
    const r = recordItem(before, newRecordSession(), RING2, NOW);
    expect(r.ok && r.slot).toBe("ring2");
  });
  it("a two-hander can go in set 2 after a one-hander and off-hand", () => {
    const { p, s } = rec([SWORD, SHIELD, RARE_SWORD_ADVANCED]);
    expect(p.gear.weapon2?.item.itemClass).toBe("Two Hand Swords");
    const set1 = rec([RARE_SWORD_ADVANCED]);
    expect(set1.p.gear.offhand1).toBeUndefined();
    expect(s.filled).toContain("offhand1");
  });
  it("replaces earlier gear in single slots and ignores gear from before the session", () => {
    const before = setSlot(emptyProfile(), "ring1", MAGIC_RING, NOW - DAY);
    const r = recordItem(before, newRecordSession(), RING2, NOW);
    expect(r.ok && r.slot).toBe("ring1");
  });
  it("rejects untracked items and duplicates", () => {
    const { p, s } = rec([HELM]);
    expect(recordItem(p, s, item("Waystones", "Map"), NOW)).toMatchObject({ ok: false });
    expect(recordItem(p, s, HELM, NOW)).toMatchObject({ ok: false, message: "Already saved as Helmet." });
    expect(pickSlot(p, s, "Boots")).toBe("boots");
  });
  it("undoes the last save, one step", () => {
    const { p, s } = rec([HELM, UNIQUE_BOOTS]);
    const u = undoRecord(s)!;
    expect(u.profile.gear.boots).toBeUndefined();
    expect(u.profile.gear.helmet).toBeDefined();
    expect(u.session.filled).toEqual(["helmet"]);
    expect(undoRecord(u.session)).toBeUndefined();
    expect(p.gear.boots).toBeDefined();
  });
  it("lists every slot, marking what was saved just now", () => {
    const before = setSlot(emptyProfile(), "boots", UNIQUE_BOOTS, NOW - DAY);
    const r = recordItem(before, newRecordSession(), HELM, NOW);
    const rows = r.ok ? gearRows(r.profile, r.session) : [];
    expect(rows.find((x) => x.slot === "helmet")).toMatchObject({ state: "new", name: "Helm A" });
    expect(rows.find((x) => x.slot === "boots")?.state).toBe("saved");
    expect(rows.find((x) => x.slot === "belt")?.state).toBe("empty");
    expect(r.ok && recordingSummary(r.session)).toBe("Saved 1 item");
    expect(recordingSummary(newRecordSession())).toBe("Nothing saved");
  });
  it("knows whether a session saved anything, so leaving with nothing saved can skip the summary", () => {
    expect(savedAnything(newRecordSession())).toBe(false);
    const r = recordItem(emptyProfile(), newRecordSession(), HELM, NOW);
    expect(r.ok && savedAnything(r.session)).toBe(true);
    const undone = r.ok ? undoRecord(r.session) : undefined;
    expect(undone && savedAnything(undone.session)).toBe(false);
  });
});

describe("blocksOffhand", () => {
  it("lets a bow keep its quiver but blocks other off-hands", () => {
    expect(blocksOffhand("Bows", "Quivers")).toBe(false);
    expect(blocksOffhand("Bows", "Shields")).toBe(true);
    expect(blocksOffhand("Bows")).toBe(false);
    expect(blocksOffhand("Two Hand Swords", "Quivers")).toBe(true);
    expect(blocksOffhand("Two Hand Swords")).toBe(true);
    expect(blocksOffhand("One Hand Swords", "Shields")).toBe(false);
  });
});
