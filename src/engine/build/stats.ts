// Reading a passive's stat ids (decision 0032): which build facets a stat is about. The export gives each passive its stat ids
// (`fire_damage_+%`, `warcry_speed_+%`, `area_of_effect_+%_if_enemy_stunned_with_two_handed_melee_weapon_recently`). Their words are mapped
// to facets by the explicit table below, and the same table reads the effect text for a passive that has no ids. Nothing here is a model.

export type Domain = "offence" | "defence" | "utility";

export interface Hit {
  facet: string;
  /** The stat does nothing unless the build has the facet (a weapon class, a kind of damage, spells...). */
  gate: boolean;
}

export interface StatRead {
  domain: Domain;
  hits: Hit[];
  /** "Gain X% of Physical Damage as Fire": the build needs the first to make use of it. */
  conversion?: { from: string; to: string };
  /** The stat names no facet at all: damage, speed and the like that every build can use. */
  generic: boolean;
}

/** Facets a stat can only use when the build has them: judged only for a respect of the build that is known (BuildFacets.known). */
export const GATES: Record<string, "damage" | "kind" | "weapon" | "hands"> = {
  physical: "damage",
  fire: "damage",
  cold: "damage",
  lightning: "damage",
  chaos: "damage",
  elemental: "damage",
  attack: "kind",
  spell: "kind",
  melee: "kind",
  projectile: "kind",
  minion: "kind",
  totem: "kind",
  trap: "kind",
  companion: "kind",
  shapeshift: "kind",
  herald: "kind",
  banner: "kind",
  grenade: "kind",
  hazard: "kind",
  curse: "kind",
  mark: "kind",
  sword: "weapon",
  axe: "weapon",
  mace: "weapon",
  spear: "weapon",
  bow: "weapon",
  crossbow: "weapon",
  quarterstaff: "weapon",
  dagger: "weapon",
  flail: "weapon",
  wand: "weapon",
  sceptre: "weapon",
  staff: "weapon",
  talisman: "weapon",
  two_handed: "hands",
  one_handed: "hands",
  dual_wielding: "hands",
  shield: "hands",
};

/** The id or text as underscore-separated words, with the phrases the rules treat as one word joined. */
export function normalise(raw: string): string {
  let s = raw.toLowerCase().replace(/%/g, "").replace(/\+/g, "").replace(/[^a-z0-9]+/g, "_");
  const join: Array<[RegExp, string]> = [
    [/_critical_(?:strikes?|hits?|damage|multiplier)(?=_)/g, "_crit"],
    [/_critical(?=_)/g, "_crit"],
    [/_energy_shield(?=_)/g, "_energyshield"],
    [/_physical_damage_reduction(?:_rating)?(?=_)/g, "_physreduction"],
    [/_evasion_rating(?=_)/g, "_evasion"],
    [/_armou?r_rating(?=_)/g, "_armour"],
    [/_body_armou?r(?=_)/g, "_bodyarmour"],
    [/_(?:fully_)?(?:armou?r_break|broken_armou?r|sundered_armou?r)(?:_and_sundered_armou?r)?(?=_)/g, "_armourbreak"],
    [/_(?:two_hand(?:ed)?|2h)(?=_)/g, "_twohanded"],
    [/_(?:one_hand(?:ed)?|1h)(?=_)/g, "_onehanded"],
    [/_dual_wield(?:ing)?(?=_)/g, "_dualwield"],
    [/_heavy_stun\w*(?=_)/g, "_stun"],
    [/_area_of_effect(?=_)/g, "_aoe"],
    [/_(?:life|mana|utility)_flasks?(?=_)/g, "_flask"],
    [/_(?:culling|opening|decimating|ambushing)_strikes?(?=_)/g, "_culling"],
    [/_shapeshift(?:ed|ing|s)?(?=_)/g, "_shapeshift"],
    [/_(?:to_)?fires?_(?=(?:\w+_)?(?:additional|projectiles?|arrows?|doubled))/g, "_"],
    [/_(?:stun|ailment|freeze|chill|shock|ignite|bleed|poison)_threshold(?=_)/g, "_threshold"],
    [/_(?:(?:fire|cold|lightning|chaos|elemental|physical)_)?damage_resistances?(?=_)/g, "_resist"],
    [/_damage_taken(?=_)/g, "_taken"],
  ];
  s = `_${s}_`;
  for (const [re, to] of join) s = s.replace(re, `${to}`);
  // numbers and the export's placeholder letters carry no meaning
  s = s.replace(/_(?:x|num|\d+m?|\d+_\d+)(?=_)/g, "").replace(/_+/g, "_");
  return s.endsWith("_") ? s : `${s}_`;
}

