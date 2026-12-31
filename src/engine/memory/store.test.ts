import { describe, expect, it } from "vitest";
import {
  describeSaved,
  entriesOf,
  forgetAll,
  forgetCharacter,
  forgetCompanion,
  forgetEntry,
  forgetSection,
  remember,
  setCharacter,
  skillKey,
  undoRemember,
} from "./store";
import { emptyMemory, type Entry } from "./types";
import {
  BOW,
  CHAR,
  GEM_BLOODIED_BLADE,
  GEM_SUPPORT_EFFICIENCY_II,
  MAGIC_RING,
  NOW,
  ONE_HAND_SWORD,
  QUIVER,
  QUOTE,
  RARE_HELM,
  RARE_SWORD_SIMPLE,
  RARE_VEST,
  SECOND_RING,
  SHIELD,
  UNIQUE_BOOTS,
  ctx,
  helm,
  save,
} from "./testing";

const bob = (file: ReturnType<typeof emptyMemory>) => file.characters.Bob!.entries;

describe("remember", () => {
  it("saves an attached item to its slot with when, level and source", () => {
    const r = remember(emptyMemory(), [helm()], ctx({ attached: [RARE_HELM] }));
    expect(r.refused).toEqual([]);
    expect(r.saved).toMatchObject([{ id: "equipment:helmet", label: "Helmet", replaced: false }]);
    const e = bob(r.file)["equipment:helmet"]!;
    expect(e).toMatchObject({ section: "equipment", key: "helmet", source: "told", quote: QUOTE, learnedAt: NOW, level: 42 });
    expect(e.value).toContain("Doom Crown");
  });

  it("replaces what was in the place", () => {
    let f = save(emptyMemory(), [helm()]);
    const r = remember(f, [{ section: "equipment", slot: "helmet", raw: RARE_HELM, source: "shown", quote: QUOTE }], ctx({ attached: [RARE_HELM], now: NOW + 5 }));
    expect(r.saved[0]!.replaced).toBe(true);
    f = r.file;
    expect(Object.keys(bob(f))).toEqual(["equipment:helmet"]);
    expect(bob(f)["equipment:helmet"]!.learnedAt).toBe(NOW + 5);
  });

  it("refuses an item that was not attached, even with a real quote", () => {
    const r = remember(emptyMemory(), [helm()], ctx({ attached: [RARE_VEST] }));
    expect(r.saved).toEqual([]);
    expect(r.refused[0]!.reason).toMatch(/attached/);
    expect(r.file.characters.Bob!.entries).toEqual({});
  });

  it("accepts the attached text despite line ending and spacing differences", () => {
    const r = remember(emptyMemory(), [helm()], ctx({ attached: [RARE_HELM.replace(/\n/g, "\r\n") + "\r\n"] }));
    expect(r.saved).toHaveLength(1);
  });

  it("refuses an item whose class does not fit the slot", () => {
    const r = remember(emptyMemory(), [{ ...helm(), slot: "boots" }], ctx({ attached: [RARE_HELM] }));
    expect(r.refused[0]!.reason).toMatch(/Boots/);
  });

  it("refuses text that is not an item", () => {
    const r = remember(emptyMemory(), [{ ...helm(), raw: "hello" }], ctx({ attached: ["hello"] }));
    expect(r.saved).toEqual([]);
  });

  it("refuses a told entry with no quote or a quote the player never wrote", () => {
    const none = remember(emptyMemory(), [{ section: "equipment", slot: "helmet", raw: RARE_HELM, source: "told" }], ctx({ attached: [RARE_HELM] }));
    expect(none.refused[0]!.reason).toMatch(/quote/);
    const fake = remember(emptyMemory(), [{ ...helm(), quote: "I always wear this helmet" }], ctx({ attached: [RARE_HELM] }));
    expect(fake.refused[0]!.reason).toMatch(/own messages/);
  });

  it("compares quotes after normalising whitespace, case and quotes", () => {
    const messages = ["My  build is\n  an “Armour” evader, it’s fun, I play it a lot"];
    const ok = (quote: string) =>
      remember(emptyMemory(), [{ section: "build", key: "archetype", value: "armour evasion", source: "told", quote }], ctx({ playerMessages: messages })).saved.length;
    expect(ok('MY BUILD is an "armour" evader')).toBe(1);
    expect(ok("I play it a lot")).toBe(1);
    expect(ok("a")).toBe(0);
    expect(ok("fun!")).toBe(0);
    expect(ok("it's fun")).toBe(0);
  });

  it("refuses a too short quote even when it occurs", () => {
    const r = remember(emptyMemory(), [{ section: "build", key: "archetype", value: "x", source: "told", quote: "a" }], ctx());
    expect(r.refused).toHaveLength(1);
  });

  it("is atomic per entry: a bad one does not stop the good ones", () => {
    const r = remember(
      emptyMemory(),
      [helm(), { section: "build", key: "archetype", value: "spear", source: "told", quote: "never said this" }],
      ctx({ attached: [RARE_HELM] }),
    );
    expect(r.saved).toHaveLength(1);
    expect(r.refused).toMatchObject([{ index: 1 }]);
  });

  it("cleans control characters and newlines out of value and quote", () => {
    const r = remember(
      emptyMemory(),
      [{ section: "build", key: "archetype", value: "armour\nevasion\u0007\r\n duelist", source: "told", quote: "I am wearing\tthis helmet" }],
      ctx(),
    );
    const e = bob(r.file)["build:archetype"]!;
    expect(e.value).toBe("armour evasion duelist");
    expect(e.quote).toBe("I am wearing this helmet");
  });

  it("limits text length and refuses empty text", () => {
    const base = { section: "build", key: "archetype", source: "told", quote: QUOTE } as const;
    expect(remember(emptyMemory(), [{ ...base, value: "x".repeat(300) }], ctx()).refused).toHaveLength(1);
    expect(remember(emptyMemory(), [{ ...base, value: " \n " }], ctx()).refused).toHaveLength(1);
  });

  it("has nowhere to save anything that fits no place", () => {
    const bad = [
      { section: "misc", key: "x", value: "y", source: "told", quote: QUOTE },
      { section: "build", key: "favouriteColour", value: "red", source: "told", quote: QUOTE },
      { section: "preferences", key: "build", value: "red", source: "told", quote: QUOTE },
      { section: "goals", key: "upgrade:head", value: "red", source: "told", quote: QUOTE },
      { section: "equipment", slot: "head", raw: RARE_HELM, source: "told", quote: QUOTE },
    ] as unknown as Parameters<typeof remember>[1];
    const r = remember(emptyMemory(), bad, ctx({ attached: [RARE_HELM] }));
    expect(r.saved).toEqual([]);
    expect(r.refused).toHaveLength(5);
  });

  it("does not let a text entry claim to be shown", () => {
    const r = remember(emptyMemory(), [{ section: "build", key: "archetype", value: "x", source: "shown", quote: QUOTE }], ctx());
    expect(r.refused[0]!.reason).toMatch(/attached/);
  });

  it("saves preferences for the companion, not a character", () => {
    const r = remember(emptyMemory(), [{ section: "preferences", key: "league", value: "Standard", source: "told", quote: QUOTE }], ctx());
    expect(Object.keys(r.file.companion)).toEqual(["preferences:league"]);
    expect(bob(r.file)).toEqual({});
  });

  it("keeps old facts when the same place is saved in text sections", () => {
    const f = save(emptyMemory(), [
      { section: "goals", key: "upgrade:helmet", value: "more life", source: "told", quote: QUOTE },
      { section: "goals", key: "budget", value: "5 divines", source: "told", quote: QUOTE },
      { section: "passives", key: "keystones", value: "Iron Reflexes", source: "told", quote: QUOTE },
    ]);
    expect(Object.keys(bob(f)).sort()).toEqual(["goals:budget", "goals:upgrade:helmet", "passives:keystones"]);
  });
});

