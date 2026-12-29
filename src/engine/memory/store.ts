import { parseGem } from "../gem/parse";
import { looksLikeItem, parseItem } from "../item/parse";
import {
  BUILD_KEYS,
  CHARACTER_SECTIONS,
  GOAL_KEYS,
  PASSIVE_KEYS,
  PREFERENCE_KEYS,
  SLOT_LABELS,
  blocksOffhand,
  emptyMemory,
  entryId,
  entryLabel,
  slotChoices,
  type BuildKey,
  type Entries,
  type Entry,
  type EquipmentSlot,
  type GoalKey,
  type MemoryFile,
  type Owner,
  type PassiveKey,
  type PreferenceKey,
  type Section,
  type Source,
} from "./types";
import { NOT_A_CLAIM_REASON, NOT_A_FACT_REASON, quoteClaimsSetup, quoteStatesFact } from "./claim";
import { MAX_NAME, MAX_QUOTE, MAX_RAW, MAX_SUPPORTS, MAX_TEXT, cleanRaw, cleanText, isAttached, quoteIsReal } from "./validate";

// ---- whose memory ----

export function entriesOf(file: MemoryFile, owner: Owner): Entries {
  if (owner.scope === "companion") return file.companion;
  if (owner.scope === "unassigned") return file.unassigned;
  return file.characters[owner.name]?.entries ?? {};
}

function ownerKey(owner: Owner): string {
  return owner.scope === "character" ? `character:${owner.name}` : owner.scope;
}

function withEntries(file: MemoryFile, owner: Owner, entries: Entries): MemoryFile {
  if (owner.scope === "companion") return { ...file, companion: entries };
  if (owner.scope === "unassigned") return { ...file, unassigned: entries };
  const character = file.characters[owner.name];
  if (!character) return file;
  return { ...file, characters: { ...file.characters, [owner.name]: { ...character, entries } } };
}

/**
 * The player is now this character (the log, or the player choosing). Creates it if new, keeps its level current, and
 * moves what was learned before any character was known into it, never overwriting an entry it already has.
 */
export function setCharacter(file: MemoryFile, who: { name: string; className: string; level?: number }): MemoryFile {
  const name = cleanText(who.name).slice(0, MAX_NAME);
  if (!name) return file;
  const existing = file.characters[name];
  const entries = { ...file.unassigned, ...(existing?.entries ?? {}) };
  const level = who.level ?? existing?.level;
  return {
    ...file,
    characters: {
      ...file.characters,
      [name]: {
        name,
        className: cleanText(who.className).slice(0, MAX_NAME) || existing?.className || "",
        ...(level !== undefined ? { level } : {}),
        entries,
      },
    },
    unassigned: {},
  };
}

// ---- remembering ----

interface Provenance {
  source: Source;
  /** The player's own words. Always required; it must occur in a player message, and for equipment and skills read as a claim about their own setup. */
  quote?: string;
}

/**
 * What the model (or the app) asks to save. Each one has a fixed place; there is nowhere for anything else.
 * A key that isn't in the lists is refused at run time, whatever the types say.
 */
export type Proposal = Provenance &
  (
    | { section: "preferences"; key: PreferenceKey; value: string }
    | { section: "build"; key: BuildKey; value: string }
    /** `slot` may be left out: a ring or charm then takes a free slot, a weapon a free set. */
    | { section: "equipment"; slot?: EquipmentSlot; raw: string }
    /** With `raw` (an attached gem) the skill is "shown"; without (an attack a weapon gives) it can only be told. Omitted `supports` keep the saved ones. */
    | { section: "skills"; name: string; weaponSet?: 1 | 2; raw?: string; supports?: string[] }
    | { section: "passives"; key: PassiveKey; value: string }
    | { section: "goals"; key: GoalKey; value: string }
  );

export interface RememberContext {
  now: number;
  /** The character being played, when known. Without one, character facts go to the unassigned bucket. */
  character?: { name: string; className: string; level?: number };
  /** Everything the player has written in this conversation. Quotes are checked against it. */
  playerMessages: string[];
  /** The raw text of the items and gems attached to the question. Item text must come from here. */
  attached: string[];
}

export interface SavedEntry {
  /** Index in the proposals. */
  index: number;
  owner: Owner;
  id: string;
  label: string;
  section: Section;
  /** True when it replaced an earlier entry in the same place. */
  replaced: boolean;
}

export interface RefusedEntry {
  index: number;
  label: string;
  reason: string;
}

/** Restores exactly the places a `remember` touched, whatever was saved since. */
export interface UndoRemember {
  restore: Array<{ owner: Owner; id: string; before?: Entry }>;
}

