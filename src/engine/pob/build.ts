import { element, elements, parseXml, textOf, type XmlNode } from "./xml";

// A build saved by Path of Building for PoE2, as a model of the whole file (decision 0036). The shapes are those of its own save
// code: src/Modules/Build.lua and the Save functions of ItemsTab, SkillsTab, TreeTab, PassiveSpec and ConfigTab. What we don't
// model stays reachable in `root`, the file as parsed, so nothing is thrown away.

export interface PobStat {
  stat: string;
  /** As saved. */
  value: string;
}

export interface PobGem {
  name: string;
  level: number;
  quality: number;
  support: boolean;
  enabled: boolean;
  skillId: string;
  gemId: string;
}

export interface PobSkill {
  gems: PobGem[];
  /** The group chosen as the build's main skill. */
  main: boolean;
  enabled: boolean;
  /** Which of the group's active skills PoB shows numbers for, from 1. */
  mainActive: number;
  /** The gear slot the group sits in or comes from. */
  slot?: string;
  /** "Item:<id>:<name>", "Tree:<node>", "Default Attack", "Thorns", "Explode"; absent for gems the player socketed. */
  source?: string;
  label?: string;
  includeInFullDps: boolean;
}

export interface PobItem {
  id: string;
  rarity: string;
  /** The item's own name (rare and unique items); absent for others, whose `base` is the whole name. */
  title?: string;
  base: string;
  /** Every line PoB saved, as saved: properties, runes, "Implicits: N", modifiers with their tags, flags. */
  lines: string[];
  /** How far up its range each ranged modifier rolled, by the modifier's place among them (0 to 1). */
  modRanges: Record<string, number>;
}

export interface PobSpec {
  title?: string;
  treeVersion: string;
  /** The allocated passives' ids in the tree, which are the game export's `hash`. */
  nodes: number[];
  weaponSets: Array<{ set: string; nodes: number[] }>;
  jewels: Array<{ nodeId: number; itemId: string }>;
  /** Which attribute each "+5 to any attribute" passive was made into. */
  attributes: { strength: number[]; dexterity: number[]; intelligence: number[] };
  /** Passives switched to another version (a choice's pick). */
  variants: Array<{ nodeId: number; effectId: number }>;
  masteries?: string;
}

export interface PobNamed {
  title: string;
  active: boolean;
}

export interface PobBuild {
  /** The file as parsed. */
  root: XmlNode;
  className: string;
  ascendancy: string;
  level: number;
  /** Every number PoB computed, for the main skill with the build's config, as of the save. */
  stats: PobStat[];
  minionStats: PobStat[];
  fullDpsSkills: Array<Record<string, string>>;
  /** The groups of the active skill set. */
  skills: PobSkill[];
  skillSets: PobNamed[];
  items: PobItem[];
  /** What the active item set wears. */
  gear: Array<{ slot: string; item: PobItem }>;
  /** Runes and soul cores put in the set's item slots. */
  runes: Array<{ slot: string; name: string }>;
  itemSets: Array<PobNamed & { slots: Array<{ slot: string; itemId: string }> }>;
  /** The active passive tree. */
  spec: PobSpec | undefined;
  specs: PobNamed[];
  /** The active config set's inputs. PoB saves only those that differ from its default. */
  config: Array<{ name: string; value: string }>;
  customModifiers: string[];
  configSets: PobNamed[];
  notes: string;
}