describe("two-handed weapons", () => {
  const withShield = () => save(emptyMemory(), [{ section: "equipment", slot: "offhand1", raw: SHIELD, source: "told", quote: QUOTE }]);
  it("clears the off-hand of the same set only", () => {
    let f = save(withShield(), [{ section: "equipment", slot: "offhand2", raw: SHIELD, source: "told", quote: QUOTE }]);
    f = save(f, [{ section: "equipment", slot: "weapon1", raw: RARE_SWORD_SIMPLE, source: "told", quote: QUOTE }]);
    expect(Object.keys(bob(f)).sort()).toEqual(["equipment:offhand2", "equipment:weapon1"]);
  });
  it("keeps the off-hand for a one-hander, and a quiver for a bow", () => {
    const f = save(withShield(), [{ section: "equipment", slot: "weapon1", raw: ONE_HAND_SWORD, source: "told", quote: QUOTE }]);
    expect(bob(f)["equipment:offhand1"]).toBeDefined();
    const q = save(emptyMemory(), [{ section: "equipment", slot: "offhand1", raw: QUIVER, source: "told", quote: QUOTE }]);
    expect(bob(save(q, [{ section: "equipment", slot: "weapon1", raw: BOW, source: "told", quote: QUOTE }]))["equipment:offhand1"]).toBeDefined();
  });
  it("undo brings the cleared off-hand back", () => {
    const before = withShield();
    const r = remember(before, [{ section: "equipment", slot: "weapon1", raw: RARE_SWORD_SIMPLE, source: "told", quote: QUOTE }], ctx({ attached: [RARE_SWORD_SIMPLE] }));
    expect(bob(r.file)["equipment:offhand1"]).toBeUndefined();
    expect(undoRemember(r.file, r.undo)).toEqual(before);
  });
});

