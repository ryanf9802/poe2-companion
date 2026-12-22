// The places of memory as the extraction call sees them (decision 0030): one required `place` per fact, spelled out, instead of a section and a
// key that small models leave half empty. `toEntries` turns what comes back into the entries the engine checks, and is forgiving about what
// is unambiguous: a missing value is the quote's clause, a key written as the section ("playstyle") is that key, a fact with no key goes to the
// place that fits it best.
import { EQUIPMENT_SLOTS, SLOT_LABELS, type EquipmentSlot } from "../engine/memory";

/** A place for a fact told in words: its name in the schema, and a few words on what goes there. */
export const FACT_PLACES: Array<{ place: string; hint: string }> = [
  { place: "build.archetype", hint: "the kind of build or class, e.g. bleed Duelist, Monk, armour/evasion melee" },
  { place: "build.ascendancy", hint: "the ascendancy" },
  { place: "build.mainSkill", hint: "the main skill, e.g. Spark" },
  { place: "build.defences", hint: "how they defend: armour, evasion, energy shield, block, parry" },
  { place: "build.playstyle", hint: "how they play, and weapons they describe without showing them" },
  { place: "passives.keystones", hint: "keystone passives they took" },
  { place: "passives.notables", hint: "notable passives they took" },
  { place: "passives.goals", hint: "passives they plan to take" },
  { place: "preferences.league", hint: "the league they play" },
  { place: "preferences.playMode", hint: "trade, or solo self-found (SSF)" },
  { place: "preferences.hardcore", hint: "hardcore or not" },
  { place: "preferences.budget", hint: "their general budget habits, not for one item" },
  { place: "preferences.answerStyle", hint: "how they like answers: short, detailed ..." },
  { place: "goals.budget", hint: "what they can spend on the upgrade they are after" },
  { place: "goals.content", hint: "the content they are aiming at: a boss, maps, ..." },
  ...EQUIPMENT_SLOTS.map((s) => ({ place: `goals.upgrade.${s}`, hint: `an upgrade they want for the ${SLOT_LABELS[s].toLowerCase()}` })),
];

/** A place for one worn item. */
export const EQUIPMENT_PLACES: Array<{ place: string; hint: string }> = EQUIPMENT_SLOTS.map((s) => ({ place: `equipment.${s}`, hint: `the ${SLOT_LABELS[s].toLowerCase()} they wear` }));

const FACT_SET = new Set(FACT_PLACES.map((p) => p.place));
const EQUIPMENT_SET = new Set(EQUIPMENT_PLACES.map((p) => p.place));

/** "goals.upgrade.helmet" is the section "goals", the key "upgrade:helmet". */
export function splitPlace(place: string): { section: string; key: string } {
  const [section, ...rest] = place.split(".");
  return { section: section!, key: rest.join(":") };
}

export const placeEnumDescription = (places: Array<{ place: string; hint: string }>): string => places.map((p) => `${p.place} (${p.hint})`).join("; ");

// ---- reading what came back ----

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A fact as the engine takes it, after the forgiving reading. */
export interface FactEntry {
  section: string;
  key: string;
  value: string;
  quote: string;
}

const SLOT_WORDS: Array<[RegExp, EquipmentSlot]> = [
  [/\b(?:helmet|helm)\b/i, "helmet"],
  [/\bbody armou?r\b|\bchest\b/i, "bodyArmour"],
  [/\bgloves?\b/i, "gloves"],
  [/\bboots?\b/i, "boots"],
  [/\bamulet\b/i, "amulet"],
  [/\bbelt\b/i, "belt"],
  [/\brings?\b/i, "ring1"],
];

const CLASS_WORD =
  /\b(?:warrior|mercenary|ranger|huntress|witch|sorceress|monk|druid|duelist|titan|warbringer|smith of kitava|witchhunter|gemling legionnaire|tactician|deadeye|pathfinder|amazon|ritualist|infernalist|blood mage|lich|stormweaver|chronomancer|disciple of varunastra|invoker|acolyte of chayula|shaman|oracle)\b/i;

