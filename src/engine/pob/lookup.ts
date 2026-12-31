import { itemName, plainText, type PobItem, type PobSkill } from "./build";
import { buildTitle } from "./card";
import { ageText, mainSkill, namedGroups, num, originOf, resistancePenalty, slotName, type BuildData, type Passive } from "./describe";
import type { Choice } from "./select";
import { composeXml, elements } from "./xml";

// What the build tool answers, section by section (decision 0036). Plain and compact.

export const SECTIONS = ["stats", "skills", "items", "passives", "config", "notes", "raw"] as const;
export type Section = (typeof SECTIONS)[number];

export const NO_BUILD =
  "There is no Path of Building build to read. Tell the player how to add one: Settings in poe2c, \"Path of Building\", follow the steps (install it, import the character, save with Ctrl+S) or paste a PoB code there.";

const MAX_RESULT = 12_000;

/** Sections of the file that hold account details, never shown. */
const PRIVATE = new Set(["Import"]);

const has = (text: string, filter: string): boolean => text.toLowerCase().includes(filter.toLowerCase());

function stats(choice: Choice, filter: string): string[] {
  const b = choice.found.build;
  const rows = [
    ...b.stats.map((s) => `${s.stat}: ${num(s.value, 2)}`),
    ...b.minionStats.map((s) => `Minion ${s.stat}: ${num(s.value, 2)}`),
    ...b.fullDpsSkills.map((s) => `Full DPS part ${s.stat}: ${num(s.value ?? "", 1)}`),
  ].filter((r) => !filter || has(r.split(":")[0]!.replace(/\s/g, ""), filter.replace(/\s/g, "")));
  if (!b.stats.length) return ["PoB saved no calculated numbers with this build."];
  if (!rows.length) return [`No saved number's name contains "${filter}". PoB saved: ${b.stats.map((s) => s.stat).join(", ")}.`];
  return [`PoB's own calculation for ${mainSkill(b) ?? "the main skill"} with the build's config, as of the save. A stat PoB didn't save is zero or doesn't apply.`, ...rows];
}

function skills(choice: Choice, data: BuildData, filter: string): string[] {
  const b = choice.found.build;
  const describe = (s: PobSkill): string => {
    const actives = s.gems.filter((g) => !g.support);
    const supports = s.gems.filter((g) => g.support);
    const active = actives.map((g) => {
      const { granted } = originOf(b, s, g, data);
      return granted ? `${g.name} (${granted}; not a gem, no gem level to raise${g.enabled ? "" : "; off"})` : `${g.name} (gem level ${g.level}, quality ${g.quality}%${g.enabled ? "" : "; off"})`;
    });
    const flags = [s.main ? "main skill" : "", s.enabled ? "" : "group switched off", s.includeInFullDps ? "in full DPS" : "", s.label ? `labelled "${s.label}"` : ""].filter(Boolean);
    return `- ${active.join(" + ") || "no active skill"}${flags.length ? ` [${flags.join(", ")}]` : ""}: ${supports.length ? `supports ${supports.map((g) => `${g.name}${g.enabled ? "" : " (off)"}`).join(", ")}` : "no supports"}`;
  };
  const named = namedGroups(b, data);
  const wanted = (filter ? b.skills.filter((s) => s.gems.some((g) => has(g.name, filter))) : named).sort((x, y) => Number(y.main) - Number(x.main));
  if (filter && !wanted.length) return [`No skill or support in the build matches "${filter}". Its skills: ${[...new Set(b.skills.flatMap((s) => s.gems.map((g) => g.name)))].join(", ")}.`];
  const bare = filter ? [] : b.skills.filter((s) => !named.includes(s)).map((s) => s.gems[0]!.name);
  return [...wanted.map(describe), ...(bare.length ? [`Default weapon attacks with nothing socketed (not gems): ${[...new Set(bare)].join(", ")}.`] : [])];
}

const TAGS: Record<string, string> = { rune: "rune", enchant: "enchant", crafted: "crafted", desecrated: "desecrated", fractured: "fractured", custom: "added by hand", mutated: "mutated" };
/** PoB's bookkeeping, and the item's id on GGG's servers. */
const HIDDEN_LINE = /^(Rarity|Unique ID|Crafted|Prefix|Suffix|Variant|Selected [\w ]*Variant[\w ]*|Has Alt Variant[\w ]*|Allow Duplicate Variants|Implicits|Base Type Id|Version|Selected Version|League):/;