describe("slots left out", () => {
  const ring = (raw: string) => ({ section: "equipment", raw, source: "told", quote: QUOTE }) as const;
  const run = (file: ReturnType<typeof emptyMemory>, raws: string[]) =>
    remember(file, raws.map(ring), ctx({ attached: raws }));

  it("puts two rings in distinct slots", () => {
    const r = run(emptyMemory(), [MAGIC_RING, SECOND_RING]);
    expect(r.refused).toEqual([]);
    expect(r.saved.map((s) => s.id)).toEqual(["equipment:ring1", "equipment:ring2"]);
    expect(bob(r.file)["equipment:ring2"]!.value).toContain("Doom Loop");
  });
  it("puts a lone ring in the free slot", () => {
    const f = save(emptyMemory(), [{ ...ring(MAGIC_RING), slot: "ring1" }]);
    expect(run(f, [SECOND_RING]).saved[0]!.id).toBe("equipment:ring2");
    const g = save(emptyMemory(), [{ ...ring(MAGIC_RING), slot: "ring2" }]);
    expect(run(g, [SECOND_RING]).saved[0]!.id).toBe("equipment:ring1");
  });
  it("keeps an explicit slot out of the way of the others", () => {
    const r = remember(emptyMemory(), [{ ...ring(MAGIC_RING), slot: "ring1" }, ring(SECOND_RING)], ctx({ attached: [MAGIC_RING, SECOND_RING] }));
    expect(r.saved.map((s) => s.id)).toEqual(["equipment:ring1", "equipment:ring2"]);
  });
  it("refuses a lone ring when both are taken, asking which", () => {
    const f = save(emptyMemory(), [
      { ...ring(MAGIC_RING), slot: "ring1" },
      { ...ring(SECOND_RING), slot: "ring2" },
    ]);
    const r = run(f, [MAGIC_RING]);
    expect(r.saved).toEqual([]);
    expect(r.refused[0]!.reason).toMatch(/which one/);
    expect(r.file).toEqual(f);
  });
  it("replaces both when two rings are stated against two taken slots", () => {
    const f = save(emptyMemory(), [{ ...ring(MAGIC_RING), slot: "ring1" }, { ...ring(MAGIC_RING), slot: "ring2" }]);
    const r = run(f, [SECOND_RING, UNIQUE_BOOTS.replace("Boots", "Rings")]);
    expect(r.saved.map((s) => s.id)).toEqual(["equipment:ring1", "equipment:ring2"]);
  });
  it("refuses a third ring in one message", () => {
    const r = run(emptyMemory(), [MAGIC_RING, SECOND_RING, MAGIC_RING.replace("Glinting", "Dull")]);
    expect(r.saved).toHaveLength(2);
    expect(r.refused).toHaveLength(1);
  });
  it("takes a fixed slot class without being told", () => {
    expect(run(emptyMemory(), [RARE_HELM]).saved[0]!.id).toBe("equipment:helmet");
  });
  it("uses the free weapon set for a lone weapon", () => {
    const f = save(emptyMemory(), [{ ...ring(ONE_HAND_SWORD), slot: "weapon1" }]);
    expect(run(f, [ONE_HAND_SWORD.replace("Grim", "Dull")]).saved[0]!.id).toBe("equipment:weapon2");
  });
  it("refuses something we do not keep", () => {
    const r = run(emptyMemory(), [GEM_BLOODIED_BLADE]);
    expect(r.saved).toEqual([]);
  });
});

