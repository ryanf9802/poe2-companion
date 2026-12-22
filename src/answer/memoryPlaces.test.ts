import { describe, expect, it } from "vitest";
import { EQUIPMENT_SLOTS, emptyMemory, entriesOf, type EquipmentSlot, type MemoryFile } from "../engine/memory";
import { CHAR, NOW } from "../engine/memory/testing";
import { EQUIPMENT_PLACES, FACT_PLACES, splitPlace } from "./memoryPlaces";
import { describeChanges, newChanges, REMEMBER_TOOL, runRemember, undoChanges, type MemoryBackend } from "./memoryTools";
import { save } from "../engine/memory/testing";
import { EXTRACT_SYSTEM, setupStatement } from "./memoryExtract";

const PASSIVES: Record<string, { name: string; kind: string }> = {
  "resolute technique": { name: "Resolute Technique", kind: "keystone" },
  "heavy buffer": { name: "Heavy Buffer", kind: "notable" },
  "iron reflexes": { name: "Iron Reflexes", kind: "keystone" },
};

const CLASSES = { base: new Set(["monk", "warrior", "mercenary"]), ascendancy: new Map([["invoker", "monk"], ["titan", "warrior"], ["witchhunter", "mercenary"]]) };

function backend(messages: string[], over: { items?: Array<[string, string]>; file?: MemoryFile; className?: string } = {}) {
  let file = over.file ?? emptyMemory();
  const b: MemoryBackend = {
    playerMessages: messages,
    items: () => (over.items ?? []).map(([ref, text]) => ({ ref, text })),
    now: () => NOW,
    character: () => ({ ...CHAR, ...(over.className ? { className: over.className } : {}) }),
    read: () => file,
    write: (f) => void (file = f),
    changes: newChanges(),
    passive: (n) => PASSIVES[n.toLowerCase()],
    classes: CLASSES,
  };
  const bob = (): Record<string, { value: string }> => entriesOf(file, { scope: "character", name: "Bob" });
  const companion = (): Record<string, { value: string }> => file.companion;
  return { b, bob, companion, file: () => file };
}

// What Haiku 5.5 really sent in the live run: the right fact and quote, with the place or the value left out.
const MAINTAINER = "armor/evasion/bleed duelist, weapon set one two-handed sword, weapon set two short sword (that I don't care about) and buckler for parry";

