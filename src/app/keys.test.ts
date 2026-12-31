import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const profile = vi.hoisted(() => ({ dir: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => profile.dir },
  safeStorage: {
    decryptString: (data: Buffer) => {
      if (data.toString() === "unreadable") throw new Error("Error while decrypting");
      return data.toString();
    },
  },
}));

const { keyLoadError, loadStoredKeys, clearApiKey } = await import("./keys");

beforeAll(async () => void (profile.dir = await mkdtemp(path.join(os.tmpdir(), "poe2c-keys-"))));
afterAll(async () => rm(profile.dir, { recursive: true, force: true }));

describe("loading saved keys", () => {
  it("records why a saved key couldn't be decrypted, and nothing for a key that was never saved", async () => {
    await writeFile(path.join(profile.dir, "anthropic-key.bin"), "unreadable");
    await loadStoredKeys();
    expect(keyLoadError("anthropic")).toBe("Error while decrypting");
    expect(keyLoadError("openai")).toBeUndefined();
    await clearApiKey("anthropic");
    expect(keyLoadError("anthropic")).toBeUndefined();
  });
});