describe("skills", () => {
  const quote = QUOTE;
  const skill = (over: object = {}) => ({ section: "skills", name: "Sword Slash", source: "told", quote, ...over }) as const;

  it("saves a skill that can't be copied by name, once per weapon set", () => {
    let f = save(emptyMemory(), [skill({ weaponSet: 1, supports: ["Added Fire"] }), skill({ weaponSet: 2 }), skill()]);
    expect(Object.keys(bob(f)).sort()).toEqual(["skills:sword slash", "skills:sword slash@1", "skills:sword slash@2"]);
    f = save(f, [skill({ weaponSet: 1, supports: ["Pierce"] })]);
    expect((bob(f)["skills:sword slash@1"] as Extract<Entry, { section: "skills" }>).supports).toEqual(["Pierce"]);
    expect(Object.keys(bob(f))).toHaveLength(3);
  });
  it("keeps the supports when none are given", () => {
    const f = save(save(emptyMemory(), [skill({ supports: ["Pierce"] })]), [skill()]);
    expect((bob(f)["skills:sword slash"] as Extract<Entry, { section: "skills" }>).supports).toEqual(["Pierce"]);
  });
  it("saves an attached skill gem as shown, named from the gem", () => {
    const r = remember(emptyMemory(), [{ section: "skills", raw: GEM_BLOODIED_BLADE, name: "bloodied blade", source: "shown", quote: QUOTE, supports: ["Efficiency II"] }], ctx({ attached: [GEM_BLOODIED_BLADE] }));
    expect(r.refused).toEqual([]);
    expect(bob(r.file)["skills:bloodied blade"]).toMatchObject({ copied: true, name: "Bloodied Blade", source: "shown", quote: QUOTE });
  });
  it("refuses a support gem as a skill, a mismatched name, an unattached gem and a shown skill with no gem", () => {
    const p = { section: "skills", source: "shown", quote: QUOTE } as const;
    expect(remember(emptyMemory(), [{ ...p, raw: GEM_SUPPORT_EFFICIENCY_II, name: "x" }], ctx({ attached: [GEM_SUPPORT_EFFICIENCY_II] })).saved).toEqual([]);
    expect(remember(emptyMemory(), [{ ...p, raw: GEM_BLOODIED_BLADE, name: "Other" }], ctx({ attached: [GEM_BLOODIED_BLADE] })).saved).toEqual([]);
    expect(remember(emptyMemory(), [{ ...p, raw: GEM_BLOODIED_BLADE, name: "Bloodied Blade" }], ctx()).saved).toEqual([]);
    expect(remember(emptyMemory(), [{ ...p, name: "Sword Slash" }], ctx()).saved).toEqual([]);
  });
  it("refuses a told skill with no quote and too many supports", () => {
    expect(remember(emptyMemory(), [skill({ quote: undefined })], ctx()).saved).toEqual([]);
    expect(remember(emptyMemory(), [skill({ supports: Array.from({ length: 13 }, (_, i) => `S${i}`) })], ctx()).saved).toEqual([]);
  });
  it("builds the key from name and set", () => {
    expect(skillKey("Sword Slash", 2)).toBe("sword slash@2");
  });
});

