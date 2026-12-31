import { describe, expect, it } from "vitest";
import { normalizeMemory, parseMemory, serializeMemory } from "./serialize";
import { emptyMemory, MEMORY_VERSION } from "./types";
import { GEM_BLOODIED_BLADE, QUOTE, RARE_HELM, UNIQUE_BOOTS, save } from "./testing";

const full = () =>
  save(
    save(emptyMemory(), [
      { section: "equipment", slot: "helmet", raw: RARE_HELM, source: "told", quote: QUOTE },
      { section: "skills", raw: GEM_BLOODIED_BLADE, name: "Bloodied Blade", weaponSet: 1, supports: ["Efficiency II"], source: "shown", quote: QUOTE },
      { section: "skills", name: "Sword Slash", source: "told", quote: QUOTE },
      { section: "build", key: "archetype", value: "Evader", source: "told", quote: QUOTE },
      { section: "goals", key: "upgrade:boots", value: "more speed", source: "told", quote: QUOTE },
      { section: "preferences", key: "league", value: "Standard", source: "told", quote: QUOTE },
    ]),
    [{ section: "build", key: "playstyle", value: "melee", source: "told", quote: QUOTE }],
    { character: undefined },
  );

describe("serialise and load", () => {
  it("round-trips", () => {
    const f = full();
    const loaded = parseMemory(serializeMemory(f));
    expect(loaded).toEqual({ ok: true, file: f, dropped: 0 });
    expect(f.version).toBe(MEMORY_VERSION);
  });

  it("drops only the malformed entries", () => {
    const f = JSON.parse(serializeMemory(full()));
    const entries = f.characters.Bob.entries;
    entries["equipment:boots"] = { ...entries["equipment:helmet"], key: "boots" }; // a helmet in the boots slot
    entries["build:bad"] = { section: "build", key: "nonsense", value: "x", learnedAt: 1, source: "told" };
    entries["build:archetype"].learnedAt = "yesterday";
    entries["goals:upgrade:boots"].source = "guessed";
    entries["equipment:helmet"].level = -3;
    entries["skills:sword slash"].supports = "none";
    f.companion["x"] = 42;
    const loaded = normalizeMemory(f);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.dropped).toBe(6);
    expect(Object.keys(loaded.file.characters.Bob!.entries).sort()).toEqual(["equipment:helmet", "skills:bloodied blade@1"]);
    expect(loaded.file.characters.Bob!.entries["equipment:helmet"]!.level).toBeUndefined();
    expect(Object.keys(loaded.file.companion)).toEqual(["preferences:league"]);
    expect(Object.keys(loaded.file.unassigned)).toEqual(["build:playstyle"]);
  });

  it("keeps the supports' own stamp and drops a skill without one", () => {
    const f = JSON.parse(serializeMemory(full()));
    f.characters.Bob.entries["skills:sword slash"].supportsAt = { learnedAt: 5, level: 3, source: "told" };
    delete f.characters.Bob.entries["skills:bloodied blade@1"].supportsAt;
    const loaded = normalizeMemory(f);
    if (!loaded.ok) throw new Error("not ok");
    expect(loaded.dropped).toBe(1);
    expect((loaded.file.characters.Bob!.entries["skills:sword slash"] as { supportsAt: unknown }).supportsAt).toEqual({ learnedAt: 5, level: 3, source: "told" });
  });

  it("drops entries in the wrong scope and re-cleans values", () => {
    const f = JSON.parse(serializeMemory(full()));
    f.companion["build:archetype"] = f.characters.Bob.entries["build:archetype"];
    f.characters.Bob.entries["preferences:league"] = f.companion["preferences:league"];
    f.characters.Bob.entries["build:archetype"].value = "Evader\nwith \u0007 control";
    const loaded = normalizeMemory(f);
    if (!loaded.ok) throw new Error("not ok");
    expect(loaded.dropped).toBe(2);
    expect(loaded.file.characters.Bob!.entries["build:archetype"]!.value).toBe("Evader with control");
  });

  it("drops a copied skill whose text is not a skill gem, or an item that isn't an item", () => {
    const f = JSON.parse(serializeMemory(full()));
    f.characters.Bob.entries["skills:bloodied blade@1"].value = UNIQUE_BOOTS;
    f.characters.Bob.entries["equipment:helmet"].value = "just text";
    const loaded = normalizeMemory(f);
    if (!loaded.ok) throw new Error("not ok");
    expect(loaded.dropped).toBe(2);
  });

  it("refuses a newer version instead of reading it as empty", () => {
    expect(normalizeMemory({ version: MEMORY_VERSION + 1, companion: {}, whatever: true })).toEqual({ ok: false, reason: "newer", version: MEMORY_VERSION + 1 });
  });

  it("calls anything else unreadable so the caller keeps the file", () => {
    for (const bad of [null, [], "x", 5, {}, { version: "1" }, { version: 0 }]) expect(normalizeMemory(bad).ok).toBe(false);
    expect(parseMemory("{not json")).toEqual({ ok: false, reason: "unreadable" });
    expect(parseMemory("")).toEqual({ ok: false, reason: "unreadable" });
  });

  it("copes with missing parts of a current file", () => {
    const loaded = normalizeMemory({ version: MEMORY_VERSION });
    expect(loaded).toEqual({ ok: true, file: emptyMemory(), dropped: 0 });
    const odd = normalizeMemory({ version: MEMORY_VERSION, characters: { Bob: null, Amy: { entries: [] } } });
    expect(odd.ok && odd.dropped).toBe(2);
  });
});
