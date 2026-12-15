import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedData } from "./seed";

describe("seedData", () => {
  let root: string;
  let seeds: string;
  let data: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "seed-"));
    seeds = path.join(root, "seed");
    data = path.join(root, "data");
    await mkdir(seeds);
    await writeFile(path.join(seeds, "game-data.json"), "seed-game");
    await writeFile(path.join(seeds, "game-tables.json"), "seed-tables");
    await writeFile(path.join(seeds, "wiki-index.json"), "seed-wiki");
    await writeFile(path.join(seeds, "patch-notes.json"), "seed-notes");
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it("copies missing files on first run", async () => {
    expect(await seedData(seeds, data, "1.0.0")).toEqual(["game-data.json", "game-tables.json", "wiki-index.json", "patch-notes.json"]);
    expect(await readFile(path.join(data, "game-tables.json"), "utf8")).toBe("seed-tables");
    expect(await readFile(path.join(data, "wiki-index.json"), "utf8")).toBe("seed-wiki");
    expect(await readFile(path.join(data, "patch-notes.json"), "utf8")).toBe("seed-notes");
  });

  it("keeps refreshed files on later starts of the same version", async () => {
    await seedData(seeds, data, "1.0.0");
    await writeFile(path.join(data, "game-data.json"), "refreshed");
    expect(await seedData(seeds, data, "1.0.0")).toEqual([]);
    expect(await readFile(path.join(data, "game-data.json"), "utf8")).toBe("refreshed");
  });

  it("reseeds after an upgrade", async () => {
    await seedData(seeds, data, "1.0.0");
    await writeFile(path.join(data, "game-data.json"), "old");
    await writeFile(path.join(seeds, "game-data.json"), "newer-seed");
    await seedData(seeds, data, "1.1.0");
    expect(await readFile(path.join(data, "game-data.json"), "utf8")).toBe("newer-seed");
  });

  it("tolerates a missing seed", async () => {
    await rm(path.join(seeds, "wiki-index.json"));
    expect(await seedData(seeds, data, "1.0.0")).toEqual(["game-data.json", "game-tables.json", "patch-notes.json"]);
  });
});
