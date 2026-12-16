// The places of memory as the extraction call sees them (decision 0028): one required `place` per fact, spelled out, instead of a section and a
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

export interface ToEntriesContext {
  /** The player's messages with items as [itemN], for taking a clause as a missing value. */
  widen: (quote: string) => string;
  passive?: PassiveLookup;
  /** What a keystone or notable list holds now, to add to rather than replace. */
  existing: (id: string) => string | undefined;
}

export interface Normalized {
  facts: FactEntry[];
  /** Entries the app couldn't place, for the result text. */
  unplaced: Array<{ label: string; reason: string }>;
}

/** Facts, forgiving: the place, a value taken from the quote when missing, lists added to, names made official, two places from one sentence. */
export function toFacts(raw: Array<Record<string, unknown>>, c: ToEntriesContext): Normalized {
  const out: FactEntry[] = [];
  const unplaced: Normalized["unplaced"] = [];
  for (const e of raw) {
    const quote = c.widen(text(e.quote));
    const evidence = `${quote} ${text(e.value)}`;
    const given = text(e.place);
    const place = FACT_SET.has(given) ? given : guessPlace(text(e.section) || given.split(".")[0]!, text(e.key) || given.split(".").slice(1).join(":"), evidence);
    if (!place) {
      unplaced.push({ label: text(e.place) || text(e.section) || "Entry", reason: "There's no such place in memory." });
      continue;
    }
    const { section, key } = splitPlace(place);
    // A missing value is the clause the player said; for passives, the names in it ("I took Resolute Technique").
    const clause = section === "passives" ? text(e.quote).replace(/^(?:i(?:'ve| have)? )?(?:also |just |now )?(?:took|take|taken|allocated|allocate|picked|got|have|run|use|am using)\s+/i, "") : quote;
    const value = text(e.value) || clause;
    // Hardcore and solo are two places, and a sentence that says both fills both.
    if (section === "preferences" && (key === "hardcore" || key === "playMode") && /\b(?:hardcore|hc)\b/i.test(evidence) && /\b(?:ssf|solo|self.?found|trade)\b/i.test(evidence)) {
      out.push({ section, key: "hardcore", value: /\b(?:hardcore|hc)\b/i.test(text(e.value)) ? text(e.value) : "hardcore", quote });
      out.push({ section, key: "playMode", value: /\b(?:ssf|solo|self.?found)\b/i.test(evidence) ? "solo self-found (SSF)" : "trade", quote });
      continue;
    }
    out.push({ section, key, value, quote });
  }
  // One item's budget is a goal, not a habit.
  const goalQuotes = new Set(out.filter((f) => f.section === "goals").map((f) => f.quote));
  const facts = out.filter((f) => !(f.section === "preferences" && f.key === "budget" && goalQuotes.has(f.quote)));
  return { facts: mergePassives(facts, c), unplaced };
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
