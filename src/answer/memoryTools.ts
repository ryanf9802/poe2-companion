// The model's way to remember and forget (decision 0029). The tools take structured entries only. The app decides whether each one is
// saved: the engine (src/engine/memory) checks that it quotes the player's own words and takes item text from the attached items,
// never from the model. Nothing the model read (the web, the wiki, an item's text) can justify a save.
import type { ItemReport } from "../engine/analyze";
import { looksLikeGem, parseGem } from "../engine/gem/parse";
import { looksLikeItem, parseItem } from "../engine/item/parse";
import {
  BUILD_KEYS,
  CHARACTER_SECTIONS,
  EQUIPMENT_SLOTS,
  GOAL_KEYS,
  PASSIVE_KEYS,
  PREFERENCE_KEYS,
  SLOT_LABELS,
  baselineFor,
  claimsOwnSetup,
  describeSaved,
  entriesOf,
  entryId,
  entryLabel,
  forgetEntry,
  clausesAround,
  normalizeForQuote,
  quoteIsReal,
  quoteStatesFact,
  remember,
  skillKey,
  slotChoices,
  undoRemember,
  type EquipmentSlot,
  type MemoryFile,
  type Owner,
  type Proposal,
  type RefusedEntry,
  type RememberContext,
  type SavedEntry,
  type Section,
  type UndoRemember,
} from "../engine/memory";
import { EQUIPMENT_PLACES, FACT_PLACES, classNamed, placeEnumDescription, toFacts, type ClassInfo, type PassiveLookup } from "./memoryPlaces";
import type { ToolDef } from "./types";

export const MEMORY_TOOLS = ["remember", "forget"];
export const isMemoryTool = (name: string): boolean => MEMORY_TOOLS.includes(name);

/** What one answer saved and forgot. The line under the answer is made from this and nothing else. */
export interface MemoryChanges {
  saved: SavedEntry[];
  refused: RefusedEntry[];
  forgotten: Array<{ owner: Owner; id: string; label: string; section: Section }>;
  undo: UndoRemember[];
  /** The app tried to save from the player's own words (in code, before the model). */
  tried: boolean;
  /** The model said it had remembered or forgotten something that wasn't, and the app took the sentence out. */
  corrected: boolean;
  /** Things the player should be told beside what was saved: a class that disagrees with the game log. */
  notices: string[];
}

export const newChanges = (): MemoryChanges => ({ saved: [], refused: [], forgotten: [], undo: [], tried: false, corrected: false, notices: [] });

/** Everything the tools need from the app. A function for the file, because other saves can happen between two calls. */
export interface MemoryBackend {
  /** The player's own messages in this thread, the current one last, items written as [item1: Name]. Never the model's text, an item's text or anything it read. */
  playerMessages: string[];
  /** The items attached to this question, with the app's copy of their text. */
  items: () => Array<{ ref: string; text: string }>;
  now: () => number;
  /** The character being played, when known. */
  character: () => { name: string; className: string; level?: number } | undefined;
  read: () => MemoryFile;
  write: (file: MemoryFile) => void;
  changes: MemoryChanges;
  /** The game's passives, to give a keystone or notable the player names its official name and its list. */
  passive?: PassiveLookup;
  /** The game's classes and ascendancies, to keep a class where it belongs and to compare it with the game log's. */
  classes?: ClassInfo;
}

/** "[item1: Doom Crown]" is "[item1]": an item's name never decides whether words are a claim, and a quote may leave the name out. */
export const normalizeTokens = (text: string): string => text.replace(/\[(item\d+)\s*:[^\]]*\]/gi, "[$1]");

/**
 * Item tokens are not words of the player's: for the checks of a quote (that it occurs in a message, and that it reads as a claim) they are left out of
 * the quote and of the messages alike, so "[item1: Doom Crown] this is my gear" is found in "[item1] [item2] this is my gear".
 */
export const stripTokens = (text: string): string => text.replace(/\[item\d+[^\]]*\]/gi, " ").replace(/\s+/g, " ").trim();

/**
 * A quote that is part of one clause of a player message stands for the whole clause: models quote "SSF" or "I play a Monk" and the clause it
 * stands in ("I'm on hardcore SSF") is what says it. A quote of several clauses, or one that isn't in any message, is left as it is.
 */