export function itemLines(item: PobItem): string[] {
  const selected = item.lines.map((l) => /^Selected (?:Alt )?Variant[\w ]*: (\d+)/.exec(l)?.[1]).filter(Boolean);
  const start = item.lines.findIndex((l) => /^Implicits: \d+$/.test(l));
  const implicits = start < 0 ? 0 : Number(/\d+$/.exec(item.lines[start]!)![0]);
  const skip = item.title ? 3 : 2;
  let mod = 0;
  return item.lines.slice(skip).flatMap((raw, i) => {
    if (HIDDEN_LINE.test(raw)) return [];
    const isMod = start >= 0 && i + skip > start && !/^(Corrupted|Twice Corrupted|Mirrored|Sanctified)$/.test(raw);
    if (!isMod) return [raw];
    mod++;
    const tags = [...raw.matchAll(/\{(\w+)(?::([^}]*))?\}/g)].map((m) => ({ name: m[1]!, value: m[2] }));
    const variant = tags.find((t) => t.name === "variant")?.value?.split(",");
    if (variant && selected.length && !variant.some((v) => selected.includes(v))) return [];
    const text = raw.replace(/\{[^}]*\}/g, "").trim();
    const range = tags.find((t) => t.name === "range")?.value ?? (/\(-?[\d.]+--?[\d.]+\)/.test(text) ? item.modRanges[String(mod)] : undefined);
    const notes = [mod <= implicits ? "implicit" : "", ...tags.map((t) => TAGS[t.name] ?? ""), range !== undefined && range !== "" ? `rolled ${num(Number(range) * 100, 0)}% up its range` : "", tags.some((t) => t.name === "disabled") ? "switched off" : ""].filter(Boolean);
    return [`${text}${notes.length ? ` (${notes.join(", ")})` : ""}`];
  });
}

function items(choice: Choice, filter: string): string[] {
  const b = choice.found.build;
  const worn = b.gear.map((g) => ({ where: slotName(g.slot), item: g.item }));
  const jewels = (b.spec?.jewels ?? []).flatMap((j) => b.items.find((i) => i.id === j.itemId) ?? []).map((item) => ({ where: "Jewel", item }));
  const spare = b.items.filter((i) => !worn.some((w) => w.item === i) && !jewels.some((w) => w.item === i));
  const all = [...worn, ...jewels];
  const wanted = filter ? [...all, ...spare.map((item) => ({ where: "Not equipped", item }))].filter((w) => has(w.where, filter) || has(itemName(w.item), filter)) : all;
  if (filter && !wanted.length) return [`No item or slot matches "${filter}". Slots in use: ${all.map((w) => w.where).join(", ")}.`];
  return [
    ...wanted.flatMap((w) => [`${w.where}: ${itemName(w.item)} (${w.item.rarity.toLowerCase()})`, ...itemLines(w.item).map((l) => `  ${l}`)]),
    ...(b.runes.length && !filter ? [`Put in the item set's slots: ${b.runes.map((r) => `${r.slot}: ${r.name}`).join("; ")}.`] : []),
    ...(spare.length && !filter ? [`In the build but not equipped (filter by name to read): ${spare.map(itemName).join("; ")}.`] : []),
  ];
}

/** "3x 10% increased Armour" lines into one total per wording. Returns what couldn't be read as a sum as it is. */
export function sumStats(texts: string[]): string[] {
  const sums = new Map<string, number>();
  const other = new Map<string, number>();
  for (const part of texts.flatMap((t) => t.split("; "))) {
    const m = /^([+-]?)(\d+(?:\.\d+)?)(%?)( .*)$/.exec(part);
    if (!m || /\d/.test(m[4]!)) other.set(part, (other.get(part) ?? 0) + 1);
    else {
      const key = `${m[1]}\0${m[3]}${m[4]}`;
      sums.set(key, (sums.get(key) ?? 0) + Number(m[2]));
    }
  }
  return [
    ...[...sums].map(([key, total]) => {
      const [sign, rest] = key.split("\0") as [string, string];
      return `${sign}${num(total, 2)}${rest}`;
    }),
    ...[...other].map(([text, n]) => (n > 1 ? `${n}x ${text}` : text)),
  ];
}

