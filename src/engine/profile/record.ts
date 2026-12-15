import { gemProblemLog, looksLikeGem, parseGem } from "../gem/parse";
import { parseItem } from "../item/parse";
import { blocksOffhand, setSlot, SLOT_LABELS, slotChoices } from "./profile";
import { addSupport, findSkill, hasSupport, saveSkill, skillKey } from "./skills";
import { SLOTS, type Profile, type SlotId } from "./types";

/**
 * Gear recording: the player presses the hotkey over each piece and every item goes straight to its slot.
 * This file is the pure part: which slot an item gets, undo, and when the checklist is complete.
 *
 * A session only counts what it recorded itself, so gear saved earlier never blocks a slot: the second
 * ring of a new session replaces whatever Ring 2 held before.
 */

export interface RecordSession {
  /** Slots saved during this session. */
  filled: SlotId[];
  /** Skills saved or updated this session, by key. */
  skills: string[];
  /** The skill the next supports go to: the one recorded most recently this session. */
  target?: string;
  /** Supports recorded this session, as `supportedKey` writes them. Older ones make room for new ones when the sockets are full. */
  supported: string[];
  /** Supports saved this session. */
  supportCount: number;
  /** The most recent save, so it can be undone. */
  last?: { label: string; name: string; slot?: SlotId; before: Profile; sessionBefore: SessionState };
}
type SessionState = Omit<RecordSession, "last">;

export function newRecordSession(): RecordSession {
  return { filled: [], skills: [], supported: [], supportCount: 0 };
}

export type RecordResult =
  | { ok: true; profile: Profile; session: RecordSession; slot?: SlotId; name: string; label: string; note?: string }
  | { ok: false; message: string; unreadable?: ReturnType<typeof gemProblemLog> };

const state = (s: RecordSession): SessionState => ({ filled: s.filled, skills: s.skills, ...(s.target ? { target: s.target } : {}), supported: s.supported, supportCount: s.supportCount });

const RINGS: SlotId[] = ["ring1", "ring2"];

/**
 * Does the weapon in set 1 or 2 (the number) leave no room for an off-hand (of this class, if given)?
 * A bow still takes a quiver.
 */
function twoHandedSet(profile: Profile, set: 1 | 2, offhandClass?: string): boolean {
  const slot: SlotId = set === 1 ? "weapon1" : "weapon2";
  const entry = profile.gear[slot];
  return !!entry && blocksOffhand(entry.item.itemClass, offhandClass);
}

/**
 * The slot an item class goes to next: rings fill Ring 1 then Ring 2, weapons fill set 1 then set 2,
 * off-hands fill the first set without a two-hander. Single-slot classes (helmet, belt...) always use their
 * slot, so scanning a better one replaces the first. Undefined when there is nowhere to put it.
 */
export function pickSlot(profile: Profile, session: RecordSession, itemClass: string): SlotId | undefined {
  const choices = slotChoices(itemClass);
  if (choices.length === 1) return choices[0];
  const free = choices.filter((s) => !session.filled.includes(s));
  if (choices[0] === "offhand1") return free.find((s) => !twoHandedSet(profile, s === "offhand1" ? 1 : 2, itemClass));
  return free[0];
}

/** Save an item to the slot it gets, with no questions asked. */
export function recordItem(profile: Profile, session: RecordSession, raw: string, now: number): RecordResult {
  let item;
  try {
    item = parseItem(raw);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "That isn't an item." };
  }
  const choices = slotChoices(item.itemClass);
  if (!choices.length) return { ok: false, message: `${item.itemClass} isn't something you equip.` };
  const same = choices.find((s) => profile.gear[s]?.raw === raw);
  if (same && session.filled.includes(same)) return { ok: false, message: `Already saved as ${SLOT_LABELS[same]}.` };
  // Something already recorded earlier stays in its slot; otherwise the next free one.
  const slot = same ?? pickSlot(profile, session, item.itemClass);
  if (!slot) {
    const where = choices.every((s) => RINGS.includes(s)) ? "Both rings" : "Every slot for that";
    return { ok: false, message: `${where} already recorded this session.` };
  }
  let next = setSlot(profile, slot, raw, now, item);
  // An off-hand scanned before its weapon went to set 1. If a two-hander now takes that set, it belongs to set 2.
  if (slot === "weapon1" && session.filled.includes("offhand1") && !next.gear.offhand1 && !next.gear.offhand2) {
    next = { ...next, gear: { ...next.gear, offhand2: profile.gear.offhand1 } };
    session = { ...session, filled: [...session.filled, "offhand2"] };
  }
  // A two-hander empties its set's off-hand, so that slot no longer counts as filled either.
  const filled = [...session.filled.filter((s) => s === slot || next.gear[s]), slot].filter((s, i, all) => all.indexOf(s) === i);
  const name = item.name ?? item.baseType;
  return { ok: true, profile: next, session: { ...state(session), filled, last: { label: SLOT_LABELS[slot], name, slot, before: profile, sessionBefore: state(session) } }, slot, name, label: SLOT_LABELS[slot] };
}

