import { levelText, requirementsText } from "../gem/describe";
import { parseGem } from "../gem/parse";
import { normalizeName } from "../gem/screenName";
import type { ParsedGem } from "../gem/types";
import { formatAge, isStale } from "./profile";
import type { Profile, SkillEntry, SupportEntry } from "./types";

/** How skills are told apart: by name, ignoring case. A skill is saved once. */
export const skillKey = (name: string): string => normalizeName(name);

export function findSkill(profile: Profile, name: string): SkillEntry | undefined {
  const key = skillKey(name);
  return profile.skills.find((s) => skillKey(s.gem.gem.name) === key);
}

export const hasSupport = (skill: SkillEntry, name: string): boolean => skill.supports.some((s) => skillKey(s.name) === skillKey(name));

/** Save a copied skill gem. A skill that is already saved is updated in place and keeps its supports and its position. */
export function saveSkill(profile: Profile, raw: string, now: number, parsed?: ParsedGem): { profile: Profile; updated: boolean; gem: ParsedGem } {
  const gem = parsed ?? parseGem(raw);
  if (gem.kind !== "skill") throw new Error(gem.kind === "support" ? `${gem.name} is a support gem, not a skill.` : "Couldn't tell whether that is a skill gem or a support gem.");
  const entry = { raw: gem.raw, gem, syncedAt: now, ...(profile.character ? { syncedLevel: profile.character.level } : {}) };
  const i = profile.skills.findIndex((s) => skillKey(s.gem.gem.name) === skillKey(gem.name));
  if (i < 0) return { profile: { ...profile, skills: [...profile.skills, { gem: entry, supports: [] }] }, updated: false, gem };
  const skills = profile.skills.map((s, j) => (j === i ? { ...s, gem: entry } : s));
  return { profile: { ...profile, skills }, updated: true, gem };
}

function newSupport(profile: Profile, name: string, now: number, raw?: string): SupportEntry {
  const gem = raw ? parseGem(raw) : undefined;
  return { name, ...(raw && gem ? { raw: gem.raw, gem } : {}), syncedAt: now, ...(profile.character ? { syncedLevel: profile.character.level } : {}) };
}

/** "Rapid Attacks II" and "Rapid Attacks I" are the same support in another tier: a skill holds one of them. */
const familyKey = (name: string): string => skillKey(name.replace(/\s+(I{1,3}|IV|V)$/, ""));

/**
 * Put a support in a skill's sockets. One already there with the same name, or another tier of it, is replaced. `keep`
 * (while recording) says which supports are known to be current: when the sockets are full, the first of the others
 * makes room. Nothing is removed while there is room, so recording one support never loses the rest.
 */
export function addSupport(profile: Profile, skillName: string, supportName: string, now: number, opts: { raw?: string; keep?: (support: string) => boolean } = {}): Profile {
  const skill = findSkill(profile, skillName);
  if (!skill) throw new Error(`${skillName} isn't one of your saved skills.`);
  const entry = newSupport(profile, supportName, now, opts.raw);
  const same = skill.supports.findIndex((s) => skillKey(s.name) === skillKey(supportName));
  const i = same >= 0 ? same : skill.supports.findIndex((s) => familyKey(s.name) === familyKey(supportName));
  const sockets = skill.gem.gem.supportSockets; // 0: not known (a skill without a gem), so nothing is swapped out
  const oldest = i < 0 && opts.keep && sockets > 0 && skill.supports.length >= sockets ? skill.supports.findIndex((s) => !opts.keep!(s.name)) : -1;
  const kept = skill.supports.filter((_, j) => j !== oldest);
  const supports = i < 0 ? [...kept, entry] : kept.map((s, j) => (j === i ? entry : s));
  return { ...profile, skills: profile.skills.map((s) => (s === skill ? { ...s, supports } : s)) };
}

export function removeSkill(profile: Profile, name: string): Profile {
  const key = skillKey(name);
  return { ...profile, skills: profile.skills.filter((s) => skillKey(s.gem.gem.name) !== key) };
}

