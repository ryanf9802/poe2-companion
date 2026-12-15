import { parseItem } from "../item/parse";
import { blocksOffhand, setSlot, SLOT_LABELS, slotChoices } from "./profile";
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
  /** The most recent save, so it can be undone. */
  last?: { slot: SlotId; name: string; before: Profile; filledBefore: SlotId[] };
}

export function newRecordSession(): RecordSession {
  return { filled: [] };
}

export type RecordResult =
  | { ok: true; profile: Profile; session: RecordSession; slot: SlotId; name: string }
  | { ok: false; message: string };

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
  return { ok: true, profile: next, session: { filled, last: { slot, name, before: profile, filledBefore: session.filled } }, slot, name };
}

/** Revert the last save. Undefined when there is nothing to undo. */
export function undoRecord(session: RecordSession): { profile: Profile; session: RecordSession } | undefined {
  if (!session.last) return undefined;
  return { profile: session.last.before, session: { filled: session.last.filledBefore } };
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

/** "Saved 9 items", or a nudge when nothing was saved. */
export function recordingSummary(session: RecordSession): string {
  const n = session.filled.length;
  return n ? `Saved ${n} item${n === 1 ? "" : "s"}` : "Nothing saved";
}