const named = (v: string | undefined): string => (v && v !== "None" && v !== "nil" ? v : "");
const numbers = (v: string | undefined): number[] => (v ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
/** Colour codes PoB writes into text it shows: ^7, ^x33FF77. */
export const plainText = (text: string): string => text.replace(/\^x[0-9a-fA-F]{6}|\^\d/g, "");

/** The one of a list of sets the parent names as active (by id), else the first; and all of them by name. */
function sets(node: XmlNode | undefined, elem: string, key: string): { active: XmlNode | undefined; list: PobNamed[] } {
  const all = elements(node, elem);
  const active = all.find((s) => s.attrib.id === node!.attrib[key]) ?? all[0];
  return { active, list: all.map((s, i) => ({ title: s.attrib.title && s.attrib.title !== "nil" ? plainText(s.attrib.title) : `Set ${i + 1}`, active: s === active })) };
}

function skillGroups(build: XmlNode, from: XmlNode | undefined): PobSkill[] {
  const main = Number(build.attrib.mainSocketGroup) || 1;
  return elements(from, "Skill")
    .filter((s) => s.attrib.removed !== "true")
    .map((s, i) => ({
      main: i + 1 === main,
      enabled: s.attrib.enabled !== "false",
      mainActive: Number(s.attrib.mainActiveSkill) || 1,
      includeInFullDps: s.attrib.includeInFullDPS === "true",
      ...(named(s.attrib.slot) ? { slot: s.attrib.slot! } : {}),
      ...(named(s.attrib.source) ? { source: s.attrib.source! } : {}),
      ...(s.attrib.label ? { label: plainText(s.attrib.label) } : {}),
      gems: elements(s, "Gem")
        .filter((g) => g.attrib.nameSpec)
        .map((g) => ({
          name: g.attrib.nameSpec!,
          level: Number(g.attrib.level) || 1,
          quality: Number(g.attrib.quality) || 0,
          enabled: g.attrib.enabled !== "false",
          skillId: g.attrib.skillId ?? "",
          gemId: g.attrib.gemId ?? "",
          support: /\/Support/.test(g.attrib.gemId ?? "") || /^Support/.test(g.attrib.skillId ?? ""),
        })),
    }))
    .filter((s) => s.gems.length);
}

/** The text PoB keeps for an item: rarity, name, properties, "Implicits: N", then the modifier lines. */
export function readItem(raw: string, id = "", modRanges: Record<string, number> = {}): PobItem | undefined {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rarity = /^Rarity:\s*(\w+)/.exec(lines[0] ?? "")?.[1]?.toUpperCase();
  if (!rarity || !lines[1]) return undefined;
  const titled = (rarity === "RARE" || rarity === "UNIQUE" || rarity === "RELIC") && !!lines[2] && !lines[2].includes(":");
  return { id, rarity, ...(titled ? { title: lines[1], base: lines[2]! } : { base: lines[1] }), lines, modRanges };
}

export const itemName = (i: PobItem): string => (i.title ? `${i.title}, ${i.base}` : i.base);

function readSpec(spec: XmlNode): PobSpec {
  const overrides = element(spec, "Overrides");
  const attributes = element(overrides, "AttributeOverride");
  return {
    ...(named(spec.attrib.title) ? { title: plainText(spec.attrib.title!) } : {}),
    treeVersion: spec.attrib.treeVersion ?? "",
    nodes: numbers(spec.attrib.nodes),
    weaponSets: elements(spec)
      .filter((c) => /^WeaponSet\d+$/.test(c.elem))
      .map((c) => ({ set: c.elem.slice("WeaponSet".length), nodes: numbers(c.attrib.nodes) })),
    jewels: elements(element(spec, "Sockets"), "Socket").flatMap((s) => (s.attrib.itemId && s.attrib.itemId !== "0" ? [{ nodeId: Number(s.attrib.nodeId), itemId: s.attrib.itemId }] : [])),
    attributes: { strength: numbers(attributes?.attrib.strNodes), dexterity: numbers(attributes?.attrib.dexNodes), intelligence: numbers(attributes?.attrib.intNodes) },
    variants: [...elements(overrides, "VariantOverride"), ...elements(attributes, "VariantOverride")].map((v) => ({ nodeId: Number(v.attrib.nodeId), effectId: Number(v.attrib.effectId) })),
    ...(spec.attrib.masteryEffects ? { masteries: spec.attrib.masteryEffects } : {}),
  };
}

/** Read a build's XML. Undefined for anything else, including a file PoB is half way through writing. */
export function readBuild(xml: string): PobBuild | undefined {
  const root = parseXml(xml);
  const build = root?.elem === "PathOfBuilding2" ? element(root, "Build") : undefined;
  if (!root || !build) return undefined;

  const skillsNode = element(root, "Skills");
  const skillSets = sets(skillsNode, "SkillSet", "activeSkillSet");

  const itemsNode = element(root, "Items");
  const items = elements(itemsNode, "Item").flatMap((i) => {
    const ranges = Object.fromEntries(elements(i, "ModRange").map((r) => [r.attrib.id ?? "", Number(r.attrib.range)]));
    return readItem(textOf(i), i.attrib.id ?? "", ranges) ?? [];
  });
  const itemSets = sets(itemsNode, "ItemSet", "activeItemSet");
  // Older files have their slots and groups directly under <Items> and <Skills>.
  const slots = itemSets.active ?? itemsNode;
  const gear = elements(slots, "Slot").flatMap((s) => {
    const item = items.find((i) => i.id === s.attrib.itemId);
    return item && s.attrib.name ? [{ slot: s.attrib.name, item }] : [];
  });

  const tree = element(root, "Tree");
  const specNodes = elements(tree, "Spec");
  const active = specNodes[(Number(tree?.attrib.activeSpec) || 1) - 1] ?? specNodes[0];

  const configNode = element(root, "Config");
  const configSets = sets(configNode, "ConfigSet", "activeConfigSet");
  const config = configSets.active ?? configNode;

  return {
    root,
    className: named(build.attrib.className),
    ascendancy: named(build.attrib.ascendClassName),
    level: Number(build.attrib.level) || 1,
    stats: elements(build, "PlayerStat").map((s) => ({ stat: s.attrib.stat ?? "", value: s.attrib.value ?? "" })).filter((s) => s.stat),
    minionStats: elements(build, "MinionStat").map((s) => ({ stat: s.attrib.stat ?? "", value: s.attrib.value ?? "" })).filter((s) => s.stat),
    fullDpsSkills: elements(build, "FullDPSSkill").map((s) => s.attrib),
    skills: skillGroups(build, skillSets.active ?? skillsNode),
    skillSets: skillSets.list,
    items,
    gear,
    runes: elements(slots, "RuneSlot").flatMap((r) => (named(r.attrib.runeName) && r.attrib.slotName ? [{ slot: r.attrib.slotName, name: r.attrib.runeName! }] : [])),
    itemSets: elements(itemsNode, "ItemSet").map((set, i) => ({
      ...itemSets.list[i]!,
      slots: elements(set, "Slot").flatMap((s) => (s.attrib.name && s.attrib.itemId && s.attrib.itemId !== "0" ? [{ slot: s.attrib.name, itemId: s.attrib.itemId }] : [])),
    })),
    spec: active && readSpec(active),
    specs: specNodes.map((s, i) => ({ title: named(s.attrib.title) ? plainText(s.attrib.title!) : `Tree ${i + 1}`, active: s === active })),
    config: elements(config, "Input").map((i) => ({ name: i.attrib.name ?? "", value: i.attrib.number ?? i.attrib.string ?? i.attrib.boolean ?? "" })),
    customModifiers: elements(config, "CustomModifierBlock").filter((b) => b.attrib.enabled !== "false").map((b) => plainText(textOf(b))).filter((t) => t.trim()),
    configSets: configSets.list,
    notes: plainText(textOf(element(root, "Notes") ?? { elem: "Notes", attrib: {}, children: [] })).trim(),
  };
}