export interface RememberResult {
  file: MemoryFile;
  saved: SavedEntry[];
  refused: RefusedEntry[];
  undo: UndoRemember;
}

type Built = { entry: Entry } | { refuse: string };

function provenance(p: Provenance, ctx: RememberContext): { quote?: string } | { refuse: string } {
  if (p.source !== "shown" && p.source !== "told") return { refuse: "Unknown source." };
  if (p.quote === undefined || p.quote === "") return { refuse: "Every save needs the player's own words as a quote." };
  const quote = cleanText(p.quote);
  if (quote.length > MAX_QUOTE) return { refuse: "The quote is too long: quote the short part that says it." };
  if (!quoteIsReal(quote, ctx.playerMessages)) {
    return { refuse: "The quote doesn't occur in the player's own messages." };
  }
  return { quote };
}

function textValue(value: unknown): { value: string } | { refuse: string } {
  if (typeof value !== "string") return { refuse: "No value." };
  const v = cleanText(value);
  if (!v) return { refuse: "The value is empty." };
  if (v.length > MAX_TEXT) return { refuse: `The value is too long (at most ${MAX_TEXT} characters).` };
  return { value: v };
}

/** The key a skill is saved under: its name, and its weapon set when it has one. */
export function skillKey(name: string, weaponSet?: 1 | 2): string {
  return `${cleanText(name).toLowerCase()}${weaponSet ? `@${weaponSet}` : ""}`;
}

/** A gem is only valid when it came with the question. */
function buildSkill(p: Extract<Proposal, { section: "skills" }>, ctx: RememberContext, base: Omit<EntryBaseInput, "value">, saved: Entries): Built {
  if (p.weaponSet !== undefined && p.weaponSet !== 1 && p.weaponSet !== 2) return { refuse: "Weapon set must be 1 or 2." };
  let name = cleanText(p.name ?? "");
  let value = name;
  let copied = false;
  if (p.raw !== undefined) {
    if (!isAttached(p.raw, ctx.attached)) return { refuse: "The gem text isn't one attached to this question." };
    const raw = cleanRaw(p.raw);
    if (raw.length > MAX_RAW) return { refuse: "The gem text is too long." };
    const gem = parseGem(raw);
    if (gem.kind !== "skill") return { refuse: "That gem isn't a skill gem." };
    if (name && name.toLowerCase() !== gem.name.toLowerCase()) return { refuse: "The name doesn't match the attached gem." };
    name = gem.name;
    value = raw;
    copied = true;
  } else if (base.source === "shown") {
    return { refuse: "A skill can only be shown with its gem attached." };
  }
  if (!name || name.length > MAX_NAME) return { refuse: "The skill needs a name." };
  const key = skillKey(name, p.weaponSet);
  const existing = saved[`skills:${key}`];
  const stamp = { learnedAt: base.learnedAt, ...(base.level !== undefined ? { level: base.level } : {}), source: base.source };
  let supports = existing && existing.section === "skills" ? existing.supports : [];
  let supportsAt = existing && existing.section === "skills" ? existing.supportsAt : stamp;
  if (p.supports !== undefined) {
    if (p.supports.length > MAX_SUPPORTS) return { refuse: "Too many supports." };
    supports = [...new Set(p.supports.map((s) => cleanText(s)).filter(Boolean))];
    supportsAt = stamp;
    if (supports.some((s) => s.length > MAX_NAME)) return { refuse: "A support name is too long." };
  }
  return {
    entry: { ...base, value, section: "skills", key, name, ...(p.weaponSet ? { weaponSet: p.weaponSet } : {}), supports, supportsAt, copied },
  };
}

interface EntryBaseInput {
  value: string;
  learnedAt: number;
  level?: number;
  source: Source;
  quote?: string;
}

function buildEquipment(slot: EquipmentSlot, raw: string, ctx: RememberContext, base: Omit<EntryBaseInput, "value">): Built {
  if (!isAttached(raw, ctx.attached)) return { refuse: "The item text isn't one attached to this question." };
  const clean = cleanRaw(raw);
  if (clean.length > MAX_RAW) return { refuse: "The item text is too long." };
  if (!slotChoices(parseItem(clean).itemClass).includes(slot)) {
    return { refuse: `That isn't an item for the ${SLOT_LABELS[slot]} slot.` };
  }
  return { entry: { ...base, value: clean, section: "equipment", key: slot } };
}

/** Item class of a proposal's attached item, or a reason it can't be equipment. */
function itemClassOf(raw: string, ctx: RememberContext): { itemClass: string } | { refuse: string } {
  if (!isAttached(raw, ctx.attached)) return { refuse: "The item text isn't one attached to this question." };
  const clean = cleanRaw(raw);
  if (!looksLikeItem(clean)) return { refuse: "That isn't a copied item." };
  const itemClass = parseItem(clean).itemClass;
  return slotChoices(itemClass).length ? { itemClass } : { refuse: `${itemClass || "That"} isn't something we keep.` };
}

