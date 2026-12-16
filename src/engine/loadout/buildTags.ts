// What a build's damage is made of, from the player's own build line and the skills it names (found in the game data's skill table).
// Only what is clear: a tag is set when the text or a named skill says so, and a modifier is called dead for the build only when its
// kind of damage is absent from every tag (see deadReason).

export interface BuildTags {
  physical: boolean;
  fire: boolean;
  cold: boolean;
  lightning: boolean;
  chaos: boolean;
  elemental: boolean;
  attack: boolean;
  spell: boolean;
  melee: boolean;
  projectile: boolean;
  minion: boolean;
  /** Nothing about the damage was found: no modifier is judged against it. */
  known: boolean;
}

const EMPTY: BuildTags = { physical: false, fire: false, cold: false, lightning: false, chaos: false, elemental: false, attack: false, spell: false, melee: false, projectile: false, minion: false, known: false };

/** The tags of a skill gem, as the game data's skill table lists them ("Attack", "Melee", "Fire"...). */
export type SkillTagLookup = (name: string) => string[] | undefined;

const WORDS: Array<[RegExp, Array<keyof BuildTags>]> = [
  [/\bphys(?:ical)?\b/i, ["physical"]],
  [/\bfire\b|\bburn|\bignite/i, ["fire", "elemental"]],
  [/\bcold\b|\bfreez|\bchill/i, ["cold", "elemental"]],
  [/\blightning\b|\bshock\b/i, ["lightning", "elemental"]],
  [/\belemental\b/i, ["elemental"]],
  [/\bchaos\b|\bpoison/i, ["chaos"]],
  [/\bbleed|\bbleeding\b/i, ["physical", "attack"]],
  [/\bmelee\b|\bstrikes?\b|\bslam|\bshapeshift|\b(?:two[- ]?hand(?:ed)?|one[- ]?hand(?:ed)?|short sword|sword|axe|mace|spear|buckler|parry|flail)s?\b/i, ["melee", "attack"]],
  [/\battacks?\b/i, ["attack"]],
  [/\bspells?\b|\bcaster\b|\bcasting\b/i, ["spell"]],
  [/\b(?:bows?|crossbows?|projectiles?)\b/i, ["projectile", "attack"]],
  [/\bminions?\b|\bsummon|\bzombie|\bskeleton/i, ["minion"]],
];

/** Tags from the build text and from skills named in it. `skillNames` are the skill names to look for in the text (longest first). */
export function buildTags(text: string | undefined, skills?: { names: readonly string[]; tags: SkillTagLookup }): BuildTags {
  const tags: BuildTags = { ...EMPTY };
  if (!text?.trim()) return tags;
  for (const [re, keys] of WORDS) if (re.test(text)) for (const k of keys) tags[k] = true;
  const lower = text.toLowerCase();
  for (const name of skills?.names ?? []) {
    if (!lower.includes(name.toLowerCase())) continue;
    for (const t of skills!.tags(name) ?? []) {
      const k = t.toLowerCase();
      if (k === "physical" || k === "fire" || k === "cold" || k === "lightning" || k === "chaos") {
        tags[k] = true;
        if (k === "fire" || k === "cold" || k === "lightning") tags.elemental = true;
      } else if (k === "attack" || k === "melee" || k === "spell" || k === "projectile") tags[k] = true;
      else if (k === "strike") tags.melee = tags.attack = true;
    }
  }
  tags.known = tags.physical || tags.fire || tags.cold || tags.lightning || tags.chaos || tags.elemental || tags.attack || tags.spell || tags.melee || tags.projectile || tags.minion;
  return tags;
}

const FLAT_ADDED = /^adds [\d.]+ to [\d.]+ (?:fire|cold|lightning|chaos) damage\b/;

/** A flat added elemental (or chaos) damage line the build doesn't focus on: real damage, so only "minor", never a reason to replace a piece. */
export function minorReason(line: string, tags: BuildTags): string | undefined {
  const m = FLAT_ADDED.exec(line.toLowerCase());
  if (!m || !tags.known) return undefined;
  const type = /(fire|cold|lightning|chaos) damage/.exec(m[0])![1] as "fire" | "cold" | "lightning" | "chaos";
  return tags[type] || (type !== "chaos" && tags.elemental) ? undefined : `flat ${type} damage: real damage, just not this build's focus`;
}

/**
 * Why a modifier does nothing for a build, or undefined. Only clear mismatches: a kind of damage or a kind of skill the build doesn't
 * use, and the modifiers that are never power (light radius, item rarity). Mana, attributes and defences are never called dead.
 */
export function deadReason(line: string, tags: BuildTags): string | undefined {
  const t = line.toLowerCase();
  if (/light radius/.test(t)) return "light radius adds no power";
  if (/rarity of items found/.test(t)) return "item rarity finds more items but adds no power";
  if (!tags.known) return undefined;
  // "Adds 7 to 8 Cold Damage" is real damage on a weapon, a ring or gloves, just not the build's focus: minor (minorReason), never dead.
  if (FLAT_ADDED.test(t)) return undefined;
  // "increased Chaos Damage", "Adds # to # Cold Damage": damage of a type the build doesn't deal.
  const typed = /\b(chaos|fire|cold|lightning)\b[^.]*\bdamage\b|\bdamage\b[^.]*\b(chaos|fire|cold|lightning)\b/.exec(t);
  if (typed && !/resistance|penetrat|taken|reduc|leech|recoup|convert|gain(?:ed)? as|extra/.test(t)) {
    const type = (typed[1] ?? typed[2]) as "chaos" | "fire" | "cold" | "lightning";
    if (!tags[type] && !(type !== "chaos" && tags.elemental && /elemental/.test(t))) return `${type} damage, and the build deals none`;
  }
  if (/\bspell(?:s)?\b[^.]*\b(damage|skills?|speed)\b|\bcast speed\b/.test(t) && tags.attack && !tags.spell && !/minion/.test(t)) return "a spell modifier on an attack build";
  if (/\battack(?:s)?\b[^.]*\b(damage|speed)\b|\bdamage to attacks\b/.test(t) && tags.spell && !tags.attack) return "an attack modifier on a spell build";
  // A build whose damage is its minions': the player's own attacks add nothing.
  if (/\battack speed\b|\bdamage to attacks\b|\bmelee\b/.test(t) && tags.minion && !tags.attack && !tags.melee && !/\bminions?\b/.test(t)) return "an attack modifier on a build that deals its damage with minions";
  if (/\bminions?\b/.test(t) && !tags.minion && !/\bminion\b.*\bresist/.test(t)) return "a minion modifier on a build with no minions";
  if (/\bprojectile\b|\bwith bows?\b/.test(t) && tags.melee && !tags.projectile) return "a projectile modifier on a melee build";
  return undefined;
}