const tok = (alts: string): RegExp => new RegExp(`_(?:${alts})_`);

const OFFENSIVE_RESIST = /_(?:penetrat\w*|exposure|ignore\w*|negated|treat|reduce_enemy)_|_enemies?_(?:\w+_)?resist\w*_|_resist\w*_(?:\w+_)?enemies?_/;
/** What a stat is about is its first word of one of these kinds: "armour_+%_per_rage" is a defence, "damage_+%_per_15_strength" is damage. */
const DEFENCE_WORD = /^(?:resist\w*|armour|evasion|evade\w*|energyshield|es|block\w*|deflect\w*|physreduction|dodge|ward|guard|taken|threshold|avoid\w*|immune|unaffected|defend\w*|prevented|bypass|self)$/;
const UTILITY_WORD = /^(?:life|mana|flasks?|charms?|spirit|regenerat\w*|recover\w*|recoup\w*|leech\w*|movement|light|radius|rarity|reservation|strength|dexterity|intelligence|attributes?|gem|socket\w*|slots?|cooldown|presence|stealth|accuracy|focus|remnants?)$/;
const OFFENCE_WORD =
  /^(?:damage|speed|crit|penetrat\w*|aoe|ailments?|magnitude|attacks?|spells?|cast|casting|melee|projectiles?|strikes?|slams?|warcr\w+|minions?|totems?|traps?|rage|glory|ignit\w*|burn\w*|bleed\w*|poison\w*|shock\w*|electrocut\w*|freeze|frozen|chill\w*|stun\w*|charges?|combo|parry|impal\w*|armourbreak|exposure|maim\w*|blind\w*|banners?|heralds?|curses?|marks?|grenades?|hazards?|channell\w+|shapeshift|companions?|swords?|axes?|maces?|spears?|bows?|crossbows?|quarterstaff|daggers?|flails?|wands?|sceptres?|twohanded|onehanded|dualwield)$/;
/** Said of the player: "ignite duration on self", "reflected to self". */
const ON_SELF = /_(?:on_self|self|reflected|on_you)_/;

/** Words that make a stat a defence wherever they stand ("minion chaos resistance", "damage taken as fire"), unless it is what enemies take. */
const ANYWHERE = /_(?:resist\w*|taken|threshold|physreduction|immune|unaffected|avoid\w*|prevented)_/;
const ENEMY_TAKES = /_(?:enemy|enemies|monsters?)_(?:\w+_)?taken_/;

function domainOf(s: string): Domain {
  if (ON_SELF.test(s)) return "defence";
  const offensiveResist = OFFENSIVE_RESIST.test(s);
  const enemyTakes = ENEMY_TAKES.test(s);
  if (!offensiveResist && !enemyTakes && ANYWHERE.test(s)) return "defence";
  // "minion evasion rating", "totem armour": a defence of the thing named first.
  if (/^_(?:minions?|totems?|companions?)_/.test(s) && /_(?:armour|evasion|energyshield|block\w*|deflect\w*)_/.test(s)) return "defence";
  let at = 0;
  for (const t of s.split("_")) {
    if (!t) continue;
    at++;
    if (DEFENCE_WORD.test(t) && !(offensiveResist && /^(?:resist\w*|physreduction)$/.test(t)) && !(enemyTakes && t === "taken")) return "defence";
    // Life and mana are what a stat is about only near its start ("maximum life", "life regeneration"), not in "explode enemies for life as fire".
    if (UTILITY_WORD.test(t) && (at <= 3 || !/^(?:life|mana)$/.test(t))) return "utility";
    if (OFFENCE_WORD.test(t)) return "offence";
  }
  return "offence";
}

interface Rule {
  facet: string;
  re: RegExp;
  gate?: boolean;
  /** Only in this domain: a kind of damage is offence, armour is defence. */
  only?: Domain;
  /** Skipped when this also matches. */
  not?: RegExp;
}

