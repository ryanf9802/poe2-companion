import { matchSupportName, normalizeName, type ScreenLine } from "./screenName";

/**
 * Skills that don't come from a gem: the attack a weapon gives (Sword Slash), Parry, an ascendancy's skills. The game can't
 * copy them, but they take supports like any other, so Record mode reads their names off the screen or offers them as buttons.
 * Names, tags and descriptions come from the game data.
 */
export interface GrantedSkill {
  name: string;
  description: string;
  tags: string[];
  /** Given by the equipped weapon or off-hand, not by an ascendancy or a unique. */
  fromWeapon: boolean;
}

interface SkillRow {
  name?: unknown;
  kind?: unknown;
  source?: unknown;
  description?: unknown;
  tags?: unknown;
}

const SOURCES = new Set(["weapon", "ascendancy", "item"]);

export function grantedSkillsFrom(rows: readonly SkillRow[]): GrantedSkill[] {
  return rows
    .filter((r) => r.kind !== "support" && SOURCES.has(String(r.source)) && typeof r.name === "string")
    .map((r) => ({ name: String(r.name), description: String(r.description ?? ""), tags: Array.isArray(r.tags) ? r.tags.map(String) : [], fromWeapon: r.source === "weapon" }));
}

/** Text in the shape of a copied gem, so it is stored and read back like one. It has no level and no socket count: the screen name is all we have. */
export function grantedSkillText(s: GrantedSkill): string {
  return ["Item Class: Skill Gems", "Rarity: Gem", s.name, "--------", ...(s.tags.length ? [s.tags.join(", ")] : []), "Granted By: Equipment or class", "--------", s.description].join("\n");
}

/** "Two Hand Swords" -> "Sword", "Quarterstaves" -> "Quarterstaff". */
const weaponWord = (itemClass: string): string => (itemClass.trim().split(/\s+/).pop() ?? "").replace(/staves$/i, "staff").replace(/s$/i, "");

/** The attacks the recorded weapons and off-hands give, found by the weapon type named in the skill's description. */
export function grantedByWeapons(granted: readonly GrantedSkill[], itemClasses: readonly string[]): GrantedSkill[] {
  const words = [...new Set(itemClasses.map(weaponWord).filter(Boolean))];
  return granted.filter((g) => g.fromWeapon && words.some((w) => new RegExp(`\\b${w}s?\\b`, "i").test(g.description)));
}

/** How near the cursor a bare name has to be to count without its description. */
const NEAR = 120;

/**
 * The granted skill under the cursor. The skills panel lists names too, so a name counts only when its tooltip is open
 * (the description was read as well) or it is right by the cursor: a support that couldn't be read must not be taken for a
 * skill listed somewhere else in the panel.
 */
export function matchGrantedSkill(lines: ScreenLine[], cursor: { x: number; y: number }, granted: readonly GrantedSkill[]): GrantedSkill | undefined {
  const text = normalizeName(lines.map((l) => l.text).join(" ")).replace(/ /g, "");
  const described = granted.filter((g) => {
    const opening = normalizeName(g.description).split(" ").slice(0, 4).join("");
    return opening.length >= 10 && text.includes(opening);
  });
  const near = lines.filter((l) => Math.hypot(Math.max(l.x - cursor.x, 0, cursor.x - (l.x + l.w)), Math.max(l.y - cursor.y, 0, cursor.y - (l.y + l.h))) <= NEAR);
  for (const [where, among] of [[lines, described], [near, granted]] as const) {
    const m = matchSupportName([...where], cursor, among.map((g) => g.name));
    if (m.kind === "match") return among.find((g) => g.name === m.name);
  }
  return undefined;
}
