// The unique items of Path of Building for Path of Exile 2 (MIT licence, copyright (c) 2016 David Gowor; the item data is (c) Grinding Gear Games; see
// THIRD_PARTY_NOTICES.md), used only for each unique's base, source and modifier text (decision 0022). The export has the names of the uniques and
// nothing about what they do. The files (src/Data/Uniques/*.lua) are text in a fixed shape, read here as text: nothing is executed.
//
// A unique is a block between [[ and ]]:
//   Name
//   Base type
//   Version: Pre 1.0.0          (versions, oldest first; the last, "Current", is the live one)
//   League: Dawn of the Hunt    or   Source: Drops from ...
//   Variant: Name               (choices of one item: a jewel's ring size)
//   Implicits: 1                (the first N lines after the header are implicit modifiers)
//   {version:1,2}{tags:a,b}(120-160)% increased Armour
// A line with no {version} tag is in every version; {variant:n} lines belong to variant n.

export const POB_UNIQUES_BASE = "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/Data/Uniques";
// Path of Building renames and splits these files now and then (on 2026-12-24 shield.lua became buckler, crestshield, targe and towershield).
// A file that isn't there is skipped and named in the note, so one rename doesn't cost every unique its text; old names stay listed for a while.
export const POB_UNIQUE_FILES = [
  "amulet", "axe", "belt", "body", "boots", "bow", "buckler", "claw", "crestshield", "crossbow", "dagger", "flail", "flask", "focus", "gloves", "helmet",
  "jewel", "mace", "quarterstaff", "quiver", "ring", "sceptre", "shield", "spear", "staff", "sword", "talisman", "targe", "towershield", "traptool", "wand",
];

export interface PobUnique {
  name: string;
  base: string;
  /** "League: Rise of the Abyssal" and "Source: Drops from ..." lines, as written. */
  source: string[];
  /** The live version's implicit modifiers, then explicit ones, tags stripped, ranges kept: "(120-160)% increased Armour". */
  implicits: string[];
  mods: string[];
  /** The versions the block lists (oldest first), and the live one. */
  versions: string[];
  /** Variants (a jewel's ring size): their names. Lines that belong to one end with " [Variant name]". */
  variants: string[];
  /** The file it came from ("body"). */
  file: string;
}

const HEADER = /^(Version|League|Source|Variant|Implicits|Limited to|Radius|Sockets|LevelReq|Requires Level|Selected Variant Group|Selected Variant|Has Alt Variant(?: Two| Three)?|Selected Alt Variant(?: Two| Three)?|Selected Version|Base Type Id|Left ring slot|Right ring slot|Allow Duplicate Variants|Crafted|Prefix|Suffix|Upgrade|Corrupted|Fractured|Influence)\b/;

/** One block's text (without the [[ ]]) as a unique, or undefined when it isn't one. */
export function parseUniqueBlock(block: string, file: string): PobUnique | undefined {
  const lines = block.split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  if (lines.length < 3) return undefined;
  const name = lines[0]!.trim();
  const base = lines[1]!.trim();
  if (!name || !base || /^\{/.test(name)) return undefined;
  const versions: string[] = [];
  const variants: string[] = [];
  const source: string[] = [];
  let implicitCount = 0;
  let i = 2;
  for (; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith("{") || !HEADER.test(l) || !l.includes(":")) {
      // "Implicits: N" is the last header key in practice; anything else that isn't a header starts the modifiers.
      if (!/^Implicits:/.test(l)) break;
    }
    const [key, ...rest] = l.split(":");
    const value = rest.join(":").trim();
    if (key === "Version") versions.push(value);
    else if (key === "Variant") variants.push(value);
    else if (key === "League" || key === "Source") source.push(`${key}: ${value}`);
    else if (key === "Implicits") implicitCount = Number(value) || 0;
  }
  const current = versions.length;
  const out: { implicits: string[]; mods: string[] } = { implicits: [], mods: [] };
  let n = 0;
  for (; i < lines.length; i++) {
    let text = lines[i]!;
    if (!text.trim()) continue;
    const vers: number[] | undefined = (() => {
      const m = /\{version:([\d,\s]+)\}/.exec(text);
      return m ? m[1]!.split(",").map((x) => Number(x.trim())) : undefined;
    })();
    const variant = (() => {
      const m = /\{variant:([\d,\s]+)\}/.exec(text);
      return m ? m[1]!.split(",").map((x) => Number(x.trim())) : undefined;
    })();
    text = text.replace(/\{[^}]*\}/g, "").trim();
    // The implicit lines are the first N of the block, counted before a version drops any of them.
    const implicit = n < implicitCount;
    n++;
    if (!text) continue;
    if (current > 0 && vers && !vers.includes(current)) continue;
    const label = variant ? ` [${variant.map((v) => variants[v - 1] ?? `variant ${v}`).join(", ")}]` : "";
    (implicit ? out.implicits : out.mods).push(`${text}${label}`);
  }
  const clean = (s: string): string => s.replace(/\b(?:unique|normal|area|monster)\{([^}]*)\}/g, "$1");
  return { name, base, source: source.map(clean), implicits: out.implicits, mods: out.mods, versions, variants, file };
}