export function removeSupport(profile: Profile, skillName: string, supportName: string): Profile {
  const skill = findSkill(profile, skillName);
  if (!skill) return profile;
  const supports = skill.supports.filter((s) => skillKey(s.name) !== skillKey(supportName));
  return { ...profile, skills: profile.skills.map((s) => (s === skill ? { ...s, supports } : s)) };
}

/** Is this skill probably out of date? Its gem or any support was saved long ago or many levels back. */
export function skillStale(profile: Profile, skill: SkillEntry, now: number): boolean {
  return isStale(profile, skill.gem, now) || skill.supports.some((s) => isStale(profile, s, now));
}

/** How long ago the oldest part of the skill was saved. */
export function skillAge(skill: SkillEntry, now: number): string {
  return formatAge(Math.min(skill.gem.syncedAt, ...skill.supports.map((s) => s.syncedAt)), now);
}

export interface SkillRow {
  name: string;
  level?: number;
  quality?: number;
  sockets: number;
  supports: string[];
  /** Saved this recording session. */
  state: "new" | "saved";
  /** The skill that the next supports go to. */
  target: boolean;
  stale: boolean;
  age: string;
}

/** The skills as the gear-and-gems view lists them. `session` marks what was recorded just now. */
export function skillRows(profile: Profile, session: { skills: string[]; target?: string } | undefined, now: number): SkillRow[] {
  return profile.skills.map((s) => ({
    name: s.gem.gem.name,
    ...(s.gem.gem.level !== undefined ? { level: s.gem.gem.level } : {}),
    ...(s.gem.gem.quality ? { quality: s.gem.gem.quality } : {}),
    sockets: s.gem.gem.supportSockets,
    supports: s.supports.map((x) => x.name),
    state: session?.skills.includes(skillKey(s.gem.gem.name)) ? "new" : "saved",
    target: !!session?.target && session.target === skillKey(s.gem.gem.name),
    stale: skillStale(profile, s, now),
    age: skillAge(s, now),
  }));
}

/** What the small gem card shows for a hovered gem, and what it can do. */
export interface GemPeek {
  name: string;
  kind: "skill" | "support" | "unknown";
  tags: string[];
  level?: string;
  quality?: number;
  cost?: string;
  reservation?: string;
  sockets?: number;
  requires: string;
  weapons: string[];
  description?: string;
  /** A skill the player has saved: its supports and how current it is. */
  owned?: { supports: string[]; free: number; age: string; stale: boolean; sameAsSaved: boolean };
  /** For a support: the saved skills it could go into. */
  targets: Array<{ name: string; has: boolean }>;
}

export function gemPeek(gem: ParsedGem, profile: Profile | undefined, now: number): GemPeek {
  const saved = profile && gem.kind === "skill" ? findSkill(profile, gem.name) : undefined;
  return {
    name: gem.name,
    kind: gem.kind,
    tags: gem.tags,
    ...(levelText(gem) ? { level: levelText(gem)!.replace(/^level /, "") } : {}),
    ...(gem.quality !== undefined ? { quality: gem.quality } : {}),
    ...(gem.cost ? { cost: gem.cost } : {}),
    ...(gem.reservation ? { reservation: gem.reservation } : {}),
    ...(gem.kind === "skill" ? { sockets: gem.supportSockets } : {}),
    requires: requirementsText(gem),
    weapons: gem.weapons,
    ...(gem.description ? { description: gem.description } : {}),
    ...(saved && profile
      ? { owned: { supports: saved.supports.map((s) => s.name), free: Math.max(0, saved.gem.gem.supportSockets - saved.supports.length), age: skillAge(saved, now), stale: skillStale(profile, saved, now), sameAsSaved: saved.gem.raw === gem.raw } }
      : {}),
    targets: gem.kind === "support" && profile ? profile.skills.map((s) => ({ name: s.gem.gem.name, has: hasSupport(s, gem.name) })) : [],
  };
}
