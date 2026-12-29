import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyMemory, setCharacter, MEMORY_VERSION } from "../engine/memory";
import { importProfile, loadMemoryFile, profileBuilds, saveMemoryFile } from "./memoryFiles";

let dir: string;
let file: string;
let profile: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "poe2c-memory-"));
  file = path.join(dir, "memory.json");
  profile = path.join(dir, "profile.json");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const PROFILE = JSON.stringify({
  schemaVersion: 5,
  build: "Armour/evasion Duelist, physical melee",
  character: { name: "Bob", className: "Duelist", level: 42 },
  parked: { Alice: { character: { name: "Alice", className: "Witch", level: 30 }, build: "Minions" } },
  others: [],
});

describe("the first run", () => {
  it("finds the build lines of a profile: the current character's, parked ones, or none yet", () => {
    expect(profileBuilds(PROFILE).map((b) => [b.name, b.text])).toEqual([["Bob", "Armour/evasion Duelist, physical melee"], ["Alice", "Minions"]]);
    expect(profileBuilds(JSON.stringify({ build: "Duelist" }))).toEqual([{ text: "Duelist" }]);
    expect(profileBuilds("{nope")).toEqual([]);
    expect(profileBuilds(JSON.stringify({ build: "  " }))).toEqual([]);
  });

  it("moves them into each character's memory with the profile file's date, as told", () => {
    const m = importProfile(PROFILE, 1_000_000);
    expect(m.characters.Bob!.entries["build:archetype"]).toMatchObject({ value: "Armour/evasion Duelist, physical melee", learnedAt: 1_000_000, level: 42, source: "told" });
    expect(m.characters.Alice!.entries["build:archetype"]).toMatchObject({ value: "Minions", learnedAt: 1_000_000 });
    expect(importProfile(JSON.stringify({ build: "Duelist" }), 5).unassigned["build:archetype"]).toMatchObject({ value: "Duelist" });
  });

  it("writes memory.json once, from the profile's build text and modification time", async () => {
    await writeFile(profile, PROFILE);
    const when = new Date("2026-12-01T10:00:00Z");
    await utimes(profile, when, when);
    const first = await loadMemoryFile(file, profile);
    expect(first.state).toBe("ok");
    if (first.state !== "ok") return;
    expect(first.imported).toBe(true);
    expect(first.file.characters.Bob!.entries["build:archetype"]!.learnedAt).toBe(when.getTime());
    const stored = JSON.parse(await readFile(file, "utf8"));
    expect(stored.version).toBe(MEMORY_VERSION);
    // The profile no longer has a build, and a later start doesn't bring the old one back: the file exists.
    await writeFile(profile, JSON.stringify({ schemaVersion: 6, parked: {}, others: [] }));
    const second = await loadMemoryFile(file, profile);
    expect(second.state === "ok" && second.imported).toBe(false);
    expect(second.state === "ok" && second.file.characters.Bob!.entries["build:archetype"]).toBeTruthy();
    await writeFile(profile, PROFILE);
    const third = await loadMemoryFile(file, profile);
    expect(third.state === "ok" && third.imported).toBe(false);
  });

  it("makes no file when there is nothing to move", async () => {
    await writeFile(profile, JSON.stringify({ schemaVersion: 5, parked: {}, others: [] }));
    const loaded = await loadMemoryFile(file, profile);
    expect(loaded).toMatchObject({ state: "ok", imported: false });
    await expect(readFile(file, "utf8")).rejects.toThrow();
    expect((await loadMemoryFile(file, path.join(dir, "missing.json"))).state).toBe("ok");
  });
});

describe("upgrading from the release without memory", () => {
  it("survives an interrupted first start: a half-written temp file is ignored and the build still moves in", async () => {
    await writeFile(profile, PROFILE);
    await writeFile(`${file}.tmp`, '{"version": 1, "compan');
    const loaded = await loadMemoryFile(file, profile);
    expect(loaded.state === "ok" && loaded.file.characters.Bob!.entries["build:archetype"]).toBeTruthy();
    expect(JSON.parse(await readFile(file, "utf8")).characters.Bob).toBeTruthy();
  });

  it("moves it in again after a first start that couldn't write, and never twice after one that could", async () => {
    await writeFile(profile, PROFILE);
    // The data folder has a folder where memory.json should go: the write fails, memory still opens on.
    await mkdir(file);
    const failed = await loadMemoryFile(file, profile);
    expect(failed.state === "ok" && failed.file.characters.Bob).toBeTruthy();
    await rm(file, { recursive: true });
    const first = await loadMemoryFile(file, profile);
    expect(first.state === "ok" && first.imported).toBe(true);
    const again = await loadMemoryFile(file, profile);
    expect(again.state === "ok" && again.imported).toBe(false);
    expect(again.state === "ok" && Object.keys(again.file.characters).sort()).toEqual(["Alice", "Bob"]);
  });

  it("reads a profile as release 86 writes it, then the same profile migrated: one archetype each, no build line left", async () => {
    const { createProfile, serialize, deserialize } = await import("../engine/profile");
    const written = JSON.parse(serialize(createProfile("Bob", "Duelist", 42, 5)));
    written.schemaVersion = 5;
    written.build = "Bleed Duelist";
    await writeFile(profile, JSON.stringify(written));
    const loaded = await loadMemoryFile(file, profile);
    expect(loaded.state === "ok" && loaded.file.characters.Bob!.entries["build:archetype"]!.value).toBe("Bleed Duelist");
    const migrated = deserialize(JSON.stringify(written))!;
    expect(migrated).not.toHaveProperty("build");
    expect(migrated.character?.name).toBe("Bob");
  });
});

describe("a file that can't be used", () => {
  it("leaves a newer file exactly as it is", async () => {
    const text = JSON.stringify({ version: MEMORY_VERSION + 1, companion: {}, characters: {}, unassigned: {}, future: true });
    await writeFile(file, text);
    expect(await loadMemoryFile(file, profile)).toEqual({ state: "newer", version: MEMORY_VERSION + 1 });
    expect(await readFile(file, "utf8")).toBe(text);
  });

  it("leaves an unreadable file exactly as it is", async () => {
    await writeFile(file, "{not json");
    expect((await loadMemoryFile(file, profile)).state).toBe("unreadable");
    expect(await readFile(file, "utf8")).toBe("{not json");
  });
});

describe("saving", () => {
  it("replaces the file and keeps the previous one as .bak", async () => {
    const one = setCharacter(emptyMemory(), { name: "Bob", className: "Duelist", level: 3 });
    await saveMemoryFile(file, one);
    await expect(readFile(`${file}.bak`, "utf8")).rejects.toThrow();
    const two = setCharacter(one, { name: "Alice", className: "Witch", level: 5 });
    await saveMemoryFile(file, two);
    expect(Object.keys(JSON.parse(await readFile(file, "utf8")).characters)).toEqual(["Bob", "Alice"]);
    expect(Object.keys(JSON.parse(await readFile(`${file}.bak`, "utf8")).characters)).toEqual(["Bob"]);
    await expect(readFile(`${file}.tmp`, "utf8")).rejects.toThrow();
  });
});