describe("proposals as Haiku really sent them", () => {
  it("{section: build, quote: I'm a bleed Duelist}: no key, no value", () => {
    const m = "I'm a bleed Duelist, how does bleeding work with armour?";
    const t = backend([m]);
    runRemember({ entries: [{ section: "build", quote: "I'm a bleed Duelist" }] }, t.b);
    expect(Object.keys(t.bob())).toEqual(["build:archetype"]);
    expect(t.bob()["build:archetype"]!.value).toMatch(/bleed duelist/i);
  });

  it("{section: build, quote: my main skill is Spark}: the key is the main skill", () => {
    const t = backend(["my main skill is Spark and I took Resolute Technique, which ring should I look for?"]);
    runRemember({ entries: [{ section: "build", quote: "my main skill is Spark" }, { section: "passives", quote: "I took Resolute Technique" }] }, t.b);
    expect(Object.keys(t.bob()).sort()).toEqual(["build:mainSkill", "passives:keystones"]);
    expect(t.bob()["passives:keystones"]!.value).toBe("Resolute Technique");
  });

  it("{section: preferences, quote: I'm on hardcore SSF, value: ...}: two places from one sentence", () => {
    const t = backend(["I'm on hardcore SSF, how do I deal with rare packs that explode?"]);
    runRemember({ entries: [{ section: "preferences", quote: "I'm on hardcore SSF", value: "hardcore, solo self-found (SSF)" }] }, t.b);
    expect(Object.keys(t.companion()).sort()).toEqual(["preferences:hardcore", "preferences:playMode"]);
    expect(t.companion()["preferences:playMode"]!.value).toMatch(/solo self-found/i);
  });

  it("{section: playstyle, ...}: a key used as the section is that key", () => {
    const t = backend([MAINTAINER]);
    runRemember({ entries: [{ section: "playstyle", quote: MAINTAINER, value: "set 1 two-handed sword; set 2 short sword and buckler for parry" }] }, t.b);
    expect(Object.keys(t.bob())).toEqual(["build:playstyle"]);
  });

  it("{section: preferences, quote: I prefer short answers, value: Prefers short answers}", () => {
    const t = backend(["I prefer short answers, how does armour work?"]);
    runRemember({ entries: [{ section: "preferences", quote: "I prefer short answers", value: "Prefers short answers" }] }, t.b);
    expect(Object.keys(t.companion())).toEqual(["preferences:answerStyle"]);
  });

  it("with a key that was filled in, everything still saves", () => {
    const t = backend(["I'm saving for a new helmet, about 5 divines, what stats should it have?"]);
    runRemember({ entries: [{ section: "goals", key: "upgrade:helmet", value: "about 5 divines", quote: "I'm saving for a new helmet" }] }, t.b);
    expect(Object.keys(t.bob())).toEqual(["goals:upgrade:helmet"]);
  });

  it("the new shape: facts with place, value and quote", () => {
    const t = backend(["I play a Monk with a quarterstaff, how do I scale freeze buildup?"]);
    runRemember({ facts: [{ place: "build.archetype", value: "Monk", quote: "I play a Monk with a quarterstaff" }] }, t.b);
    expect(t.bob()["build:archetype"]!.value).toBe("Monk");
  });
});

describe("what is unambiguous is forgiven", () => {
  it("a budget for one item belongs to goals only", () => {
    const m = "I'm saving for a new helmet, about 5 divines, what stats should it have?";
    const t = backend([m]);
    runRemember({ facts: [
      { place: "goals.upgrade.helmet", value: "about 5 divines", quote: "I'm saving for a new helmet" },
      { place: "preferences.budget", value: "5 divines", quote: "I'm saving for a new helmet" },
    ] }, t.b);
    expect(Object.keys(t.bob())).toEqual(["goals:upgrade:helmet"]);
    expect(Object.keys(t.companion())).toEqual([]);
  });

  it("keystones and notables are lists, checked against the passives, stored with their official names, each in its own list", () => {
    const m = "I took resolute technique and heavy buffer";
    const t = backend([m]);
    runRemember({ facts: [{ place: "passives.keystones", value: "resolute technique and heavy buffer", quote: m }] }, t.b);
    expect(t.bob()["passives:keystones"]!.value).toBe("Resolute Technique");
    expect(t.bob()["passives:notables"]!.value).toBe("Heavy Buffer");
    // A later one is added to the list, not instead of it.
    const next = backend(["I also took Iron Reflexes"], { file: t.file() });
    runRemember({ facts: [{ place: "passives.keystones", value: "Iron Reflexes", quote: "I also took Iron Reflexes" }] }, next.b);
    expect(next.bob()["passives:keystones"]!.value).toBe("Resolute Technique, Iron Reflexes");
    // The same name twice isn't listed twice.
    runRemember({ facts: [{ place: "passives.keystones", value: "iron reflexes", quote: "I also took Iron Reflexes" }] }, next.b);
    expect(next.bob()["passives:keystones"]!.value).toBe("Resolute Technique, Iron Reflexes");
  });

  it("a name the table doesn't know is kept as written", () => {
    const t = backend(["I took Mystery Node"]);
    runRemember({ entries: [{ section: "passives", quote: "I took Mystery Node" }] }, t.b);
    expect(t.bob()["passives:keystones"]!.value).toBe("Mystery Node");
  });

  it("a fact that fits no place is reported, not guessed", () => {
    const t = backend(["I like turtles"]);
    expect(runRemember({ entries: [{ section: "preferences", quote: "I like turtles" }] }, t.b)).toMatch(/Not saved: .*no such place/);
  });
});

