import { describe, expect, it } from "vitest";
import { MAGIC_RING, RARE_SWORD_ADVANCED, RARE_VEST } from "../item/fixtures";
import {
  applyLogEvents,
  clearSlot,
  createProfile,
  deriveDefenceTags,
  deserialize,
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
    expect(e?.at).toBe(new Date(2026, 11, 14, 19, 23, 45).getTime());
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
  it("a different character starts fresh, dropping gear", () => {
    let p = createProfile("Bob", "Mercenary", 12);
    p = setSlot(p, "ring1", MAGIC_RING, NOW);
    const q = applyLogEvents(p, parseLogText("x [INFO Client 1] : Alice (Witch) is now level 3"))!;
    expect(q.character.name).toBe("Alice");
    expect(q.gear).toEqual({});
  });
  it("never lowers the level of the same character", () => {
    const p = applyLogEvents(createProfile("Bob", "Mercenary", 12), parseLogText("x [INFO Client 1] : Bob (Mercenary) is now level 5"))!;
    expect(p.character.level).toBe(12);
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
    const later = { ...base, character: { ...base.character, level: 15 } };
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
    const text = serialize({ ...p, skills: ["Lightning Arrow"], damageTags: ["lightning"] });
    expect(JSON.parse(text).schemaVersion).toBe(1);
    expect(JSON.parse(text).gear.ring1.item).toBeUndefined();
    const back = deserialize(text)!;
    expect(back.skills).toEqual(["Lightning Arrow"]);
    expect(back.gear.bodyArmour?.item.baseType).toBe("Leather Vest");
    expect(back.gear.ring1?.syncedAt).toBe(NOW);
    expect(back.character.levelAt).toBe(5);
  });
  it("rejects corrupt, unknown-version and malformed data", () => {
    expect(deserialize("{nope")).toBeUndefined();
    expect(deserialize("null")).toBeUndefined();
    expect(deserialize(JSON.stringify({ schemaVersion: 99 }))).toBeUndefined();
    expect(deserialize(JSON.stringify({ schemaVersion: 1, character: { name: 1 } }))).toBeUndefined();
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
    const text = profileSummary({ ...p, skills: ["Lightning Arrow"], damageTags: ["lightning"] }, NOW + 3 * DAY);
    expect(text).toContain("Character: Bob, level 12 Mercenary");
    expect(text).toContain("skills: Lightning Arrow");
    expect(text).toContain("Body armour [synced 3 d ago]: Grim Shell, Leather Vest");
    expect(profileSummary(p, NOW + 10 * DAY)).toContain("POSSIBLY STALE");
  });
  it("says so when no gear is recorded", () => {
    expect(profileSummary(createProfile("Bob", "Mercenary", 1), NOW)).toContain("none recorded");
  });
});
