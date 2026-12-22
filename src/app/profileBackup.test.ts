import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { keepOldProfile, OLD_PROFILE_FILE, V5_PROFILE_FILE } from "./profileBackup";

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "poe2c-profile-"));
  file = path.join(dir, "profile.json");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const OLD = JSON.stringify({ schemaVersion: 4, gear: { helmet: { raw: "x", syncedAt: 1 } }, skills: [] });

describe("keeping the old profile", () => {
  it("copies a v4 file untouched", async () => {
    await writeFile(file, OLD);
    expect(await keepOldProfile(file, OLD)).toBe(true);
    expect(await readFile(path.join(dir, OLD_PROFILE_FILE), "utf8")).toBe(OLD);
  });

  it("never overwrites a copy that exists", async () => {
    await writeFile(file, OLD);
    await writeFile(path.join(dir, OLD_PROFILE_FILE), "first copy");
    expect(await keepOldProfile(file, OLD)).toBe(false);
    expect(await readFile(path.join(dir, OLD_PROFILE_FILE), "utf8")).toBe("first copy");
  });

  it("keeps a v5 file (with its build line) untouched, once", async () => {
    const v5 = JSON.stringify({ schemaVersion: 5, build: "Duelist" });
    await writeFile(file, v5);
    expect(await keepOldProfile(file, v5)).toBe(true);
    expect(await readFile(path.join(dir, V5_PROFILE_FILE), "utf8")).toBe(v5);
    await expect(readFile(path.join(dir, OLD_PROFILE_FILE), "utf8")).rejects.toThrow();
    expect(await keepOldProfile(file, JSON.stringify({ schemaVersion: 5, build: "changed" }))).toBe(false);
    expect(await readFile(path.join(dir, V5_PROFILE_FILE), "utf8")).toBe(v5);
  });

  it("leaves a current file alone", async () => {
    const now = JSON.stringify({ schemaVersion: 6 });
    await writeFile(file, now);
    expect(await keepOldProfile(file, now)).toBe(false);
    await expect(readFile(path.join(dir, V5_PROFILE_FILE), "utf8")).rejects.toThrow();
  });

  it("leaves text that isn't a profile alone", async () => {
    await writeFile(file, "not json");
    expect(await keepOldProfile(file, "not json")).toBe(false);
  });
});