/** Pick slots for equipment proposals that name none. */
function resolveSlots(proposals: Proposal[], ctx: RememberContext, taken: Entries): Map<number, EquipmentSlot | { refuse: string }> {
  const out = new Map<number, EquipmentSlot | { refuse: string }>();
  const used = new Set<EquipmentSlot>();
  const open: Array<{ index: number; choices: EquipmentSlot[] }> = [];
  proposals.forEach((p, index) => {
    if (p.section !== "equipment") return;
    if (p.slot) {
      used.add(p.slot);
      return;
    }
    const cls = typeof p.raw === "string" ? itemClassOf(p.raw, ctx) : { refuse: "No item text." };
    if ("refuse" in cls) out.set(index, cls);
    else open.push({ index, choices: slotChoices(cls.itemClass) });
  });
  for (const { index, choices } of open) {
    const siblings = open.filter((o) => o.choices.join() === choices.join()).length;
    const free = choices.filter((s) => !used.has(s));
    let slot: EquipmentSlot | undefined;
    if (choices.length === 1) slot = choices[0];
    else if (siblings > 1) slot = free[0];
    else slot = free.find((s) => !taken[`equipment:${s}`]);
    if (!slot) {
      out.set(index, {
        refuse:
          siblings > 1
            ? "No free slot left for that in this message."
            : `Both ${choices.map((s) => SLOT_LABELS[s]).join(" and ")} are taken: ask the player which one this replaces.`,
      });
    } else {
      used.add(slot);
      out.set(index, slot);
    }
  }
  return out;
}

/**
 * Save a batch. Each proposal is saved or refused on its own. Pure: the file comes back changed, and `undo` restores
 * exactly the places this call replaced or added.
 */
export function remember(file: MemoryFile, proposals: Proposal[], ctx: RememberContext): RememberResult {
  let next = ctx.character ? setCharacter(file, ctx.character) : file;
  const characterOwner: Owner = ctx.character ? { scope: "character", name: ctx.character.name } : { scope: "unassigned" };
  const level = ctx.character?.level;
  const saved: SavedEntry[] = [];
  const refused: RefusedEntry[] = [];
  const restore = new Map<string, UndoRemember["restore"][number]>();

  const slots = resolveSlots(proposals, ctx, entriesOf(next, characterOwner));

  const put = (owner: Owner, entry: Entry) => {
    const id = entryId(entry);
    const entries = entriesOf(next, owner);
    const mark = `${ownerKey(owner)}|${id}`;
    if (!restore.has(mark)) restore.set(mark, { owner, id, ...(entries[id] ? { before: entries[id] } : {}) });
    next = withEntries(next, owner, { ...entries, [id]: entry });
  };

  proposals.forEach((p, index) => {
    const refuse = (label: string, reason: string) => refused.push({ index, label, reason });
    const section = (p as { section?: unknown }).section;
    if (!(typeof section === "string") || ![...CHARACTER_SECTIONS, "preferences"].includes(section)) {
      return refuse(String(section ?? "?"), "There's no such place in memory.");
    }
    const prov = provenance(p, ctx);
    const keyLabel = entryLabel({ section: p.section, key: (p as { key?: string }).key ?? (p as { slot?: string }).slot ?? "", name: (p as { name?: string }).name });
    if ("refuse" in prov) return refuse(keyLabel, prov.refuse);
    if (p.section === "equipment" && !quoteClaimsSetup(prov.quote ?? "", ctx.playerMessages)) {
      return refuse(keyLabel, NOT_A_CLAIM_REASON);
    }
    // A skill is the player's when they claim it as theirs or state it as a fact ("on Sandblast I have magnified area 2"); the rest are facts.
    if (p.section !== "equipment" && !(p.section === "skills" && quoteClaimsSetup(prov.quote ?? "", ctx.playerMessages)) && !quoteStatesFact(prov.quote ?? "", ctx.playerMessages)) {
      return refuse(keyLabel, p.section === "skills" ? NOT_A_CLAIM_REASON : NOT_A_FACT_REASON);
    }
    const base = { learnedAt: ctx.now, ...(level !== undefined ? { level } : {}), source: p.source, ...(prov.quote ? { quote: prov.quote } : {}) };
    const owner: Owner = p.section === "preferences" ? { scope: "companion" } : characterOwner;
    let built: Built;

    if (p.section === "equipment") {
      const slot = p.slot ?? slots.get(index);
      if (typeof slot === "object" && slot !== null) return refuse(keyLabel, slot.refuse);
      if (!slot || !(slot in SLOT_LABELS)) return refuse(keyLabel, "Unknown slot.");
      if (typeof p.raw !== "string") return refuse(SLOT_LABELS[slot], "An item must come with its copied text.");
      built = buildEquipment(slot, p.raw, ctx, base);
      if ("refuse" in built) return refuse(SLOT_LABELS[slot], built.refuse);
      // A two-hander leaves no room for the off-hand of its set.
      if (slot === "weapon1" || slot === "weapon2") {
        const offhandSlot = slot === "weapon1" ? "offhand1" : "offhand2";
        const current = entriesOf(next, owner)[`equipment:${offhandSlot}`];
        if (current && blocksOffhand(parseItem(built.entry.value).itemClass, parseItem(current.value).itemClass)) {
          const mark = `${ownerKey(owner)}|${entryId(current)}`;
          if (!restore.has(mark)) restore.set(mark, { owner, id: entryId(current), before: current });
          next = forgetEntry(next, owner, entryId(current));
        }
      }
    } else if (p.section === "skills") {
      built = buildSkill(p, ctx, base, entriesOf(next, owner));
      if ("refuse" in built) return refuse(keyLabel, built.refuse);
    } else {
      const keys: readonly string[] =
        p.section === "preferences" ? PREFERENCE_KEYS : p.section === "build" ? BUILD_KEYS : p.section === "passives" ? PASSIVE_KEYS : GOAL_KEYS;
      if (!keys.includes(p.key)) return refuse(keyLabel, "There's no such place in memory.");
      if (p.source === "shown") return refuse(keyLabel, "Only an attached item or gem can be shown.");
      const text = textValue(p.value);
      if ("refuse" in text) return refuse(keyLabel, text.refuse);
      built = { entry: { ...base, value: text.value, section: p.section, key: p.key } as Entry };
    }

    const id = entryId(built.entry);
    const replaced = id in entriesOf(next, owner);
    put(owner, built.entry);
    saved.push({ index, owner, id, label: entryLabel(built.entry), section: built.entry.section, replaced });
  });

  return { file: next, saved, refused, undo: { restore: [...restore.values()] } };
}

