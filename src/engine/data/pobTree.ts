import { cleanText } from "./build";
import { parseLuaData, type LuaTable, type LuaValue } from "./luaData";

// The passive tree of Path of Building (MIT licence, copyright (c) 2016 David Gowor; see THIRD_PARTY_NOTICES.md), used only for
// the effect text of passives and whether a passive is Oracle only (decision 0022). The export says which passives exist.
// The file is Lua used as data; luaData.ts reads it without running anything.

export const POB_TREE_BASE = "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/TreeData";

export interface PobNode {
  /** The effect lines joined with "; ", as the game words them. Empty when the tree has none for this passive. */
  text: string;
  /** Needs the Oracle ascendancy's The Unseen Path (an `unlockConstraint` naming the Oracle). */
  oracle: boolean;
}

export interface PobTree {
  /** The folder of the tree it came from, such as "1_0". */
  version: string;
  /** By the passive's id, which is the export's `id`. */
  nodes: Record<string, PobNode>;
  /** The effect text of a choice's picks, by the pick's hash in the export (`effectId` here). The tree has no node of its own for them. */
  options?: Record<string, string>;
}

/** The tree folder for a game version: "1.0.0.4" -> "1_0" (a tree is made per major and minor version). */
export function pobFolderFor(gameVersion: string): string | undefined {
  const m = /^(\d+)\.(\d+)(?:\.|$)/.exec(gameVersion.trim());
  return m ? `${m[1]}_${m[2]}` : undefined;
}

const asTable = (v: LuaValue | undefined): LuaTable | undefined => (v && typeof v === "object" ? v : undefined);

const lines = (stats: LuaValue | undefined): string[] =>
  Object.keys(asTable(stats) ?? {})
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => asTable(stats)![k])
    .filter((v): v is string => typeof v === "string")
    .map((l) => cleanText(l).replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim())
    .filter(Boolean);

/**
 * The effect text of a passive node. A node that is a choice (an ascendancy passive with `options` and no stats of its own) gets
 * its options listed, so the text says what each choice does. Class variants of a node that has its own stats are ignored.
 */
function nodeText(node: LuaTable): string {
  const own = lines(node.stats);
  if (own.length) return own.join("; ");
  const options = asTable(node.options);
  if (!options) return "";
  const parts = Object.keys(options)
    .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
    .map((k) => {
      const o = asTable(options[k]);
      const text = lines(o?.stats).join("; ");
      return o && typeof o.name === "string" && text ? `${o.name}: ${text}` : "";
    })
    .filter(Boolean);
  return parts.length ? `Choose one of: ${parts.join(" / ")}` : "";
}

/** The tree's passives by id. Throws when the file isn't the shape expected (no `nodes`), so the build falls back. */
export function readPobTree(lua: string, version: string): PobTree {
  const root = asTable(parseLuaData(lua));
  const nodes = asTable(root?.nodes);
  if (!nodes) throw new Error("Path of Building tree has no nodes");
  const out: Record<string, PobNode> = {};
  const options: Record<string, string> = {};
  for (const n of Object.values(nodes)) {
    const node = asTable(n);
    for (const v of Object.values(asTable(node?.options) ?? {})) {
      const option = asTable(v);
      const text = lines(option?.stats).join("; ");
      if (typeof option?.effectId === "number" && text) options[String(option.effectId)] = text;
    }
    if (!node || typeof node.stringId !== "string") continue;
    const lock = asTable(node.unlockConstraint);
    out[node.stringId] = { text: nodeText(node), oracle: lock?.ascendancy === "Oracle" };
  }
  if (Object.keys(out).length < 500) throw new Error(`Path of Building tree has only ${Object.keys(out).length} passives`);
  return { version, nodes: out, options };
}

const nums = (text: string): number[] => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/**
 * Whether the tree's wording agrees with the export's numbers. Only the export's percentage stats ("..._+%", "..._-%") are
 * compared, since those are shown as written; other stats are scaled or hidden. Text with no numbers can't disagree.
 */
export function pobAgrees(text: string, stats: Record<string, number>): boolean {
  const shown = nums(text);
  if (!shown.length) return true;
  return Object.entries(stats).every(([id, v]) => !/[+-]%$/.test(id) || Math.abs(v) < 1 || shown.includes(Math.abs(v)));
}

/** Downloads and reads the tree for a game version. Never throws: on any failure the tree is undefined and the note says why. */
export async function downloadPobTree(gameVersion: string, headers: Record<string, string>): Promise<{ tree?: PobTree; note?: string }> {
  const folder = pobFolderFor(gameVersion);
  if (!folder) return { note: `no tree folder for game version "${gameVersion}"` };
  try {
    const res = await fetch(`${POB_TREE_BASE}/${folder}/tree.lua`, { headers });
    if (!res.ok) return { note: `Path of Building has no tree ${folder} (${res.status})` };
    return { tree: readPobTree(await res.text(), folder) };
  } catch (err) {
    return { note: `Path of Building tree ${folder} could not be used: ${err instanceof Error ? err.message : String(err)}` };
  }
}