const RULES: Rule[] = [
  // kinds of damage
  { facet: "physical", re: tok("physical"), gate: true, only: "offence" },
  { facet: "fire", re: tok("fire"), gate: true, only: "offence" },
  { facet: "cold", re: tok("cold"), gate: true, only: "offence" },
  { facet: "lightning", re: tok("lightning"), gate: true, only: "offence" },
  { facet: "chaos", re: tok("chaos"), gate: true, only: "offence" },
  { facet: "elemental", re: tok("elemental"), gate: true, only: "offence" },
  // kinds of skill
  { facet: "attack", re: tok("attacks?"), gate: true, not: /_(?:attack_)?(?:hits?|attacks?)_(?:you_)?(?:taken|against_you)_/ },
  { facet: "spell", re: tok("spells?|cast|casting"), gate: true },
  { facet: "melee", re: tok("melee"), gate: true },
  { facet: "projectile", re: tok("projectiles?|arrows?|pierce\\w*|fork\\w*"), gate: true },
  { facet: "strike", re: tok("strikes?") },
  { facet: "slam", re: tok("slams?|aftershocks?") },
  { facet: "warcry", re: tok("warcr(?:y|ies)|exerted") },
  { facet: "area", re: tok("aoe|area") },
  { facet: "minion", re: tok("minions?|persistent|resummon\\w*|offerings?|shades?|commands?"), gate: true },
  { facet: "totem", re: tok("totems?|ballista"), gate: true },
  { facet: "trap", re: tok("traps?"), gate: true },
  { facet: "companion", re: tok("companions?|beasts?"), gate: true },
  { facet: "shapeshift", re: tok("shapeshift|revert\\w*"), gate: true },
  { facet: "banner", re: tok("banners?"), gate: true },
  { facet: "herald", re: tok("heralds?"), gate: true },
  { facet: "curse", re: tok("curses?|cursed|hex"), gate: true },
  { facet: "mark", re: tok("marks?|marked"), gate: true },
  { facet: "grenade", re: tok("grenades?"), gate: true },
  { facet: "hazard", re: tok("hazards?"), gate: true },
  { facet: "channelling", re: tok("channelled|channelling") },
  // weapons
  { facet: "sword", re: tok("swords?"), gate: true },
  { facet: "axe", re: tok("axes?"), gate: true },
  { facet: "mace", re: tok("maces?"), gate: true },
  { facet: "spear", re: tok("spears?"), gate: true },
  { facet: "bow", re: tok("bows?"), gate: true },
  { facet: "crossbow", re: tok("crossbows?"), gate: true },
  { facet: "quarterstaff", re: tok("quarterstaff|quarterstaves"), gate: true },
  { facet: "dagger", re: tok("daggers?"), gate: true },
  { facet: "flail", re: tok("flails?"), gate: true },
  { facet: "wand", re: tok("wands?"), gate: true },
  { facet: "sceptre", re: tok("sceptres?"), gate: true },
  { facet: "staff", re: tok("staff|staves"), gate: true },
  { facet: "two_handed", re: tok("twohanded"), gate: true },
  { facet: "one_handed", re: tok("onehanded"), gate: true },
  { facet: "dual_wielding", re: tok("dualwield"), gate: true },
  { facet: "shield", re: tok("shield"), gate: true },
  // mechanics
  { facet: "rage", re: tok("rage") },
  { facet: "glory", re: tok("glory"), not: tok("glory_generation") },
  { facet: "ignite", re: tok("ignit\\w*|burn\\w*|burning") },
  { facet: "bleed", re: tok("bleed\\w*|bleeding|aggravate\\w*") },
  { facet: "poison", re: tok("poison\\w*") },
  { facet: "shock", re: tok("shock\\w*|electrocut\\w*") },
  { facet: "freeze", re: tok("freeze|frozen|freezes") },
  { facet: "chill", re: tok("chill\\w*") },
  { facet: "stun", re: tok("stun\\w*") },
  { facet: "charges", re: tok("(?:endurance|frenzy|power)_charges?") },
  { facet: "crit", re: tok("crit") },
  { facet: "combo", re: tok("combo") },
  { facet: "parry", re: tok("parry|parried") },
  { facet: "impale", re: tok("impal\\w*") },
  { facet: "armour_break", re: tok("armourbreak") },
  { facet: "exposure", re: tok("exposure") },
  { facet: "maim", re: tok("maim\\w*") },
  { facet: "blind", re: tok("blind\\w*") },
  { facet: "infusion", re: tok("infusions?|infused") },
  { facet: "ailment", re: tok("ailments?") },
  // defences
  { facet: "armour", re: tok("armour|physreduction"), only: "defence" },
  { facet: "evasion", re: tok("evasion|evade\\w*"), only: "defence" },
  { facet: "energy_shield", re: tok("energyshield|es"), only: "defence" },
  { facet: "block", re: tok("block\\w*"), only: "defence" },
  { facet: "deflection", re: tok("deflect\\w*"), only: "defence" },
];

