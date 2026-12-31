import { adjacency, type RawTree, type RawTreeNode, type StoredNode, type StoredTree, UNNAMED } from "./trees";
import type { Row } from "./tables";

// The tables built from the passive tree and the atlas tree files, and from the items' descriptions (decision 0022). The shapes here are the
// parts of the export's files the build reads.

export interface RawAtlasNode extends RawTreeNode {
  stat_text?: string[];
  stats?: Record<string, number>;
}

export interface RawAtlas {
  passives: Record<string, RawAtlasNode>;
  groups: RawTree["groups"];
  roots: number[];
}

/**
 * Which passives are the options of a choice (Traditions of Combat offers Vaal, Maraketh and Karui Artefacts; Lessons in War offers twelve
 * notables). The export flags only three of them, so a notable or small passive of the same ascendancy whose id names a choice and which hangs
 * off the choice alone counts too. The picks a passive lists as its `variants` (the warbands of Lessons in War, Strength or
 * Dexterity on an Attribute passive) are its options too. Returns option hash -> choice hash.
 */
export function choiceOptions(tree: RawTree): Map<number, number> {
  const adj = adjacency(tree);
  const out = new Map<number, number>();
  const node = (h: number): RawTreeNode | undefined => tree.passives[String(h)];
  for (const p of Object.values(tree.passives)) {
    if (!p.name || !p.ascendancy || !(p.is_multiple_choice || /StyleSelection|ThreeWeaponSets/.test(p.id ?? ""))) continue;
    for (const h of adj.get(p.hash) ?? []) {
      const o = node(h);
      if (!o?.name || o.ascendancy !== p.ascendancy || o.is_multiple_choice || /StyleSelection|ThreeWeaponSets/.test(o.id ?? "")) continue;
      const alone = (adj.get(h)?.size ?? 0) === 1;
      if (o.is_multiple_choice_option || (/Choice\d/.test(o.id ?? "") && /Notable/.test(o.id ?? "") && alone)) out.set(h, p.hash);
    }
  }
  for (const p of Object.values(tree.passives)) {
    for (const h of p.variants ?? []) if (node(h)?.name) out.set(h, p.hash);
  }
  return out;
}

/** "Select between Pack Size, Effectiveness or Rarity" -> the three names. Empty for any other text. */
export function optionsFromText(text: string): string[] {
  const m = /^Select between (.+)$/i.exec(text.trim());
  return m ? m[1]!.split(/,\s*(?:or\s+)?|\s+or\s+/).map((s) => s.trim()).filter(Boolean) : [];
}

/** The tree as stored: a node per named passive (and the unnamed connecting ones), with its connections. */
export function storeTree(tree: RawTree, kindOf: (p: RawTreeNode) => string, areaOf: (p: RawTreeNode) => string, oracle: (p: RawTreeNode) => boolean, roots: Array<{ hash: number; name: string }>, free: (p: RawTreeNode) => boolean = () => false): StoredTree {
  const adj = adjacency(tree);
  const nodes: StoredNode[] = [];
  for (const p of Object.values(tree.passives)) {
    if (!adj.has(p.hash)) continue;
    nodes.push([p.hash, (p.name ?? "").trim() || UNNAMED, kindOf(p), areaOf(p), oracle(p) ? 1 : 0, [...adj.get(p.hash)!], free(p) ? 1 : 0]);
  }
  return { roots, nodes };
}

/** The classes' names for the tree's start nodes: a start node is next to its classes' ascendancy start nodes. */
export function rootNames(tree: RawTree, classOfAscendancy: (ascendancyId: string) => string | undefined): Array<{ hash: number; name: string; classes?: string[] }> {
  const adj = adjacency(tree);
  return tree.roots.map((hash) => {
    const own = tree.passives[String(hash)]?.name ?? String(hash);
    // Two classes start at each of the six starts: every class whose ascendancy starts hang off this one is listed.
    const classes: string[] = [];
    for (const h of adj.get(hash) ?? []) {
      const n = tree.passives[String(h)];
      const cls = n?.is_ascendancy_starting_node && n.ascendancy ? classOfAscendancy(n.ascendancy) : undefined;
      if (cls && !classes.includes(cls)) classes.push(cls);
    }
    return { hash, name: classes[0] ?? own.charAt(0) + own.slice(1).toLowerCase(), ...(classes.length ? { classes } : {}) };
  });
}

export const rowName = (r: Row): string => String(r.name);