/** The place a fact belongs to when the model named only a section (or a key as the section). Undefined when nothing fits. */
export function guessPlace(section: string, key: string, evidence: string): string | undefined {
  const named = (k: string): string | undefined => FACT_PLACES.find((p) => p.place.endsWith(`.${k}`) || p.place.endsWith(`.upgrade.${k}`))?.place;
  const s = section.trim();
  const k = key.trim();
  if (s && k) {
    const direct = `${s}.${k.replace(":", ".")}`;
    if (FACT_SET.has(direct)) return direct;
    if (s === "goals" && k.startsWith("upgrade")) return FACT_SET.has(`goals.${k.replace(":", ".")}`) ? `goals.${k.replace(":", ".")}` : undefined;
  }
  // A key written as the section: "playstyle", "keystones", "answerStyle".
  if (s && !["build", "passives", "preferences", "goals", "equipment", "skills"].includes(s)) {
    const bare = named(s.replace(/\s+/g, ""));
    if (bare) return bare;
  }
  const slot = SLOT_WORDS.find(([re]) => re.test(evidence))?.[1];
  switch (s) {
    case "build":
      if (/\bmain skill\b/i.test(evidence)) return "build.mainSkill";
      if (CLASS_WORD.test(evidence)) return "build.archetype";
      if (/\b(?:armou?r|evasion|energy shield|block|parry|defen[cs]es?)\b/i.test(evidence)) return "build.defences";
      return "build.archetype";
    case "passives":
      if (/\bnotables?\b/i.test(evidence)) return "passives.notables";
      return "passives.keystones";
    case "preferences":
      if (/\b(?:hardcore|hc)\b/i.test(evidence)) return "preferences.hardcore";
      if (/\b(?:ssf|solo|self.?found|trade)\b/i.test(evidence)) return "preferences.playMode";
      if (/\b(?:short|brief|long|detailed?|verbose|terse|concise)\b/i.test(evidence)) return "preferences.answerStyle";
      if (/\b(?:divines?|exalts?|chaos|budget)\b/i.test(evidence)) return "preferences.budget";
      if (/\bleague\b/i.test(evidence)) return "preferences.league";
      return undefined;
    case "goals":
      if (slot && /\b(?:upgrade|saving|new|want|need|looking)\b/i.test(evidence)) return `goals.upgrade.${slot}`;
      if (/\b(?:divines?|exalts?|chaos|budget|\d)\b/i.test(evidence)) return "goals.budget";
      return "goals.content";
    default:
      return undefined;
  }
}

/** What the player's passive names are in the game's data: the official name, and whether it is a keystone or a notable. */
export type PassiveLookup = (name: string) => { name: string; kind: string } | undefined;

/** The names in a value like "Resolute Technique and Iron Reflexes". */
const namesIn = (value: string): string[] => value.split(/\s*(?:,|;|\band\b|&|\/)\s*/i).map((n) => n.trim()).filter(Boolean);

/** The game's classes and ascendancies, to tell a base class from an ascendancy and to know which belongs to which. */
export interface ClassInfo {
  /** Lower-case base class names. */
  base: ReadonlySet<string>;
  /** Lower-case ascendancy name to its base class (lower case). */
  ascendancy: ReadonlyMap<string, string>;
}

/** Built from the game tables (classes and ascendancies). */
export function classInfoFrom(tables: { rows(table: "classes" | "ascendancies"): readonly Record<string, unknown>[] } | undefined): ClassInfo | undefined {
  if (!tables) return undefined;
  const base = new Set(tables.rows("classes").map((r) => String(r.name).toLowerCase()));
  const ascendancy = new Map(tables.rows("ascendancies").map((r): [string, string] => [String(r.name).toLowerCase(), String(r.class).toLowerCase()]));
  return base.size ? { base, ascendancy } : undefined;
}