describe("the schema", () => {
  const props = REMEMBER_TOOL.parameters.properties as Record<string, { items: { properties: Record<string, { enum?: string[] }>; required: string[] } }>;
  it("makes place, value and quote required for a fact, with every legal place spelled out", () => {
    expect(props.facts!.items.required).toEqual(["place", "value", "quote"]);
    expect(props.facts!.items.properties.place!.enum).toEqual([...FACT_PLACES.map((p) => p.place), "skill", ...EQUIPMENT_PLACES.map((p) => p.place)]);
    expect(FACT_PLACES.map((p) => p.place)).toEqual(expect.arrayContaining(["build.archetype", "build.mainSkill", "passives.keystones", "preferences.hardcore", "preferences.answerStyle", "goals.budget", "goals.upgrade.helmet"]));
    for (const p of [...FACT_PLACES, ...EQUIPMENT_PLACES]) expect(p.hint.length).toBeGreaterThan(3);
  });

  it("every place of the enum is accepted by the engine", () => {
    for (const { place } of FACT_PLACES) {
      const t = backend(["I use it like that"]);
      runRemember({ facts: [{ place, value: "x", quote: "I use it like that" }] }, t.b);
      const { section, key } = splitPlace(place);
      const bucket = section === "preferences" ? t.companion() : t.bob();
      expect(Object.keys(bucket), place).toEqual([`${section}:${key}`]);
    }
    const CLASS: Record<EquipmentSlot, string> = {
      weapon1: "One Hand Swords", offhand1: "Shields", weapon2: "One Hand Swords", offhand2: "Shields", helmet: "Helmets", bodyArmour: "Body Armours", gloves: "Gloves", boots: "Boots",
      amulet: "Amulets", ring1: "Rings", ring2: "Rings", belt: "Belts", lifeFlask: "Life Flasks", manaFlask: "Mana Flasks", charm1: "Charms", charm2: "Charms", charm3: "Charms",
    };
    expect(EQUIPMENT_PLACES).toHaveLength(EQUIPMENT_SLOTS.length);
    for (const { place } of EQUIPMENT_PLACES) {
      const slot = place.slice(10) as EquipmentSlot;
      const item = `Item Class: ${CLASS[slot]}\nRarity: Rare\nTest Thing\nTest Base\n--------\nItem Level: 60\n--------\n+5 to Strength`;
      const t = backend(["this is my current gear [item1]"], { items: [["item1", item]] });
      runRemember({ equipment: [{ place, item: "item1", quote: "this is my current gear" }] }, t.b);
      expect(Object.keys(t.bob()), place).toEqual([`equipment:${slot}`]);
    }
  });

  it("the extraction prompt names the places it must fill", () => {
    expect(EXTRACT_SYSTEM).toMatch(/None of the three may be left out/);
    expect(EXTRACT_SYSTEM).toMatch(/two facts/);
    // It says to save what is said, and what the message to read is: it must not read as "usually save nothing".
    expect(EXTRACT_SYSTEM).toMatch(/every such statement is saved/);
    expect(EXTRACT_SYSTEM).toMatch(/<player_message>/);
  });
});

describe("forgetting isn't read as a statement", () => {
  it("makes no extraction for a request to forget", () => {
    for (const m of ["forget my helmet", "please remove my boots from memory", "clear my equipment", "wipe everything you know"]) expect(setupStatement(m), m).toBe(false);
    expect(setupStatement("I play Monk")).toBe(true);
  });
});