/** Keystones, one by one (their stat ids say nothing in words): what each needs and what it helps. Others are build-defining but not ranked. */
const KEYSTONES: Record<string, Hit[]> = {
  keystone_ancestral_bond: [{ facet: "totem", gate: true }],
  keystone_arcane_archery: [{ facet: "bow", gate: true }],
  keystone_avatar_of_fire: [{ facet: "fire", gate: true }],
  keystone_fire_spells_become_chaos_spells: [
    { facet: "spell", gate: true },
    { facet: "fire", gate: true },
  ],
  keystone_crimson_assault: [{ facet: "bleed", gate: false }],
  keystone_giants_blood: [{ facet: "two_handed", gate: false }],
  keystone_hollow_palm_technique: [{ facet: "quarterstaff", gate: true }],
  keystone_iron_reflexes: [{ facet: "armour", gate: false }],
  keystone_lord_of_the_wilds: [{ facet: "shapeshift", gate: true }],
  keystone_charge_cycle: [{ facet: "charges", gate: false }],
  keystone_trarthan_rebellion_technique: [{ facet: "grenade", gate: false }],
  keystone_2_companions: [{ facet: "companion", gate: true }],
  keystone_hex_master: [{ facet: "curse", gate: false }],
  keystone_wildsurge_incantation: [{ facet: "spell", gate: true }],
  keystone_auto_invocation: [{ facet: "spell", gate: false }],
  minions_get_amulet_stats_instead_of_you: [{ facet: "minion", gate: true }],
};

/** Whether an id is one of the keystones the table knows. */
export const isKeystoneStat = (id: string): boolean => Object.hasOwn(KEYSTONES, id);

const CONVERSION = /_(physical|fire|cold|lightning|chaos|elemental|cold|all)_damage_(?:\w+?_)??(?:gain|gained)_as_(physical|fire|cold|lightning|chaos|random_element|elemental)_/;

const cache = new Map<string, StatRead>();

/** Which facets a stat id (or a line of effect text) is about, with the facets the stat can't work without. */
export function readStat(raw: string): StatRead {
  const hit = cache.get(raw);
  if (hit) return hit;
  const read = compute(raw);
  cache.set(raw, read);
  return read;
}

function compute(raw: string): StatRead {
  if (Object.hasOwn(KEYSTONES, raw)) return { domain: raw === "keystone_iron_reflexes" ? "defence" : "offence", hits: KEYSTONES[raw]!, generic: false };
  // A keystone this table doesn't know changes the build too much to rank by words ("keystone_chaos_inoculation" is not chaos damage).
  if (/^keystone_|^resolute_technique$/.test(raw)) return { domain: "utility", hits: [], generic: false };
  const s = normalise(raw);
  let domain = domainOf(s);
  // "Reservation efficiency of minion skills", "+1 to level of all chaos skills": resources of a kind of skill, not sustain for the character.
  if (domain === "utility" && /_(?:reservation|cooldown|spirit|gem)_/.test(s)) domain = "offence";
  const read: StatRead = { domain, hits: [], generic: false };
  if (domain === "utility") return read;
  const conv = domain === "offence" ? CONVERSION.exec(s) : null;
  if (conv) {
    const from = conv[1] === "all" ? undefined : conv[1]!;
    const to = conv[2]!;
    read.conversion = { from: from ?? "any", to };
    if (from) read.hits.push({ facet: from, gate: true });
    if (to !== "random_element") read.hits.push({ facet: to, gate: false });
    return read;
  }
  for (const rule of RULES) {
    if (rule.only && rule.only !== domain) continue;
    if (!rule.re.test(s) || rule.not?.test(s)) continue;
    read.hits.push({ facet: rule.facet, gate: !!rule.gate });
  }
  // "Defend with 120% of Armour against Projectile Attacks", "reduced Magnitude of Ignite on you": the attacks, projectiles and ailments are the enemy's or
  // come from outside, so they say nothing about what the build does.
  if (domain === "defence") read.hits = read.hits.filter((h) => !["attack", "spell", "melee", "projectile", "area", "ignite", "bleed", "poison", "shock", "freeze", "chill", "stun", "blind", "maim", "ailment", "exposure", "impale", "crit"].includes(h.facet));
  // A cold infusion feeds a skill of any element ("Consumes a Cold Infusion" is on a lightning spell): the infusion's colour isn't a kind of damage the build must deal.
  if (read.hits.some((h) => h.facet === "infusion")) read.hits = read.hits.map((h) => (GATES[h.facet] === "damage" ? { ...h, gate: false } : h));
  // A weapon "Mace Slam" is both: keep each facet once.
  read.hits = read.hits.filter((h, i) => read.hits.findIndex((x) => x.facet === h.facet) === i);
  // Damage that names no kind of damage or skill ("increased Damage", "Damage if you killed recently") is useful to every build.
  read.generic = domain === "offence" && !read.hits.length && /_damage_/.test(s);
  return read;
}