/** Every unique in a file's text. */
export function parseUniquesFile(text: string, file: string): PobUnique[] {
  const out: PobUnique[] = [];
  for (const m of text.matchAll(/\[\[\r?\n([\s\S]*?)\r?\n\]\]/g)) {
    const u = parseUniqueBlock(m[1]!, file);
    if (u) out.push(u);
  }
  return out;
}

/** The tree version Path of Building calls the latest ("1_0"), from its GameVersions.lua, read as text. */
export function latestPobVersion(gameVersionsLua: string): string | undefined {
  const list = /treeVersionList\s*=\s*\{([^}]*)\}/.exec(gameVersionsLua)?.[1];
  const all = [...(list ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  return all.at(-1);
}

/** Downloads and reads the uniques. Never throws: on failure the list is empty and the note says why. */
export async function downloadPobUniques(gameVersion: string, headers: Record<string, string>): Promise<{ uniques: PobUnique[]; note?: string; latest?: string }> {
  try {
    const missing: string[] = [];
    const files = await Promise.all(
      POB_UNIQUE_FILES.map(async (f) => {
        const res = await fetch(`${POB_UNIQUES_BASE}/${f}.lua`, { headers });
        if (res.status === 404) {
          missing.push(`${f}.lua`);
          return [];
        }
        if (!res.ok) throw new Error(`${f}.lua ${res.status}`);
        return parseUniquesFile(await res.text(), f);
      }),
    );
    const uniques = files.flat();
    if (uniques.length < 300) throw new Error(`only ${uniques.length} uniques${missing.length ? ` (not found: ${missing.join(", ")})` : ""}`);
    const gv = await fetch("https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/GameVersions.lua", { headers });
    const latest = gv.ok ? latestPobVersion(await gv.text()) : undefined;
    const want = /^(\d+)\.(\d+)/.exec(gameVersion.trim());
    const folder = want ? `${want[1]}_${want[2]}` : undefined;
    const notes = [
      ...(latest && folder && latest !== folder ? [`Path of Building's latest version is ${latest}, the game is ${gameVersion}: unique modifiers may be out of date`] : []),
      ...(missing.length ? [`not found and skipped: ${missing.sort().join(", ")}`] : []),
    ];
    return { uniques, latest, ...(notes.length ? { note: notes.join(". ") } : {}) };
  } catch (err) {
    return { uniques: [], note: `Path of Building's uniques could not be used: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Roll ranges of a modifier line, for pricing an unidentified unique by roll: "(120-160)% increased Armour" gives the template with "#" for each
 * range and the [min, max] of each. A line with no range has none. Lines in a PoE2 unique write a range as (a-b) or (a-b) to (c-d).
 */
export function rollRanges(line: string): { template: string; ranges: Array<[number, number]> } {
  const ranges: Array<[number, number]> = [];
  const template = line.replace(/\(\s*(-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)\s*\)/g, (_m, a: string, b: string) => {
    ranges.push([Number(a), Number(b)]);
    return "#";
  });
  return { template, ranges };
}