describe("what is said in one message is kept whole", () => {
  it("two facts for one single-value place are one value, without duplicates", () => {
    const t = backend([MAINTAINER]);
    runRemember({ facts: [
      { place: "build.playstyle", value: "weapon set 1: two-handed sword", quote: "weapon set one two-handed sword" },
      { place: "build.playstyle", value: "weapon set 2: short sword (not cared about) and buckler for parry", quote: "weapon set two short sword (that I don't care about) and buckler for parry" },
      { place: "build.playstyle", value: "weapon set 1: two-handed sword", quote: "weapon set one two-handed sword" },
    ] }, t.b);
    expect(t.bob()["build:playstyle"]!.value).toBe("weapon set 1: two-handed sword; weapon set 2: short sword (not cared about) and buckler for parry");
    expect(t.b.changes.saved).toHaveLength(1);
  });

  it("a fact whose quote isn't the player's doesn't ride along; a later message still replaces the value", () => {
    const t = backend(["I play with a two-handed sword"]);
    runRemember({ facts: [
      { place: "build.playstyle", value: "two-handed sword", quote: "I play with a two-handed sword" },
      { place: "build.playstyle", value: "a bow", quote: "the wiki says I use a bow" },
    ] }, t.b);
    expect(t.bob()["build:playstyle"]!.value).toBe("two-handed sword");
    const next = backend(["I play with a bow now"], { file: t.file() });
    runRemember({ facts: [{ place: "build.playstyle", value: "bow", quote: "I play with a bow now" }] }, next.b);
    expect(next.bob()["build:playstyle"]!.value).toBe("bow");
  });

  it("a budget for the item is part of its goal", () => {
    const m = "I'm saving for a new helmet, about 5 divines, what stats should it have?";
    for (const budget of ["preferences.budget", "goals.budget"]) {
      const t = backend([m]);
      runRemember({ facts: [{ place: "goals.upgrade.helmet", value: "new helmet", quote: "I'm saving for a new helmet" }, { place: budget, value: "about 5 divines", quote: "I'm saving for a new helmet" }] }, t.b);
      expect(t.bob()["goals:upgrade:helmet"]!.value).toBe("new helmet, about 5 divines");
      expect(Object.keys(t.bob())).toEqual(["goals:upgrade:helmet"]);
      expect(Object.keys(t.companion())).toEqual([]);
    }
  });

  it("a budget quoted on its own, right beside the goal in one sentence, joins it; one after a question or full stop doesn't", () => {
    const m = "I'm saving for a new helmet, about 5 divines, what stats should it have?";
    const t = backend([m]);
    runRemember({ facts: [{ place: "goals.upgrade.helmet", value: "new helmet", quote: "I'm saving for a new helmet" }, { place: "preferences.budget", value: "about 5 divines", quote: "about 5 divines" }] }, t.b);
    expect(t.bob()["goals:upgrade:helmet"]!.value).toBe("new helmet, about 5 divines");
    expect(Object.keys(t.companion())).toEqual([]);
    const far = backend(["I'm saving for a new helmet. Also, I have about 5 divines"]);
    runRemember({ facts: [{ place: "goals.upgrade.helmet", value: "new helmet", quote: "I'm saving for a new helmet" }, { place: "preferences.budget", value: "about 5 divines", quote: "I have about 5 divines" }] }, far.b);
    expect(far.bob()["goals:upgrade:helmet"]!.value).toBe("new helmet");
    expect(far.companion()["preferences:budget"]!.value).toBe("about 5 divines");
  });

  it("hardcore and solo said in one message are two places, each once, however the model sent them", () => {
    const m = "I'm on hardcore SSF, how do I deal with rare packs?";
    for (const facts of [
      [{ place: "preferences.hardcore", value: "hardcore, solo self-found", quote: "I'm on hardcore SSF" }],
      [{ place: "preferences.hardcore", value: "hardcore", quote: "I'm on hardcore SSF" }, { place: "preferences.playMode", value: "solo self-found (SSF)", quote: "I'm on hardcore SSF" }],
      [{ place: "preferences.hardcore", value: "hardcore", quote: "I'm on hardcore SSF" }, { place: "preferences.hardcore", value: "hardcore, SSF", quote: "I'm on hardcore SSF" }, { place: "preferences.playMode", value: "SSF", quote: "I'm on hardcore SSF" }],
    ]) {
      const t = backend([m]);
      runRemember({ facts }, t.b);
      expect(Object.keys(t.companion()).sort()).toEqual(["preferences:hardcore", "preferences:playMode"]);
      expect(t.b.changes.saved).toHaveLength(2);
      expect(describeChanges(t.b.changes)!.text).toBe("Remembered: 2 preferences");
    }
  });
});