/** One press while recording: a copied gem goes to the skills, anything else is gear. */
export function recordCopy(profile: Profile, session: RecordSession, raw: string, now: number): RecordResult {
  return looksLikeGem(raw) ? recordGem(profile, session, raw, now) : recordItem(profile, session, raw, now);
}

const NO_SKILL = "Press on the skill first, then its supports.";

const supportedKey = (skill: string, support: string): string => `${skillKey(skill)}|${skillKey(support)}`;

/** Supports go to this saved skill from now on, as if it had just been recorded. */
export function aimAt(session: RecordSession, profile: Profile, skill: string): RecordSession {
  const found = findSkill(profile, skill);
  return found ? { ...session, target: skillKey(found.gem.gem.name) } : session;
}

/** Save a copied gem: a skill is added or updated, a support goes to the skill recorded most recently this session. */
export function recordGem(profile: Profile, session: RecordSession, raw: string, now: number): RecordResult {
  const gem = parseGem(raw);
  if (gem.kind === "unknown" || !gem.name) {
    return { ok: false, message: "Couldn't tell whether that gem is a skill or a support.", unreadable: gemProblemLog(gem) };
  }
  if (gem.kind === "skill") {
    const saved = saveSkill(profile, raw, now, gem);
    const key = skillKey(gem.name);
    const next: SessionState = { ...state(session), skills: session.skills.includes(key) ? session.skills : [...session.skills, key], target: key };
    const label = saved.updated ? "a skill (updated)" : "a skill";
    return { ok: true, profile: saved.profile, session: { ...next, last: { label, name: gem.name, before: profile, sessionBefore: state(session) } }, name: gem.name, label };
  }
  return recordSupportName(profile, session, gem.name, now, raw);
}

/**
 * A support, by name (read off the screen, picked, or copied from a loose gem), goes to the skill recorded most recently
 * this session. Recording a whole skill again replaces all its old supports, one by one, once the sockets are full.
 */
export function recordSupportName(profile: Profile, session: RecordSession, name: string, now: number, raw?: string): RecordResult {
  const skill = session.target ? findSkill(profile, session.target) : undefined;
  if (!skill) return { ok: false, message: NO_SKILL };
  const keep = (support: string): boolean => session.supported.includes(supportedKey(skill.gem.gem.name, support));
  if (keep(name) && hasSupport(skill, name)) return { ok: false, message: `${name} is already saved on ${skill.gem.gem.name}.` };
  const next = addSupport(profile, skill.gem.gem.name, name, now, { ...(raw ? { raw } : {}), keep });
  const after = findSkill(next, skill.gem.gem.name)!;
  const sockets = skill.gem.gem.supportSockets;
  const note = sockets > 0 && after.supports.length > sockets ? `${skill.gem.gem.name} has ${sockets} support socket${sockets === 1 ? "" : "s"}, and ${after.supports.length} supports are saved on it.` : undefined;
  const label = `a support for ${skill.gem.gem.name}`;
  const sessionNext: SessionState = { ...state(session), supported: [...session.supported, supportedKey(skill.gem.gem.name, name)], supportCount: session.supportCount + 1 };
  return { ok: true, profile: next, session: { ...sessionNext, last: { label, name, before: profile, sessionBefore: state(session) } }, name, label, ...(note ? { note } : {}) };
}

/** Revert the last save. Undefined when there is nothing to undo. */
export function undoRecord(session: RecordSession): { profile: Profile; session: RecordSession } | undefined {
  if (!session.last) return undefined;
  return { profile: session.last.before, session: { ...session.last.sessionBefore } };
}

export interface GearRow {
  slot: SlotId;
  label: string;
  /** "new": saved this session. "saved": from before. "unused": an off-hand behind a two-hander. */
  state: "new" | "saved" | "empty" | "unused";
  name?: string;
}

/** Every slot with what's saved in it. `session` marks what was recorded just now. */
export function gearRows(profile: Profile, session?: RecordSession): GearRow[] {
  return SLOTS.map((slot) => {
    const entry = profile.gear[slot];
    const label = SLOT_LABELS[slot];
    if (entry) return { slot, label, state: session?.filled.includes(slot) ? "new" : "saved", name: entry.item.name ?? entry.item.baseType };
    const weapon = slot === "offhand1" ? profile.gear.weapon1 : slot === "offhand2" ? profile.gear.weapon2 : undefined;
    return { slot, label, state: weapon && blocksOffhand(weapon.item.itemClass) ? "unused" : "empty" };
  });
}

/** Did this session save anything? Leaving with nothing saved shows no summary. */
export function savedAnything(session: RecordSession): boolean {
  return session.filled.length > 0 || session.skills.length > 0 || session.supportCount > 0;
}

/** "Saved 9 items, 2 skills, 7 supports", or a nudge when nothing was saved. */
export function recordingSummary(session: RecordSession): string {
  const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = [
    session.filled.length ? count(session.filled.length, "item") : "",
    session.skills.length ? count(session.skills.length, "skill") : "",
    session.supportCount ? count(session.supportCount, "support") : "",
  ].filter(Boolean);
  return parts.length ? `Saved ${parts.join(", ")}` : "Nothing saved";
}
