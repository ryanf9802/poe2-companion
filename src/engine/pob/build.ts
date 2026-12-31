import { element, elements, parseXml, type XmlNode } from "./xml";

// What we take from a build saved by Path of Building for PoE2 (decision 0036). The shapes are those of its own save code:
// src/Modules/Build.lua and the Save functions of ItemsTab, SkillsTab, TreeTab and PassiveSpec.

export interface PobGem {
  name: string;
  level: number;
  support: boolean;
}

export interface PobSkill {
  gems: PobGem[];
  /** The group chosen as the build's main skill. */
  main: boolean;
}

export interface PobItem {
  rarity: string;
  /** The item's own name (rare and unique items); absent for others, whose `base` is the whole name. */
  title?: string;
  base: string;
  /** Modifier lines, with PoB's tags removed. */
  mods: string[];
}

export interface PobGear {
  slot: string;
  item: PobItem;
}

export interface PobBuild {
  className: string;
  ascendancy: string;
  level: number;
  skills: PobSkill[];
  gear: PobGear[];
  jewels: PobItem[];
  /** The allocated passives' ids in the tree, which are the game export's `hash`. */
  nodes: number[];
}

const named = (v: string | undefined): string => (v && v !== "None" ? v : "");
const active = (node: XmlNode | undefined, list: string, key: string): XmlNode | undefined => {
  const all = elements(node, list);
  return all.find((s) => s.attrib.id === node!.attrib[key]) ?? all[0];
};

function skills(build: XmlNode, node: XmlNode | undefined): PobSkill[] {
  // Builds saved before skill sets existed have their groups directly under <Skills>.
  const set = active(node, "SkillSet", "activeSkillSet") ?? node;
  const main = Number(build.attrib.mainSocketGroup) || 1;
  return elements(set, "Skill")
    .filter((s) => s.attrib.removed !== "true")
    .map((s, i) => ({
      enabled: s.attrib.enabled !== "false",
      main: i + 1 === main,
      gems: elements(s, "Gem")
        .filter((g) => g.attrib.enabled !== "false" && g.attrib.nameSpec)
        .map((g) => ({
          name: g.attrib.nameSpec!,
          level: Number(g.attrib.level) || 1,
          support: /\/Support/.test(g.attrib.gemId ?? "") || /^Support/.test(g.attrib.skillId ?? ""),
        })),
    }))
    .filter((s) => s.enabled && s.gems.length)
    .map(({ gems, main: isMain }) => ({ gems, main: isMain }));
}

/** The text PoB keeps for an item: rarity, name, a few properties, "Implicits: N", then the modifier lines. */
export function readItem(raw: string): PobItem | undefined {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rarity = /^Rarity:\s*(\w+)/.exec(lines[0] ?? "")?.[1]?.toUpperCase();
  if (!rarity || !lines[1]) return undefined;
  const titled = (rarity === "RARE" || rarity === "UNIQUE" || rarity === "RELIC") && !!lines[2] && !lines[2].includes(":");
  const from = lines.findIndex((l) => /^Implicits: \d+$/.test(l));
  const mods = (from < 0 ? [] : lines.slice(from + 1))
    .filter((l) => !l.includes("{disabled}") && !/^(Corrupted|Twice Corrupted|Mirrored|Sanctified)$/.test(l))
    .map((l) => l.replace(/\{[^}]*\}/g, "").trim())
    .filter(Boolean);
  return { rarity, ...(titled ? { title: lines[1], base: lines[2]! } : { base: lines[1] }), mods };
}

/** Read a build's XML. Undefined for anything else, including a file PoB is half way through writing. */
export function readBuild(xml: string): PobBuild | undefined {
  const root = parseXml(xml);
  const build = root?.elem === "PathOfBuilding2" ? element(root, "Build") : undefined;
  if (!root || !build) return undefined;

  const itemsNode = element(root, "Items");
  const items = new Map<string, PobItem>();
  for (const i of elements(itemsNode, "Item")) {
    const item = readItem(i.children.filter((c): c is string => typeof c === "string").join("\n"));
    if (item && i.attrib.id) items.set(i.attrib.id, item);
  }
  const itemSet = active(itemsNode, "ItemSet", "activeItemSet");
  // Older files have their slots directly under <Items>.
  const gear = elements(itemSet ?? itemsNode, "Slot").flatMap((s) => {
    const item = items.get(s.attrib.itemId ?? "");
    return item && s.attrib.name ? [{ slot: s.attrib.name, item }] : [];
  });

  const tree = element(root, "Tree");
  const specs = elements(tree, "Spec");
  const spec = specs[(Number(tree?.attrib.activeSpec) || 1) - 1] ?? specs[0];
  return {
    className: named(build.attrib.className),
    ascendancy: named(build.attrib.ascendClassName),
    level: Number(build.attrib.level) || 1,
    skills: skills(build, element(root, "Skills")),
    gear,
    jewels: elements(element(spec, "Sockets"), "Socket").flatMap((s) => items.get(s.attrib.itemId ?? "") ?? []),
    nodes: (spec?.attrib.nodes ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0),
  };
}