/** "Remembered: helmet, boots, 2 skills". */
export function describeSaved(saved: SavedEntry[]): string {
  const parts: string[] = [];
  const counts = new Map<Section, number>();
  for (const s of saved) {
    if (s.section === "equipment") parts.push(s.label.toLowerCase());
    else counts.set(s.section, (counts.get(s.section) ?? 0) + 1);
  }
  const names: Record<string, [string, string]> = {
    preferences: ["preference", "preferences"],
    build: ["build detail", "build details"],
    skills: ["skill", "skills"],
    passives: ["passive note", "passive notes"],
    goals: ["goal", "goals"],
  };
  for (const [section, n] of counts) parts.push(`${n} ${names[section]?.[n === 1 ? 0 : 1] ?? section}`);
  return parts.length ? `Remembered: ${parts.join(", ")}` : "";
}

/** Put back exactly what a `remember` replaced or added, and nothing else. */
export function undoRemember(file: MemoryFile, undo: UndoRemember): MemoryFile {
  let next = file;
  for (const { owner, id, before } of undo.restore) {
    if (owner.scope === "character" && !next.characters[owner.name]) continue;
    const entries = { ...entriesOf(next, owner) };
    if (before) entries[id] = before;
    else delete entries[id];
    next = withEntries(next, owner, entries);
  }
  return next;
}

// ---- forgetting ----

export function forgetEntry(file: MemoryFile, owner: Owner, id: string): MemoryFile {
  const entries = { ...entriesOf(file, owner) };
  if (!(id in entries)) return file;
  delete entries[id];
  return withEntries(file, owner, entries);
}

export function forgetSection(file: MemoryFile, owner: Owner, section: Section): MemoryFile {
  const entries = Object.fromEntries(Object.entries(entriesOf(file, owner)).filter(([, e]) => e.section !== section));
  return withEntries(file, owner, entries);
}

/** The character and everything remembered about them. */
export function forgetCharacter(file: MemoryFile, name: string): MemoryFile {
  if (!(name in file.characters)) return file;
  const characters = { ...file.characters };
  delete characters[name];
  return { ...file, characters };
}

export function forgetCompanion(file: MemoryFile): MemoryFile {
  return { ...file, companion: {} };
}

export function forgetUnassigned(file: MemoryFile): MemoryFile {
  return { ...file, unassigned: {} };
}

export function forgetAll(): MemoryFile {
  return emptyMemory();
}
