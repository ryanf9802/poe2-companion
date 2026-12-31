import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dir = "";
vi.mock("electron", () => ({ app: { getPath: () => dir } }));

describe("settings: trade lookups", () => {
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "settings-"));
    vi.resetModules();
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("are off for a new install", async () => {
    const { loadSettings, DEFAULT_SETTINGS } = await import("./settings");
    expect(DEFAULT_SETTINGS.tradeLookups).toBe(false);
    expect((await loadSettings()).tradeLookups).toBe(false);
  });

  it("are off for a settings file from before the setting existed", async () => {
    await writeFile(path.join(dir, "settings.json"), JSON.stringify({ hotkey: "F2", showDetails: true }));
    const { loadSettings } = await import("./settings");
    expect((await loadSettings()).tradeLookups).toBe(false);
  });

  it("change at once when saved, without a restart", async () => {
    const { loadSettings, saveSettings, getSettings } = await import("./settings");
    await loadSettings();
    await saveSettings({ tradeLookups: true });
    expect(getSettings().tradeLookups).toBe(true);
    await saveSettings({ tradeLookups: false });
    expect(getSettings().tradeLookups).toBe(false);
  });
});

describe('settings: a saved "Off (no AI)" (decision 0035)', () => {
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "settings-"));
    vi.resetModules();
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const save = (value: object) => writeFile(path.join(dir, "settings.json"), JSON.stringify(value));
  const onDisk = async () => JSON.parse(await readFile(path.join(dir, "settings.json"), "utf8")) as Record<string, unknown>;

  it("becomes the default model, and the old field leaves the file", async () => {
    await save({ aiOff: true, model: "claude-sonnet-5-5", hotkey: "F8" });
    const { loadSettings, DEFAULT_SETTINGS } = await import("./settings");
    const s = await loadSettings();
    expect(s).toMatchObject({ model: DEFAULT_SETTINGS.model, hotkey: "F8" });
    expect(s).not.toHaveProperty("aiOff");
    expect(await onDisk()).not.toHaveProperty("aiOff");
  });

  it("keeps the chosen model when AI was on", async () => {
    await save({ aiOff: false, model: "claude-sonnet-5-5" });
    const { loadSettings } = await import("./settings");
    expect((await loadSettings()).model).toBe("claude-sonnet-5-5");
    expect(await onDisk()).not.toHaveProperty("aiOff");
  });
});
