import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { readBuild, type FoundBuild, type PobBuild } from "../engine/pob";
import { element, parseXml } from "../engine/pob/xml";

// Path of Building's builds on disk (decision 0036). Read only: nothing is ever written, locked or created in its folders.

/** The folder of an installed PoB inside Documents (its src/Modules/Main.lua). */
export const POB_FOLDER = "Path of Building (PoE2)";

const MAX_DEPTH = 6;
const MAX_FILES = 1000;
const MAX_BYTES = 5 * 1024 * 1024;

interface Cached {
  mtime: number;
  size: number;
  /** Absent for an XML file that isn't a build. */
  build?: PobBuild;
}

export class PobFiles {
  private readonly cache = new Map<string, Cached>();
  private readonly buildPaths = new Map<string, string>();

  /** The build folder of a PoB folder: `Builds`, unless its Settings.xml says the player moved it. */
  private async buildFolder(root: string): Promise<string> {
    try {
      const settings = parseXml(await readFile(path.join(root, "Settings.xml"), "utf8"));
      // Only this attribute is looked at: the file also holds the player's PoB sign-in, which is none of our business.
      if (settings) this.buildPaths.set(root, element(settings, "Misc")?.attrib.buildPath ?? "");
    } catch {
      this.buildPaths.delete(root);
    }
    const moved = this.buildPaths.get(root);
    return moved ? path.resolve(root, moved) : path.join(root, "Builds");
  }

  private async list(folder: string, depth: number, out: string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      const full = path.join(folder, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH) await this.list(full, depth + 1, out);
      } else if (e.name.toLowerCase().endsWith(".xml")) out.push(full);
    }
  }

  /** One file, parsed again only when it has changed. One that can't be read now keeps what was read before and is tried again next time. */
  private async read(file: string): Promise<Cached | undefined> {
    const before = this.cache.get(file);
    try {
      const { mtimeMs, size } = await stat(file);
      if (size > MAX_BYTES) return undefined;
      if (before && before.mtime === mtimeMs && before.size === size) return before;
      const xml = await readFile(file, "utf8");
      const build = readBuild(xml);
      // Cut short or empty: PoB is saving it.
      if (!build && !parseXml(xml)) return before;
      const entry: Cached = { mtime: mtimeMs, size, ...(build ? { build } : {}) };
      this.cache.set(file, entry);
      return entry;
    } catch {
      return before;
    }
  }

  /** Every build in these PoB folders. A folder that isn't there has none. */
  async find(roots: readonly string[]): Promise<FoundBuild[]> {
    const out: FoundBuild[] = [];
    const seen = new Set<string>();
    for (const root of roots) {
      const folder = await this.buildFolder(root);
      const files: string[] = [];
      await this.list(folder, 0, files);
      for (const file of files) {
        if (seen.has(file.toLowerCase())) continue;
        seen.add(file.toLowerCase());
        const entry = await this.read(file);
        if (entry?.build) out.push({ key: file, name: path.relative(folder, file).replace(/\\/g, "/").replace(/\.xml$/i, ""), pasted: false, savedAt: entry.mtime, build: entry.build });
      }
    }
    return out;
  }
}