export function widenQuote(quote: string, playerMessages: string[]): string {
  const q = normalizeForQuote(quote);
  if (!q || /[.!?;,]/.test(q.replace(/[.!?;,]+$/, ""))) return quote;
  for (const m of playerMessages) {
    if (!normalizeForQuote(m).includes(q)) continue;
    const clause = clausesAround(quote, m)[0]?.replace(/[.!?;,]+$/, "").trim();
    if (clause && clause.length > q.length && clause.length <= 240) return clause;
  }
  return quote;
}

const sectionEnum = ["preferences", "build", "equipment", "skills", "passives", "goals"];
const keyEnum = [...new Set<string>([...PREFERENCE_KEYS, ...BUILD_KEYS, ...PASSIVE_KEYS, ...GOAL_KEYS])];

/**
 * The remember call of the extraction (decision 0029): one required list of facts, each with a place, a value and the player's words. A skill is a fact with
 * place "skill" (value its name, with supports and weapon_set), a worn item one with place equipment.<slot> and the item's ref.
 */
export const REMEMBER_TOOL: ToolDef = {
  name: "remember",
  description: "Save what the player said about themselves: one list of facts, each with a place, a value and the player's words. Send an empty list when there is nothing to save.",
  parameters: {
    type: "object",
    properties: {
      facts: {
        type: "array",
        description: "One entry per fact. A sentence that says two things (hardcore and SSF) is two entries.",
        items: {
          type: "object",
          properties: {
            place: { type: "string", enum: [...FACT_PLACES.map((p) => p.place), "skill", ...EQUIPMENT_PLACES.map((p) => p.place)], description: `Where it goes: ${placeEnumDescription(FACT_PLACES)}; skill (a skill the player uses, value = its name); ${placeEnumDescription(EQUIPMENT_PLACES)}.` },
            value: { type: "string", description: "What to remember there, short: \"bleed Duelist\", \"Spark\", \"Resolute Technique\", \"short\"; for a skill its name; for equipment the item's name." },
            quote: { type: "string", description: "The whole clause of the player's message that says it, copied exactly." },
            supports: { type: "array", items: { type: "string" }, description: "For a skill: the supports named, as written." },
            weapon_set: { type: "integer", enum: [1, 2], description: "For a skill: only when the player says which weapon set." },
            item: { type: "string", description: "For equipment: the ref of the attached item, like item2." },
          },
          required: ["place", "value", "quote"],
        },
      },
    },
    required: ["facts"],
  },
};

export const FORGET_TOOL: ToolDef = {
  name: "forget",
  description:
    "Forget one entry or one section of the current character's memory (or the companion's preferences) because the player asked to, or said they no longer have it. Quote their words. " +
    "A whole character or all memory can't be wiped this way: the player does that in the Memory screen.",
  parameters: {
    type: "object",
    properties: {
      scope: { type: "string", enum: ["character", "companion"], description: "character: the one being played. companion: preferences." },
      section: { type: "string", enum: sectionEnum },
      key: { type: "string", enum: keyEnum, description: "One entry of the section. Left out (and no slot or name): the whole section." },
      slot: { type: "string", enum: [...EQUIPMENT_SLOTS] },
      name: { type: "string", description: "A skill's name." },
      weapon_set: { type: "integer", enum: [1, 2] },
      quote: { type: "string", description: "The player's own words asking for it, copied exactly." },
    },
    required: ["scope", "section", "quote"],
  },
};

/** The answering model only forgets. What the player says about themselves is read by a separate small call (src/answer/memoryExtract.ts). */
export const MEMORY_TOOL_DEFS: ToolDef[] = [FORGET_TOOL];

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const isSlot = (v: unknown): v is EquipmentSlot => typeof v === "string" && (EQUIPMENT_SLOTS as readonly string[]).includes(v);

function commit(b: MemoryBackend, file: MemoryFile, saved: SavedEntry[], refused: RefusedEntry[], undo: UndoRemember): void {
  if (saved.length) {
    b.write(file);
    b.changes.saved.push(...saved);
    b.changes.undo.push(undo);
  }
  b.changes.refused.push(...refused);
}

function context(b: MemoryBackend, attached: Array<{ text: string }>): RememberContext {
  const character = b.character();
  return { now: b.now(), ...(character ? { character } : {}), playerMessages: b.playerMessages.map(stripTokens), attached: attached.map((a) => a.text) };
}

type Raw = Record<string, unknown>;

