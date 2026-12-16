import { mkdtemp, rm, writeFile } from "node:fs/promises";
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