const escapeRe = (x: string): string => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The class a text names: an ascendancy (and its base class) or a base class. */
export function classNamed(value: string, info: ClassInfo): { base: string; ascendancy?: string } | undefined {
  const v = value.toLowerCase();
  const has = (name: string): boolean => new RegExp(`(?:^|[^a-z])${escapeRe(name)}(?:$|[^a-z])`).test(v);
  for (const [name, base] of info.ascendancy) if (has(name)) return { base, ascendancy: name };
  for (const name of info.base) if (has(name)) return { base: name };
  return undefined;
}

export interface ToEntriesContext {
  /** The player's messages with items as [itemN], for taking a clause as a missing value. */
  widen: (quote: string) => string;
  passive?: PassiveLookup;
  /** What a keystone or notable list holds now, to add to rather than replace. */
  existing: (id: string) => string | undefined;
  /** Is this quote the player's own words stating a fact? Only such facts are joined with others of their place. */
  valid?: (quote: string) => boolean;
  /** Do these two quotes stand right next to each other in one sentence of a message (only punctuation between, no question)? */
  adjacent?: (a: string, b: string) => boolean;
  classes?: ClassInfo;
}

export interface Normalized {
  facts: FactEntry[];
  /** Entries the app couldn't place, for the result text. */
  unplaced: Array<{ label: string; reason: string }>;
  /** The class the facts of this message state, when they state one. */
  classStated?: { base: string; ascendancy?: string };
}

const MAX_JOIN = 240;
/** Values of one place, said in one message, are one value: no duplicates, within what a value may hold. */
export function joinValues(values: string[]): string {
  const out: string[] = [];
  let length = 0;
  for (const v of values.map((x) => x.trim()).filter(Boolean)) {
    if (out.some((o) => o.toLowerCase() === v.toLowerCase())) continue;
    if (length + v.length + 2 > MAX_JOIN && out.length) continue;
    out.push(v);
    length += v.length + 2;
  }
  return out.join("; ");
}

/**
 * Facts, forgiving: the place, a value taken from the quote when missing, a class in the right place, lists added to, names made official, two places from
 * one sentence, a budget joined into its goal, and facts of one place in one message joined into one value.
 */
