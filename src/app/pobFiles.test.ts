import { mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PobFiles } from "./pobFiles";

const xml = readFileSync(new URL("../engine/pob/fixtures/warrior-warbringer.xml", import.meta.url), "utf8");

/** Settings.xml as PoB writes it (Main.lua SaveSettings), cut to the parts that matter here. */
const settings = (buildPath?: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<PathOfBuilding2>\n\t<Mode mode="LIST"/>\n\t<Accounts lastToken="secret"/>\n\t<Misc buildSortMode="NAME"${buildPath ? ` buildPath="${buildPath}"` : ""}/>\n</PathOfBuilding2>\n`;

let dir: string;
beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), "poe2c-pob-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function put(file: string, text = xml, mtime?: number): string {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  if (mtime) utimesSync(full, mtime, mtime);
  return full;
}
const snapshot = (): string[] => readdirSync(dir, { recursive: true }).map((f) => `${String(f)} ${statSync(path.join(dir, String(f))).mtimeMs}`);
const names = async (files: PobFiles, ...roots: string[]): Promise<string[]> => (await files.find(roots.map((r) => path.join(dir, r)))).map((f) => f.name).sort();

describe("PoB's build folder", () => {
  it("finds builds in Builds and its subfolders, and writes nothing", async () => {
    put("pob/Settings.xml", settings());
    put("pob/Builds/One.xml", xml, 1_000);
    put("pob/Builds/League/Two.xml");
    put("pob/Builds/notes.xml", "<notes/>");
    put("pob/Builds/readme.txt", "x");
    const before = snapshot();
    const found = await new PobFiles().find([path.join(dir, "pob")]);
    expect(found.map((f) => f.name).sort()).toEqual(["League/Two", "One"]);
    expect(found.find((f) => f.name === "One")!.savedAt).toBe(1_000_000);
    expect(snapshot()).toEqual(before);
  });

  it("follows a moved build folder, reads a portable folder too, and skips a folder that isn't there", async () => {
    put("moved/A.xml");
    put("pob/Settings.xml", settings(path.join(dir, "moved") + "/"));
    put("pob/Builds/Left behind.xml");
    put("portable/Builds/B.xml");
    expect(await names(new PobFiles(), "pob", "portable", "nothing")).toEqual(["A", "B"]);
    expect(readdirSync(dir).sort()).toEqual(["moved", "pob", "portable"]);
  });

  it("keeps what it had while PoB is saving, and takes the new file when it is whole", async () => {
    const file = put("pob/Builds/One.xml", xml, 1_000);
    const fresh = put("pob/Builds/New.xml", "", 1_000);
    const files = new PobFiles();
    expect(await names(files, "pob")).toEqual(["One"]);

    // PoB saves with "w+": the file is emptied, then written, and it is open meanwhile.
    const handle = openSync(file, "w");
    writeSync(handle, xml.slice(0, xml.length / 2));
    expect((await files.find([path.join(dir, "pob")]))[0]!.build.level).toBe(100);
    writeSync(handle, xml.slice(xml.length / 2).replace('level="100"', 'level="99"'));
    closeSync(handle);
    writeFileSync(file, xml.replace('level="100"', 'level="99"'));
    writeFileSync(fresh, xml);
    const found = await files.find([path.join(dir, "pob")]);
    expect(found.map((f) => f.name).sort()).toEqual(["New", "One"]);
    expect(found.find((f) => f.name === "One")!.build.level).toBe(99);
  });

  it("reads a file again only when it has changed, and forgets a deleted one", async () => {
    const file = put("pob/Builds/One.xml", xml, 1_000);
    const files = new PobFiles();
    const [first] = await files.find([path.join(dir, "pob")]);
    const [again] = await files.find([path.join(dir, "pob")]);
    expect(again!.build).toBe(first!.build);
    rmSync(file);
    expect(await names(files, "pob")).toEqual([]);
  });
});