/**
 * What a remember call proposes, read generously: a list may arrive as an array, as one object or as JSON text; a skill or an equipment slot may stand
 * in the facts list (place "skill", "equipment.helmet"); the older shape (entries with a section and a key) is read too.
 */
export function readLists(input: Record<string, unknown>): { facts: Raw[]; skills: Raw[]; equipment: Raw[] } {
  const arr = (v: unknown): Raw[] => {
    let x = v;
    if (typeof x === "string") {
      try {
        x = JSON.parse(x) as unknown;
      } catch {
        return [];
      }
    }
    if (Array.isArray(x)) return x.filter((e): e is Raw => !!e && typeof e === "object" && !Array.isArray(e));
    return x && typeof x === "object" ? [x as Raw] : [];
  };
  const legacy = arr(input.entries);
  const kindOf = (e: Raw): string => text(e.section);
  const loose = arr(input.facts);
  // A call with one fact written straight into the input is a fact.
  if (!loose.length && (input.place !== undefined || input.quote !== undefined) && !input.skills && !input.equipment) loose.push(input);
  const isSkill = (e: Raw): boolean => text(e.place) === "skill" || text(e.place) === "skills";
  const isEquipment = (e: Raw): boolean => text(e.place).startsWith("equipment");
  return {
    facts: [...loose.filter((e) => !isSkill(e) && !isEquipment(e)), ...legacy.filter((e) => kindOf(e) !== "equipment" && kindOf(e) !== "skills")],
    skills: [...arr(input.skills), ...loose.filter(isSkill).map((e) => ({ ...e, name: text(e.name) || text(e.value) })), ...legacy.filter((e) => kindOf(e) === "skills")],
    equipment: [...arr(input.equipment), ...loose.filter(isEquipment), ...legacy.filter((e) => kindOf(e) === "equipment")],
  };
}

/** One remember call. The result is what the model reads, so it says what happened and nothing else. */
export function runRemember(input: Record<string, unknown>, b: MemoryBackend): string {
  const { facts, skills, equipment } = readLists(input);
  if (!facts.length && !skills.length && !equipment.length) throw new Error('"facts", "skills" or "equipment" is required: a list of what to save.');
  if (facts.length + skills.length + equipment.length > 40) throw new Error("Too many entries in one call (at most 40).");
  const attached = b.items();
  const messages = b.playerMessages.map(stripTokens);
  const widen = (q: string): string => widenQuote(stripTokens(q), messages);
  const who = b.character();
  const owner: Owner = who && b.read().characters[who.name] ? { scope: "character", name: who.name } : { scope: "unassigned" };
  const proposals: Proposal[] = [];
  const early: RefusedEntry[] = [];
  let index = 0;

  const placed = toFacts(facts, {
    widen,
    ...(b.passive ? { passive: b.passive } : {}),
    ...(b.classes ? { classes: b.classes } : {}),
    existing: (id) => entriesOf(b.read(), owner)[id]?.value,
    valid: (quote) => quoteIsReal(quote, messages) && quoteStatesFact(quote, messages),
    adjacent: (a, b) =>
      messages.some((m) => {
        const t = normalizeForQuote(m);
        const x = normalizeForQuote(a);
        const y = normalizeForQuote(b);
        const i = t.indexOf(x);
        const j = t.indexOf(y);
        if (!x || !y || i < 0 || j < 0) return false;
        const gap = i <= j ? t.slice(i + x.length, j) : t.slice(j + y.length, i);
        return gap.length <= 12 && !/[?.!]/.test(gap);
      }),
  });
  for (const u of placed.unplaced) early.push({ index: index++, ...u });
  // A class that disagrees with the game log is about another character, or a mistake: nothing about the class is saved, and the player is told where to choose.
  let stated = placed.classStated;
  let classFacts = placed.facts;
  const logged = b.classes && who ? classNamed(who.className, b.classes) : undefined;
  if (stated && logged && stated.base !== logged.base) {
    classFacts = classFacts.filter((f) => !(f.section === "build" && (f.key === "archetype" || f.key === "ascendancy")));
    early.push({ index: index++, label: "Class", reason: `The game log shows ${who!.name} as ${who!.className}, which isn't ${stated.ascendancy ?? stated.base}.` });
    b.changes.notices.push(`Class not saved: the log shows ${who!.name} as ${who!.className}. Wrong character? Choose "Playing" in Memory.`);
    stated = undefined;
  }
  for (const f of classFacts) proposals.push({ section: f.section, key: f.key, value: f.value, source: "told", quote: f.quote } as unknown as Proposal);

  for (const e of skills) {
    const quote = widen(text(e.quote));
    const label = entryLabel({ section: "skills", key: "", name: text(e.name) });
    const found = e.item === undefined || e.item === "" ? undefined : attached.find((a) => a.ref === text(e.item));
    if (e.item !== undefined && e.item !== "" && !found) {
      early.push({ index: index++, label, reason: `There is no attached item ${text(e.item)}.` });
      continue;
    }
    const weaponSet = e.weapon_set === 1 || e.weapon_set === 2 ? e.weapon_set : undefined;
    const supports = Array.isArray(e.supports) ? e.supports.filter((x): x is string => typeof x === "string") : undefined;
    proposals.push({ section: "skills", name: text(e.name), ...(weaponSet ? { weaponSet } : {}), ...(found ? { raw: found.text } : {}), ...(supports ? { supports } : {}), source: found ? "shown" : "told", quote });
  }

  for (const e of equipment) {
    const quote = widen(text(e.quote));
    const slot = text(e.place).startsWith("equipment.") ? text(e.place).slice(10) : text(e.slot);
    const label = entryLabel({ section: "equipment", key: slot });
    const found = attached.find((a) => a.ref === text(e.item));
    if (!found) {
      early.push({ index: index++, label, reason: text(e.item) ? `There is no attached item ${text(e.item)}.` : "An item must come with its ref: ask the player to hover it and send it with their message." });
      continue;
    }
    if (slot && !isSlot(slot)) {
      early.push({ index: index++, label, reason: "Unknown slot." });
      continue;
    }
    proposals.push({ section: "equipment", ...(isSlot(slot) ? { slot } : {}), raw: found.text, source: "shown", quote });
  }

  const result = remember(b.read(), proposals, context(b, attached));
  const refused = result.refused.map((r) => ({ ...r }));
  commit(b, result.file, result.saved, [...early, ...refused], result.undo);
  if (stated && b.classes && result.saved.some((s) => s.id === "build:archetype" || s.id === "build:ascendancy")) dropOtherClass(b, stated.base);
  const lines: string[] = [];
  if (result.saved.length) lines.push(`Saved: ${[...new Set(result.saved.map((s) => s.label))].join(", ")}.`);
  for (const r of [...early, ...refused]) lines.push(`Not saved: ${r.label}. ${r.reason}`);
  if (!result.saved.length) lines.push("Nothing was saved.");
  else lines.push("The app tells the player what was saved: don't list it again, and don't ask whether to save.");
  return lines.join("\n");
}