describe("characters and the unassigned bucket", () => {
  it("saves to unassigned with no character, then moves to the first one known", () => {
    const r = remember(emptyMemory(), [helm()], ctx({ attached: [RARE_HELM], character: undefined }));
    expect(Object.keys(r.file.unassigned)).toEqual(["equipment:helmet"]);
    expect(r.saved[0]!.owner).toEqual({ scope: "unassigned" });
    expect(r.file.unassigned["equipment:helmet"]!.level).toBeUndefined();
    const moved = setCharacter(r.file, CHAR);
    expect(moved.unassigned).toEqual({});
    expect(Object.keys(bob(moved))).toEqual(["equipment:helmet"]);
    expect(moved.characters.Bob).toMatchObject({ name: "Bob", className: "Duelist", level: 42 });
  });
  it("never overwrites what the character already has", () => {
    const known = save(emptyMemory(), [helm()]);
    const mine = bob(known)["equipment:helmet"]!;
    const withUnassigned = remember({ ...known, characters: {} }, [{ ...helm(), source: "shown", quote: QUOTE }], ctx({ attached: [RARE_HELM], character: undefined, now: NOW + 9 })).file;
    const merged = setCharacter({ ...withUnassigned, characters: { Bob: known.characters.Bob! } }, CHAR);
    expect(bob(merged)["equipment:helmet"]).toEqual(mine);
    expect(merged.unassigned).toEqual({});
  });
  it("updates the level and keeps the entries on a later call", () => {
    const f = save(emptyMemory(), [helm()]);
    const g = setCharacter(f, { name: "Bob", className: "Duelist", level: 50 });
    expect(g.characters.Bob!.level).toBe(50);
    expect(bob(g)["equipment:helmet"]).toBeDefined();
    expect(setCharacter(g, { name: "Bob", className: "Duelist" }).characters.Bob!.level).toBe(50);
  });
  it("keeps characters apart", () => {
    const f = save(save(emptyMemory(), [helm()]), [{ section: "build", key: "archetype", value: "Witch", source: "told", quote: QUOTE }], { character: { name: "Amy", className: "Witch", level: 10 } });
    expect(Object.keys(f.characters["Amy"]!.entries)).toEqual(["build:archetype"]);
    expect(Object.keys(bob(f))).toEqual(["equipment:helmet"]);
  });
  it("does not mutate its input", () => {
    const f = save(emptyMemory(), [helm()]);
    const copy = structuredClone(f);
    remember(f, [{ section: "equipment", slot: "helmet", raw: RARE_HELM, source: "shown", quote: QUOTE }], ctx({ attached: [RARE_HELM] }));
    expect(f).toEqual(copy);
  });
});