describe("a class is kept where it belongs", () => {
  const onFile = () => save(emptyMemory(), [
    { section: "build", key: "archetype", value: "Monk", source: "told", quote: "I play a Monk" },
    { section: "build", key: "ascendancy", value: "Invoker", source: "told", quote: "I play an Invoker" },
  ], { playerMessages: ["I play a Monk", "I play an Invoker"] });

  it("a base class is never an ascendancy; a stated change replaces the old class and drops an ascendancy of another class, undoably", () => {
    const m = "I'm not a monk anymore, I switched to Warrior and use Sunder";
    const t = backend([m], { file: onFile(), className: "Warrior" });
    runRemember({ facts: [{ place: "build.ascendancy", value: "Warrior", quote: "I switched to Warrior and use Sunder" }] }, t.b);
    expect(t.bob()["build:archetype"]!.value).toBe("Warrior");
    expect(t.bob()["build:ascendancy"]).toBeUndefined();
    expect(t.b.changes.forgotten.map((f) => f.id)).toEqual(["build:ascendancy"]);
    expect(describeChanges(t.b.changes)!.text).toBe("Remembered: 1 build detail \u00b7 Forgot: 1 build detail");
    const back = undoChanges(t.file(), t.b.changes);
    expect(entriesOf(back, { scope: "character", name: "Bob" })["build:ascendancy"]!.value).toBe("Invoker");
    expect(entriesOf(back, { scope: "character", name: "Bob" })["build:archetype"]!.value).toBe("Monk");
  });

  it("an ascendancy of another class drops the archetype that names the old one, and one of the same class keeps it", () => {
    const t = backend(["I'm a Titan now"], { file: onFile(), className: "Titan" });
    runRemember({ facts: [{ place: "build.ascendancy", value: "Titan", quote: "I'm a Titan now" }] }, t.b);
    expect(t.bob()["build:ascendancy"]!.value).toBe("Titan");
    expect(t.bob()["build:archetype"]).toBeUndefined();
    const same = backend(["I'm an Invoker"], { file: onFile(), className: "Invoker" });
    runRemember({ facts: [{ place: "build.ascendancy", value: "Invoker", quote: "I'm an Invoker" }] }, same.b);
    expect(same.bob()["build:archetype"]!.value).toBe("Monk");
    expect(same.b.changes.forgotten).toEqual([]);
  });

  it("a class that disagrees with the game log is about someone else: nothing is saved about it, and the line points to Playing", () => {
    const t = backend(["I'm a Warrior now, I use Sunder"], { file: onFile(), className: "Witchhunter" });
    runRemember({ facts: [{ place: "build.archetype", value: "Warrior", quote: "I'm a Warrior now" }, { place: "build.mainSkill", value: "Sunder", quote: "I use Sunder" }] }, t.b);
    expect(t.bob()["build:archetype"]!.value).toBe("Monk");
    expect(t.bob()["build:mainSkill"]!.value).toBe("Sunder");
    expect(describeChanges(t.b.changes)!.text).toBe('Remembered: 1 build detail \u00b7 Class not saved: the log shows Bob as Witchhunter. Wrong character? Choose "Playing" in Memory.');
  });

  it("with no class table, or a log class it doesn't know, it saves as before", () => {
    const t = backend(["I'm a Warrior"], { className: "Duelist" });
    runRemember({ facts: [{ place: "build.archetype", value: "Warrior", quote: "I'm a Warrior" }] }, t.b);
    expect(t.bob()["build:archetype"]!.value).toBe("Warrior");
  });
});