function passives(choice: Choice, data: BuildData, filter: string): string[] {
  const b = choice.found.build;
  const spec = b.spec;
  if (!spec) return ["The build has no passive tree."];
  const known = spec.nodes.map((n) => data.passive(n));
  const list = known.filter((p): p is Passive => !!p);
  if (!list.length) return [spec.nodes.length ? "The game tables aren't loaded, or don't have these passives, so they can't be named." : "No passives are allocated."];
  const named = (p: Passive): string => `- ${p.name}: ${data.passiveText(p.name, p.area) ?? "(effect not in the game data)"}`;
  const unique = (kind: (p: Passive) => boolean): string[] => [...new Map(list.filter(kind).map((p) => [p.name, p])).values()].map(named);
  const small = list.filter((p) => p.kind === "small" && p.name !== "Attribute");
  const read = small.flatMap((p) => data.passiveText(p.name, p.area) ?? []);
  const unread = new Map<string, number>();
  for (const p of small) if (!data.passiveText(p.name, p.area)) unread.set(p.name, (unread.get(p.name) ?? 0) + 1);
  const jewels = spec.jewels.flatMap((j) => b.items.find((i) => i.id === j.itemId) ?? []);
  const { strength, dexterity, intelligence } = spec.attributes;
  const blocks: Array<[string, string[]]> = [
    ["Ascendancy:", unique((p) => !!p.area && p.kind !== "small" && p.kind !== "ascendancy start")],
    ["Keystones:", unique((p) => !p.area && p.kind === "keystone")],
    ["Notables:", unique((p) => !p.area && p.kind === "notable")],
    [`Small passives (${small.length}), added up:`, sumStats(read).map((t) => `- ${t}`)],
    ["Small passives whose amount depends on which one was taken:", [...unread].map(([name, n]) => `- ${n}x ${name}`)],
  ];
  const out = blocks.flatMap(([head, rows]) => {
    const kept = filter ? rows.filter((r) => has(r, filter)) : rows;
    return kept.length ? [head, ...kept] : [];
  });
  if (filter) return out.length ? out : [`No allocated passive's name or effect contains "${filter}".`];
  if (strength.length + dexterity.length + intelligence.length) out.push(`Attribute passives: ${strength.length} to Strength, ${dexterity.length} to Dexterity, ${intelligence.length} to Intelligence.`);
  if (jewels.length) out.push(`Jewels in the tree: ${jewels.map(itemName).join("; ")} (section items for their modifiers).`);
  if (spec.weaponSets.length) out.push(`Passives for one weapon set only: ${spec.weaponSets.map((w) => `set ${w.set}: ${w.nodes.flatMap((n) => data.passive(n)?.name ?? []).join(", ")}`).join("; ")}.`);
  if (spec.variants.length) out.push(`Passives switched to another choice: ${spec.variants.map((v) => data.passive(v.nodeId)?.name ?? v.nodeId).join(", ")}.`);
  if (list.length < spec.nodes.length) out.push(`${spec.nodes.length - list.length} allocated passives aren't in the current tree and are left out.`);
  return out;
}

function config(choice: Choice): string[] {
  const b = choice.found.build;
  return [
    `What PoB assumed for its numbers. It saves only settings changed from its defaults; resistances use ${resistancePenalty(b)}.`,
    ...(b.config.length ? b.config.map((c) => `${c.name}: ${c.value}`) : ["Nothing changed from the defaults."]),
    ...b.customModifiers.map((m) => `Custom modifiers added by hand: ${m}`),
  ];
}

function notes(choice: Choice): string[] {
  const b = choice.found.build;
  const others = (label: string, list: Array<{ title: string; active: boolean }>): string[] => (list.length > 1 ? [`${label}: ${list.map((s) => (s.active ? `${s.title} (in use)` : s.title)).join(", ")}.`] : []);
  return [
    b.notes ? `The player's notes in PoB:\n${b.notes}` : "The build has no notes.",
    ...others("Skill sets", b.skillSets),
    ...others("Item sets", b.itemSets),
    ...others("Passive trees", b.specs),
    ...others("Config sets", b.configSets),
  ];
}

function raw(choice: Choice, filter: string): string[] {
  const sections = elements(choice.found.build.root).filter((s) => !PRIVATE.has(s.elem));
  const [name = "", ...rest] = filter.split(":");
  const section = sections.find((s) => s.elem.toLowerCase() === name.trim().toLowerCase());
  if (!section) return [`Give filter as a section's name, optionally "Name:text" for only the lines with that text. Sections: ${sections.map((s) => s.elem).join(", ")}.`];
  // PoB's ids of items on GGG's servers are account data.
  const lines = plainText(composeXml(section)).split("\n").filter((l) => !/^\s*Unique ID:/.test(l));
  const text = rest.join(":").trim();
  return text ? lines.filter((l) => has(l, text)) : lines;
}

/** One lookup in the build. */
export function lookUpBuild(choice: Choice, data: BuildData, section: string, filter: string, now: number): string {
  const f = choice.found;
  const wanted = SECTIONS.find((s) => s === section);
  if (!wanted) return `There is no section "${section}". Sections: ${SECTIONS.join(", ")}.`;
  const rows =
    wanted === "stats" ? stats(choice, filter)
    : wanted === "skills" ? skills(choice, data, filter)
    : wanted === "items" ? items(choice, filter)
    : wanted === "passives" ? passives(choice, data, filter)
    : wanted === "config" ? config(choice)
    : wanted === "notes" ? notes(choice)
    : raw(choice, filter);
  const head = `From ${buildTitle(f)}, ${f.pasted ? "pasted" : "saved"} ${ageText(f.savedAt, now)} (${wanted}${filter ? `, "${filter}"` : ""}):`;
  const text = [head, ...rows].join("\n");
  return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n(cut off here: call again with a filter for the rest)` : text;
}