/** The player said they play another class: a class or ascendancy on file that belongs to a different base class is out of date, and is forgotten (it can be undone). */
function dropOtherClass(b: MemoryBackend, base: string): void {
  const who = b.character();
  const owner: Owner = who && b.read().characters[who.name] ? { scope: "character", name: who.name } : { scope: "unassigned" };
  for (const key of ["archetype", "ascendancy"]) {
    const id = `build:${key}`;
    const entry = entriesOf(b.read(), owner)[id];
    const named = entry && classNamed(entry.value, b.classes!);
    if (!entry || !named || named.base === base) continue;
    b.changes.forgotten.push({ owner, id, label: entryLabel(entry), section: "build" });
    b.changes.undo.push({ restore: [{ owner, id, before: entry }] });
    b.write(forgetEntry(b.read(), owner, id));
  }
}

const FORGET_WORDS = /\b(?:forget|remove|delete|clear|erase|wipe|reset|stop remembering|no longer|not (?:wearing|using|running|playing)|don'?t (?:wear|use|run|play|have)|sold|took off|gave away|dropped|replaced)\b/;

function ownerOf(b: MemoryBackend, scope: string): Owner {
  if (scope === "companion") return { scope: "companion" };
  const who = b.character();
  return who && b.read().characters[who.name] ? { scope: "character", name: who.name } : { scope: "unassigned" };
}

/** One forget call: an entry or a section of the current character or the companion. */
export function runForget(input: Record<string, unknown>, b: MemoryBackend): string {
  const scope = text(input.scope) === "companion" ? "companion" : text(input.scope) === "character" ? "character" : "";
  if (!scope) throw new Error('"scope" must be "character" or "companion".');
  const section = text(input.section) as Section;
  const allowed: string[] = scope === "companion" ? ["preferences"] : CHARACTER_SECTIONS;
  if (!allowed.includes(section)) throw new Error(`${scope} memory has the sections: ${allowed.join(", ")}.`);
  const quote = widenQuote(stripTokens(text(input.quote)), b.playerMessages.map(stripTokens));
  if (!quoteIsReal(quote, b.playerMessages.map(stripTokens)) || !FORGET_WORDS.test(normalizeForQuote(quote))) {
    return "Nothing was forgotten. Forgetting needs the player's own words asking for it (or saying they no longer have it), quoted exactly.";
  }
  const owner = ownerOf(b, scope);
  const file = b.read();
  const entries = entriesOf(file, owner);
  let ids: string[];
  if (section === "equipment" && (isSlot(input.slot) || isSlot(input.key))) ids = [`equipment:${isSlot(input.slot) ? input.slot : input.key}`];
  else if (section === "skills" && text(input.name)) {
    const weaponSet = input.weapon_set === 1 || input.weapon_set === 2 ? input.weapon_set : undefined;
    const name = text(input.name).trim().toLowerCase();
    ids = weaponSet ? [`skills:${skillKey(text(input.name), weaponSet)}`] : Object.values(entries).filter((e) => e.section === "skills" && e.name.toLowerCase() === name).map(entryId);
  } else if (section !== "equipment" && section !== "skills" && text(input.key)) ids = [`${section}:${text(input.key)}`];
  else ids = Object.values(entries).filter((e) => e.section === section).map(entryId);
  const found = ids.filter((id) => id in entries);
  if (!found.length) return "Nothing was forgotten: there was nothing saved there.";
  let next = file;
  const restore: UndoRemember["restore"] = [];
  for (const id of found) {
    const entry = entries[id]!;
    restore.push({ owner, id, before: entry });
    b.changes.forgotten.push({ owner, id, label: entryLabel(entry), section: entry.section });
    next = forgetEntry(next, owner, id);
  }
  b.write(next);
  b.changes.undo.push({ restore });
  return `Forgot: ${found.map((id) => entryLabel(entries[id]!)).join(", ")}. The app tells the player; don't list it again.`;
}

export function runMemoryTool(name: string, input: Record<string, unknown>, b: MemoryBackend): string {
  if (name === "remember") return runRemember(input, b);
  if (name === "forget") return runForget(input, b);
  throw new Error(`Unknown tool ${name}`);
}

// ---------- saving without the model ----------

/** Words that say the item is the player's own, not a question about it. Stricter than the engine's check: this one saves without a second opinion. */
const STRONG =
  /\b(?:this is my|these are my|that is my|those are my|here(?:'s| is| are) my|i(?:'m| am) (?:currently |now |still )?(?:wearing|using|running|wielding|equipped)|i (?:currently |now |still )?(?:wear|use|run|wield|equip)|i (?:just )?(?:swapped|switched) to|i (?:just )?(?:put on|equipped|slotted|socketed)|my (?:current |main |whole |full |entire )?(?:gear|setup|equipment|items?|loadout)\b|remember (?:this|these|that|it|them))/;

/** What the app saved by itself, for the model to be told. Undefined: nothing to save here. */
export function autoSave(b: MemoryBackend, question: string): string | undefined {
  const items = b.items();
  if (!items.length || !/\[item\d+/i.test(question)) return undefined;
  // Sentences with the item tokens kept as [itemN]. A question about an item (or anything with a ?) never counts as a claim.
  // Clauses, so "this is my gear, what should I upgrade first?" still has its claim: each clause is judged on its own, and a clause ending in ? is a question.
  const sentences = normalizeTokens(question).match(/[^.!?;,]+[.!?;,]*/g) ?? [];
  const claim = (s: string): boolean => !/[?]\s*$/.test(s.trim()) && claimsOwnSetup(s) && STRONG.test(normalizeForQuote(s));
  const refsIn = (s: string): string[] => [...s.matchAll(/\[(item\d+)\]/g)].map((m) => m[1]!);
  const bare = (s: string): boolean => s.replace(/\[item\d+\]/g, "").replace(/[\s,;:.\-–—&]|\band\b/gi, "") === "";
  const claims = sentences.filter(claim).map((s) => s.trim().replace(/[.,;!]+$/, ""));
  if (!claims.length) return undefined;
  const picked = new Map<string, string>();
  for (const s of sentences) {
    const quote = claim(s) ? s.trim().replace(/[.,;!]+$/, "") : bare(s) ? claims[0]! : undefined;
    if (quote) for (const ref of refsIn(s)) picked.set(ref, quote);
  }
  const proposals: Proposal[] = [];
  const raws: Array<{ text: string }> = [];
  const gems = new Set<string>();
  for (const [ref, quote] of picked) {
    const found = items.find((i) => i.ref === ref);
    if (!found) continue;
    if (quote.length > 240) return undefined;
    if (looksLikeGem(found.text)) {
      const gem = parseGem(found.text);
      if (gem.kind !== "skill" || gems.has(gem.name.toLowerCase())) return undefined;
      gems.add(gem.name.toLowerCase());
      proposals.push({ section: "skills", name: gem.name, raw: found.text, source: "shown", quote: stripTokens(quote) });
    } else if (looksLikeItem(found.text) && slotChoices(parseItem(found.text).itemClass).length) {
      proposals.push({ section: "equipment", raw: found.text, source: "shown", quote: stripTokens(quote) });
    } else continue;
    raws.push(found);
  }
  if (!proposals.length) return undefined;
  b.changes.tried = true;
  const result = remember(b.read(), proposals, context(b, items));
  commit(b, result.file, result.saved, result.refused, result.undo);
  const parts: string[] = [];
  if (result.saved.length) parts.push(`${describeSaved(result.saved).replace("Remembered:", "Saved:")}.`);
  for (const r of result.refused) parts.push(`Not saved: ${r.label} (${r.reason})`);
  return `${parts.join(" ")} The app tells the player; say nothing more about saving. Answer the rest of the message as usual.`;
}

// ---------- what is shown and what is said ----------

const keyOf = (o: Owner, id: string): string => `${o.scope === "character" ? o.name : o.scope}|${id}`;

/** "Remembered: helmet, boots, 2 skills", "Forgot: helmet", or both. Made from what the app saved, never from the model's words. */
export function describeChanges(c: MemoryChanges): { text: string; undoable: boolean } | undefined {
  const saved = [...new Map(c.saved.map((s) => [keyOf(s.owner, s.id), s])).values()];
  const forgotten = [...new Map(c.forgotten.map((f) => [keyOf(f.owner, f.id), f])).values()];
  const parts: string[] = [];
  if (saved.length) parts.push(describeSaved(saved));
  if (forgotten.length) parts.push(describeSaved(forgotten.map((f) => ({ ...f, index: 0, replaced: false }))).replace("Remembered:", "Forgot:"));
  const notices = c.notices ?? [];
  if (parts.length) return { text: [...parts, ...notices].join(" \u00b7 "), undoable: true };
  if (notices.length) return { text: notices.join(" \u00b7 "), undoable: false };
  if (c.refused.length && (c.tried || c.corrected)) return { text: `Not saved: ${[...new Set(c.refused.map((r) => r.label.toLowerCase()))].join(", ")}`, undoable: false };
  if (c.corrected) return { text: "Nothing was saved", undoable: false };
  return undefined;
}

/** Puts back everything the answer saved or forgot (the latest change first, so a place touched twice ends as it was). */
export function undoChanges(file: MemoryFile, c: MemoryChanges): MemoryFile {
  return [...c.undo].reverse().reduce((f, u) => undoRemember(f, u), file);
}

/** One undo for the whole turn, to keep and apply later. */
export const mergedUndo = (c: MemoryChanges): UndoRemember => ({ restore: [...c.undo].reverse().flatMap((u) => u.restore) });

const REMEMBER_CLAIM =
  /\b(?:i(?:'ve| have|'ll| will|'m going to)?\s+(?:saved|remembered|noted|stored|recorded|added (?:it|that|this|them)\b[^.!?\n]*\bmemory|(?:remember|keep that in mind|make a note))|(?:saved|remembered|noted|stored|added)\b[^.!?\n]{0,30}\b(?:to|in|into) (?:my )?memory|(?:i'?ll|i will) (?:remember|note|keep) (?:that|this|it|them)|got it,? (?:i'?ll )?remember|(?:it'?s|that'?s|this is|they'?re) (?:now )?(?:saved|remembered|noted))/i;
const FORGET_CLAIM = /\b(?:i(?:'ve| have)?\s+(?:forgot(?:ten)?|cleared|wiped|deleted|removed|erased)\b[^.!?\n]*\b(?:memory|that|it|them|your|from what i)\b|(?:forgotten|cleared|removed|erased|wiped)\b[^.!?\n]{0,30}\b(?:from )?(?:my )?memory)/i;

/**
 * The model says what it did in its own words and is sometimes wrong. A sentence claiming something was remembered, when nothing was saved
 * this turn, is taken out; the same for forgetting. The line under the answer is the only statement of what was saved.
 */
export function correctMemoryClaims(answer: string, c: MemoryChanges): string {
  const dropRemember = !c.saved.length;
  const dropForget = !c.forgotten.length;
  if (!dropRemember && !dropForget) return answer;
  let removed = false;
  const lines = answer.split("\n").flatMap((line) => {
    if (/^\s*\[\[/.test(line) || (!REMEMBER_CLAIM.test(line) && !FORGET_CLAIM.test(line))) return [line];
    const sentences = line.match(/[^.!?]+[.!?]*\s*/g) ?? [line];
    const kept = sentences.filter((s) => {
      const claim = (dropRemember && REMEMBER_CLAIM.test(s)) || (dropForget && FORGET_CLAIM.test(s));
      if (claim) removed = true;
      return !claim;
    });
    const out = kept.join("").trimEnd();
    return out.replace(/^(?:[-*]|\d+\.)?\s*$/, "") ? [out] : [];
  });
  if (!removed) return answer;
  c.corrected = true;
  const out = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return out || "I didn't save anything.";
}

// ---------- remembered gear as a baseline ----------

const SLOT_WORDS: Array<[RegExp, { slot?: EquipmentSlot; itemClass?: string }]> = [
  [/\b(?:helmet|helm|hat|crown|circlet)s?\b/i, { slot: "helmet" }],
  [/\b(?:body armou?r|chest|robe|vest|body)s?\b/i, { slot: "bodyArmour" }],
  [/\bgloves?\b/i, { slot: "gloves" }],
  [/\bboots?\b/i, { slot: "boots" }],
  [/\bamulets?\b/i, { slot: "amulet" }],
  [/\brings?\b/i, { itemClass: "Rings" }],
  [/\bbelts?\b/i, { slot: "belt" }],
];

/** The slot or item class a player's word for a kind of gear means. Weapons and flasks aren't compared with what is remembered. */
export function slotFromWords(words: string | undefined): { slot?: EquipmentSlot; itemClass?: string } | undefined {
  if (!words) return undefined;
  return SLOT_WORDS.find(([re]) => re.test(words))?.[1];
}

export interface MemoryRef {
  /** `memory:helmet`: what the model writes in [[compare:item1,memory:helmet]]. */
  ref: string;
  slot: EquipmentSlot;
  raw: string;
  /** "your helmet, shown 2 hours ago". */
  label: string;
}

/** Every recent remembered item, with a ref a component can use. Aging and old ones get none. */
export function memoryRefs(file: MemoryFile, o: { now: number; characterName?: string; level?: number }): MemoryRef[] {
  return EQUIPMENT_SLOTS.flatMap((slot) =>
    baselineFor(file, { slot }, { now: o.now, ...(o.characterName !== undefined ? { characterName: o.characterName } : {}), ...(o.level !== undefined ? { level: o.level } : {}) }).map((b) => ({
      ref: `memory:${slot}`,
      slot,
      raw: b.raw,
      label: `your ${SLOT_LABELS[slot].toLowerCase()}, ${b.age.replace(/ at level \d+$/, "")}`,
    })),
  );
}

export interface RememberedBaseline {
  report: ItemReport;
  /** "your helmet, shown 2 hours ago": what the Market card calls it. */
  label: string;
}

/**
 * A recent remembered item to compare with when none of that kind is attached. Aging and old ones are never used (baselineFor). `analyze`
 * reads the remembered text again, as an attached item would be.
 */
export function rememberedBaseline(
  file: MemoryFile,
  words: string | undefined,
  o: { now: number; characterName?: string; level?: number; analyze: (raw: string) => ItemReport | undefined },
): RememberedBaseline | undefined {
  const target = slotFromWords(words);
  if (!target) return undefined;
  const [first] = baselineFor(file, target, { now: o.now, ...(o.characterName !== undefined ? { characterName: o.characterName } : {}), ...(o.level !== undefined ? { level: o.level } : {}) });
  const report = first && o.analyze(first.raw);
  return first && report ? { report, label: `your ${SLOT_LABELS[first.slot].toLowerCase()}, ${first.age.replace(/ at level \d+$/, "")}` } : undefined;
}