export function toFacts(raw: Array<Record<string, unknown>>, c: ToEntriesContext): Normalized {
  let list: FactEntry[] = [];
  const unplaced: Normalized["unplaced"] = [];
  for (const e of raw) {
    const quote = c.widen(text(e.quote));
    const evidence = `${quote} ${text(e.value)}`;
    const given = text(e.place);
    const place = FACT_SET.has(given) ? given : guessPlace(text(e.section) || given.split(".")[0]!, text(e.key) || given.split(".").slice(1).join(":"), evidence);
    if (!place) {
      unplaced.push({ label: given || text(e.section) || "Entry", reason: "There's no such place in memory." });
      continue;
    }
    const { section, key } = splitPlace(place);
    // A missing value is the clause the player said; for passives, the names in it ("I took Resolute Technique").
    const clause = section === "passives" ? text(e.quote).replace(/^(?:i(?:'ve| have)? )?(?:also |just |now )?(?:took|take|taken|allocated|allocate|picked|got|have|run|use|am using)\s+/i, "") : quote;
    list.push({ section, key, value: text(e.value) || clause, quote });
  }

  // A base class is never an ascendancy: "Warrior" belongs in the archetype.
  let classStated: Normalized["classStated"];
  if (c.classes) {
    list = list.map((f) => (f.section === "build" && f.key === "ascendancy" && c.classes!.base.has(f.value.trim().toLowerCase()) && !c.classes!.ascendancy.has(f.value.trim().toLowerCase()) ? { ...f, key: "archetype" } : f));
    for (const f of list) {
      if (f.section === "build" && (f.key === "archetype" || f.key === "ascendancy")) {
        const named = classNamed(f.value, c.classes);
        if (named && (!classStated || (f.key === "ascendancy" && named.ascendancy))) classStated = named;
      }
    }
  }

  // One item's budget is a goal, not a habit, and the goal holds it: "new helmet, about 5 divines".
  const upgrades = list.filter((f) => f.section === "goals" && f.key.startsWith("upgrade:"));
  const isBudget = (f: FactEntry): boolean => (f.section === "preferences" || f.section === "goals") && f.key === "budget";
  const kept: FactEntry[] = [];
  for (const f of list) {
    // The budget is quoted on its own when it stands beside the goal: "I'm saving for a new helmet, about 5 divines".
    const goal = isBudget(f) ? (upgrades.find((u) => u.quote === f.quote) ?? (upgrades.length === 1 && c.adjacent?.(upgrades[0]!.quote, f.quote) ? upgrades[0] : undefined)) : undefined;
    if (!goal) {
      kept.push(f);
      continue;
    }
    if (!goal.value.toLowerCase().includes(f.value.trim().toLowerCase())) goal.value = joinWith(goal.value, f.value);
  }
  list = kept;

  // Hardcore and solo are two places, and a sentence that says both fills both (unless the model already did).
  const have = new Set(list.map((f) => `${f.section}:${f.key}`));
  for (const f of [...list]) {
    if (f.section !== "preferences" || (f.key !== "hardcore" && f.key !== "playMode")) continue;
    const evidence = `${f.quote} ${f.value}`;
    if (!/\b(?:hardcore|hc)\b/i.test(evidence) || !/\b(?:ssf|solo|self.?found|trade)\b/i.test(evidence)) continue;
    if (!have.has("preferences:hardcore")) {
      list.push({ section: "preferences", key: "hardcore", value: "hardcore", quote: f.quote });
      have.add("preferences:hardcore");
    }
    if (!have.has("preferences:playMode")) {
      list.push({ section: "preferences", key: "playMode", value: /\b(?:ssf|solo|self.?found)\b/i.test(evidence) ? "solo self-found (SSF)" : "trade", quote: f.quote });
      have.add("preferences:playMode");
    }
  }

  return { facts: joinSamePlace(mergePassives(list, c), c), unplaced, ...(classStated ? { classStated } : {}) };
}

const joinWith = (a: string, b: string): string => `${a.replace(/[.,;\s]+$/, "")}, ${b.trim()}`;

/** Facts for one place in one message are one value. Only facts whose quote holds up are joined, so an unfounded one can't ride along with a founded one. */
function joinSamePlace(facts: FactEntry[], c: ToEntriesContext): FactEntry[] {
  const groups = new Map<string, FactEntry[]>();
  const out: FactEntry[] = [];
  for (const f of facts) {
    const id = `${f.section}:${f.key}`;
    if (c.valid && !c.valid(f.quote)) {
      out.push(f);
      continue;
    }
    groups.set(id, [...(groups.get(id) ?? []), f]);
  }
  for (const group of groups.values()) out.push({ ...group[0]!, value: group.length === 1 ? group[0]!.value : joinValues(group.map((g) => g.value)) });
  return out;
}

/** Keystones and notables are lists: new names are checked against the game's passives (official name, and which list), and added to the ones on file. */
function mergePassives(facts: FactEntry[], c: ToEntriesContext): FactEntry[] {
  const rest: FactEntry[] = [];
  const lists = new Map<string, { names: string[]; quote: string }>();
  for (const f of facts) {
    if (f.section !== "passives" || (f.key !== "keystones" && f.key !== "notables")) {
      rest.push(f);
      continue;
    }
    for (const name of namesIn(f.value)) {
      const known = c.passive?.(name);
      const key = known?.kind === "keystone" ? "keystones" : known?.kind === "notable" ? "notables" : f.key;
      const list = lists.get(key) ?? { names: [], quote: f.quote };
      list.names.push(known?.name ?? name);
      lists.set(key, list);
    }
  }
  for (const [key, { names, quote }] of lists) {
    const have = namesIn(c.existing(`passives:${key}`) ?? "");
    const all = [...have, ...names].filter((n, i, a) => a.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i);
    rest.push({ section: "passives", key, value: all.join(", "), quote });
  }
  return rest;
}

export const isEquipmentPlace = (place: string): boolean => EQUIPMENT_SET.has(place);
