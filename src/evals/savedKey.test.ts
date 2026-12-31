import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { privateCopies, undecryptableKeyMessage } from "./savedKey";

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("a saved key that can't be decrypted", () => {
  it("finds packaged apps that hold a private copy of Local State", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "poe2c-saved-key-"));
    const roaming = path.join(dir, "Packages", "Some.App_1", "LocalCache", "Roaming", "poe2-companion");
    await mkdir(roaming, { recursive: true });
    await mkdir(path.join(dir, "Packages", "Other.App_1"));
    await writeFile(path.join(roaming, "Local State"), "{}");
    expect(privateCopies(dir)).toEqual([path.join(roaming, "Local State")]);
    expect(privateCopies(path.join(dir, "missing"))).toEqual([]);
    expect(privateCopies(undefined)).toEqual([]);
  });

  it("says why, and names the copy only when there is one", () => {
    expect(undecryptableKeyMessage("anthropic", "bad data", [])).toBe("The saved Anthropic key couldn't be decrypted: bad data");
    expect(undecryptableKeyMessage("anthropic", "bad data", ["C:\\x\\Local State"])).toContain("  C:\\x\\Local State\nRun this from your own terminal");
  });
});