describe("undo", () => {
  it("restores replaced entries and removes added ones", () => {
    const base = save(emptyMemory(), [helm()]);
    const r = remember(
      base,
      [
        { section: "equipment", slot: "helmet", raw: RARE_HELM, source: "shown", quote: QUOTE },
        { section: "equipment", slot: "boots", raw: UNIQUE_BOOTS, source: "shown", quote: QUOTE },
      ],
      ctx({ attached: [RARE_HELM, UNIQUE_BOOTS], now: NOW + 100 }),
    );
    expect(undoRemember(r.file, r.undo)).toEqual(base);
  });
  it("touches nothing else, even when later saves happened", () => {
    const first = remember(emptyMemory(), [helm()], ctx({ attached: [RARE_HELM] }));
    const later = save(first.file, [
      { section: "equipment", slot: "boots", raw: UNIQUE_BOOTS, source: "told", quote: QUOTE },
      { section: "build", key: "archetype", value: "Evader", source: "told", quote: QUOTE },
    ]);
    const undone = undoRemember(later, first.undo);
    expect(Object.keys(bob(undone)).sort()).toEqual(["build:archetype", "equipment:boots"]);
  });
  it("keeps the earliest value when a place is saved twice in one batch", () => {
    const base = save(emptyMemory(), [helm()]);
    const r = remember(base, [{ ...helm(), source: "shown", quote: QUOTE }, { ...helm(), source: "shown", quote: QUOTE }], ctx({ attached: [RARE_HELM], now: NOW + 7 }));
    expect(undoRemember(r.file, r.undo)).toEqual(base);
  });
  it("is harmless when the character was forgotten meanwhile", () => {
    const r = remember(emptyMemory(), [helm()], ctx({ attached: [RARE_HELM] }));
    const gone = forgetCharacter(r.file, "Bob");
    expect(undoRemember(gone, r.undo)).toEqual(gone);
  });
});

describe("forget", () => {
  const full = () =>
    save(
      save(emptyMemory(), [helm(), { section: "build", key: "archetype", value: "Evader", source: "told", quote: QUOTE }, { section: "preferences", key: "league", value: "Standard", source: "told", quote: QUOTE }]),
      [{ section: "build", key: "archetype", value: "Witch", source: "told", quote: QUOTE }],
      { character: { name: "Amy", className: "Witch" } },
    );
  const owner = { scope: "character", name: "Bob" } as const;
  it("forgets one entry", () => {
    const f = forgetEntry(full(), owner, "equipment:helmet");
    expect(Object.keys(bob(f))).toEqual(["build:archetype"]);
    expect(forgetEntry(f, owner, "equipment:helmet")).toBe(f);
  });
  it("forgets a section", () => {
    expect(Object.keys(bob(forgetSection(full(), owner, "equipment")))).toEqual(["build:archetype"]);
  });
  it("forgets a character, the companion or everything", () => {
    expect(Object.keys(forgetCharacter(full(), "Bob").characters)).toEqual(["Amy"]);
    const noCompanion = forgetCompanion(full());
    expect(noCompanion.companion).toEqual({});
    expect(Object.keys(noCompanion.characters)).toHaveLength(2);
    expect(forgetAll()).toEqual(emptyMemory());
  });
  it("reads entries of an owner", () => {
    expect(Object.keys(entriesOf(full(), { scope: "companion" }))).toEqual(["preferences:league"]);
    expect(entriesOf(full(), { scope: "character", name: "Nobody" })).toEqual({});
  });
});

describe("describeSaved", () => {
  it("summarises like the panel does", () => {
    const r = remember(
      emptyMemory(),
      [
        helm(),
        { section: "equipment", slot: "boots", raw: UNIQUE_BOOTS, source: "told", quote: QUOTE },
        { section: "skills", name: "Sword Slash", source: "told", quote: QUOTE },
        { section: "skills", name: "Parry", source: "told", quote: QUOTE },
      ],
      ctx({ attached: [RARE_HELM, UNIQUE_BOOTS] }),
    );
    expect(describeSaved(r.saved)).toBe("Remembered: helmet, boots, 2 skills");
    expect(describeSaved([])).toBe("");
  });
});
