// What a build is made of, worked out in code from what the app knows (decision 0029): the build line the player wrote, the skills it
// names, the weapon or shield attached to a question, the ascendancy, and the keystones the build line names. Every facet records where it
// came from, so an answer can say why a passive was picked. The model never decides which facets a build has.

export type Group = "damage" | "kind" | "weapon" | "hands" | "mechanic" | "defence" | "keystone";

export interface FacetDef {
  id: string;
  group: Group;
  /** How the facet is called in a reason ("fire damage"). */
  label: string;
  /** What a passive that is about this facet scores when the build has it. */
  weight: number;
  /** The build line's words for it (after "energy shield" and "critical strike" are taken out of the text). */
  words?: RegExp;
}

const w = (re: string): RegExp => new RegExp(re, "i");

/** Every facet a stat can be tied to. The order is the order facets are listed in. */
export const FACETS: FacetDef[] = [
  { id: "physical", group: "damage", label: "physical damage", weight: 2, words: w("\\bphys(?:ical)?\\b") },
  { id: "fire", group: "damage", label: "fire damage", weight: 2, words: w("\\bfire\\b") },
  { id: "cold", group: "damage", label: "cold damage", weight: 2, words: w("\\bcold\\b") },
  { id: "lightning", group: "damage", label: "lightning damage", weight: 2, words: w("\\blightning\\b") },
  { id: "chaos", group: "damage", label: "chaos damage", weight: 2, words: w("\\bchaos\\b") },
  { id: "elemental", group: "damage", label: "elemental damage", weight: 2, words: w("\\belemental\\b") },

  { id: "attack", group: "kind", label: "attacks", weight: 1, words: w("\\battacks?\\b") },
  { id: "spell", group: "kind", label: "spells", weight: 1, words: w("\\bspells?\\b|\\bcasters?\\b|\\bcasting\\b") },
  { id: "melee", group: "kind", label: "melee", weight: 1, words: w("\\bmelee\\b") },
  { id: "projectile", group: "kind", label: "projectiles", weight: 2, words: w("\\bprojectiles?\\b") },
  { id: "strike", group: "kind", label: "strike skills", weight: 3, words: w("\\bstrikes?\\b") },
  { id: "slam", group: "kind", label: "slam skills", weight: 3, words: w("\\bslams?\\b") },
  { id: "warcry", group: "kind", label: "warcries", weight: 3, words: w("\\bwarcr(?:y|ies)\\b") },
  { id: "area", group: "kind", label: "area of effect", weight: 1, words: w("\\barea\\b|\\baoe\\b") },
  { id: "minion", group: "kind", label: "minions", weight: 3, words: w("\\bminions?\\b|\\bsummon\\w*|\\bzombies?\\b|\\bskeletons?\\b") },
  { id: "totem", group: "kind", label: "totems", weight: 3, words: w("\\btotems?\\b|\\bballista\\b") },
  { id: "trap", group: "kind", label: "traps", weight: 3, words: w("\\btraps?\\b") },
  { id: "companion", group: "kind", label: "companions", weight: 3, words: w("\\bcompanions?\\b") },
  { id: "shapeshift", group: "kind", label: "shapeshifting", weight: 3, words: w("\\bshapeshift\\w*|\\bwerewolf\\b|\\bbear form\\b|\\bwolf form\\b") },
  { id: "banner", group: "kind", label: "banners", weight: 3, words: w("\\bbanners?\\b") },
  { id: "herald", group: "kind", label: "heralds", weight: 3, words: w("\\bheralds?\\b") },
  { id: "curse", group: "kind", label: "curses", weight: 2, words: w("\\bcurses?\\b|\\bhexe?s?\\b") },
  { id: "mark", group: "kind", label: "marks", weight: 2, words: w("\\bmarks?\\b") },
  { id: "grenade", group: "kind", label: "grenades", weight: 3, words: w("\\bgrenades?\\b") },
  { id: "hazard", group: "kind", label: "hazards", weight: 3, words: w("\\bhazards?\\b") },
  { id: "channelling", group: "kind", label: "channelled skills", weight: 2, words: w("\\bchannell?ing\\b|\\bchannell?ed\\b") },

  { id: "sword", group: "weapon", label: "swords", weight: 2, words: w("\\bswords?\\b") },
  { id: "axe", group: "weapon", label: "axes", weight: 2, words: w("\\baxes?\\b") },
  { id: "mace", group: "weapon", label: "maces", weight: 2, words: w("\\bmaces?\\b") },
  { id: "spear", group: "weapon", label: "spears", weight: 2, words: w("\\bspears?\\b") },
  { id: "bow", group: "weapon", label: "bows", weight: 2, words: w("\\bbows?\\b") },
  { id: "crossbow", group: "weapon", label: "crossbows", weight: 2, words: w("\\bcrossbows?\\b") },
  { id: "quarterstaff", group: "weapon", label: "quarterstaves", weight: 2, words: w("\\bquarterstaff\\b|\\bquarterstaves\\b") },
  { id: "dagger", group: "weapon", label: "daggers", weight: 2, words: w("\\bdaggers?\\b") },
  { id: "flail", group: "weapon", label: "flails", weight: 2, words: w("\\bflails?\\b") },
  { id: "wand", group: "weapon", label: "wands", weight: 2, words: w("\\bwands?\\b") },
  { id: "sceptre", group: "weapon", label: "sceptres", weight: 2, words: w("\\bsceptres?\\b") },
  { id: "staff", group: "weapon", label: "staves", weight: 2, words: w("\\bstaff\\b|\\bstaves\\b") },
  { id: "talisman", group: "weapon", label: "talismans", weight: 2, words: w("\\btalismans?\\b") },

  { id: "two_handed", group: "hands", label: "two-handed weapons", weight: 2, words: w("\\btwo[- ]?hand(?:ed)?\\b|\\b2h\\b|\\b2-hand(?:ed)?\\b") },
  { id: "one_handed", group: "hands", label: "one-handed weapons", weight: 2, words: w("\\bone[- ]?hand(?:ed)?\\b|\\b1h\\b|\\b1-hand(?:ed)?\\b") },
  { id: "dual_wielding", group: "hands", label: "dual wielding", weight: 2, words: w("\\bdual[- ]?wield\\w*") },
  { id: "shield", group: "hands", label: "a shield", weight: 2, words: w("\\bshields?\\b|\\bbucklers?\\b|\\btarges?\\b") },

  { id: "rage", group: "mechanic", label: "Rage", weight: 3, words: w("\\brage\\b") },
  { id: "glory", group: "mechanic", label: "Glory", weight: 3, words: w("\\bglory\\b") },
  { id: "ignite", group: "mechanic", label: "Ignite", weight: 3, words: w("\\bignit\\w*|\\bburn(?:s|ing|ed)?\\b") },
  { id: "bleed", group: "mechanic", label: "Bleeding", weight: 3, words: w("\\bbleed\\w*") },
  { id: "poison", group: "mechanic", label: "Poison", weight: 3, words: w("\\bpoison\\w*") },
  { id: "shock", group: "mechanic", label: "Shock", weight: 3, words: w("\\bshock\\w*|\\belectrocut\\w*") },
  { id: "freeze", group: "mechanic", label: "Freeze", weight: 3, words: w("\\bfreez\\w*|\\bfrozen\\b") },
  { id: "chill", group: "mechanic", label: "Chill", weight: 3, words: w("\\bchill\\w*") },
  { id: "stun", group: "mechanic", label: "Stun", weight: 2, words: w("\\bstun\\w*") },
  { id: "charges", group: "mechanic", label: "charges", weight: 3, words: w("\\b(?:endurance|frenzy|power) charges?\\b") },
  { id: "crit", group: "mechanic", label: "critical hits", weight: 2, words: w("\\bcrit\\w*") },
  { id: "combo", group: "mechanic", label: "Combo", weight: 3, words: w("\\bcombo\\b") },
  { id: "parry", group: "mechanic", label: "Parry", weight: 3, words: w("\\bparry\\w*") },
  { id: "impale", group: "mechanic", label: "Impale", weight: 3, words: w("\\bimpal\\w*") },
  { id: "armour_break", group: "mechanic", label: "armour break", weight: 3, words: w("\\barmou?r[- ]break\\w*|\\bbroken armou?r\\b|\\bsundered\\b") },
  { id: "exposure", group: "mechanic", label: "exposure", weight: 2, words: w("\\bexposure\\b") },
  { id: "maim", group: "mechanic", label: "Maim", weight: 2, words: w("\\bmaim\\w*") },
  { id: "blind", group: "mechanic", label: "Blind", weight: 2, words: w("\\bblind\\w*") },
  { id: "infusion", group: "mechanic", label: "Infusions", weight: 3, words: w("\\binfus\\w*") },
  { id: "ailment", group: "mechanic", label: "ailments", weight: 1, words: w("\\bailments?\\b") },

  { id: "armour", group: "defence", label: "armour", weight: 2, words: w("\\barmou?r\\b") },
  { id: "evasion", group: "defence", label: "evasion", weight: 2, words: w("\\bevasion\\b|\\bevade\\b") },
  { id: "energy_shield", group: "defence", label: "energy shield", weight: 2, words: w("\\benergy shield\\b|\\bes\\b") },
  { id: "block", group: "defence", label: "block", weight: 2, words: w("\\bblock\\w*") },
  { id: "deflection", group: "defence", label: "deflection", weight: 2, words: w("\\bdeflect\\w*") },
];

export const FACET_BY_ID = new Map(FACETS.map((f) => [f.id, f]));

/** Keystones the build line can name, by the id of the facet they give. */
export const keystoneFacet = (name: string): string => `keystone:${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`;

export const labelOf = (id: string): string => FACET_BY_ID.get(id)?.label ?? (id.startsWith("keystone:") ? id.slice(9).replace(/_/g, " ") : id);

/** Which facet group says "this build deals its damage this way" for a gate to be judged: damage types, the kind of skill, and the weapon. */
const KNOWN_BY: Record<string, string[]> = {
  damage: ["physical", "fire", "cold", "lightning", "chaos", "elemental"],
  // The skills a build names beside its main one (a warcry, a herald, a banner) don't say what its main skill is.
  kind: ["attack", "spell", "minion", "totem", "trap", "companion", "shapeshift", "melee", "projectile", "strike", "slam"],
  weapon: ["sword", "axe", "mace", "spear", "bow", "crossbow", "quarterstaff", "dagger", "flail", "wand", "sceptre", "staff", "talisman"],
  hands: ["two_handed", "one_handed", "dual_wielding", "shield"],
};

export interface FacetEntry {
  /** Where each came from: "build line", "skill Infernal Step (Fire)", "weapon Doom Saw", "ascendancy Titan (3 of its passives are about it)". */
  sources: string[];
  /** Only a likely consequence (fire damage tends to ignite), or a mechanic the ascendancy is built around: it counts for half. */
  implied: boolean;
}

export interface SkillRef {
  name: string;
  tags: string[];
  weapons?: string[];
  description?: string;
  stats?: string;
}

export interface WeaponRef {
  name: string;
  /** The item class as the game prints it: "Two Hand Swords", "Bows", "Shields". */
  itemClass: string;
  /** Damage types the weapon deals, when known (from its base and modifiers). */
  damage?: Array<"physical" | "fire" | "cold" | "lightning" | "chaos">;
}

export interface FacetInput {
  /** The one line the player wrote about their build. */
  build?: string;
  /** Names as the game log printed them (a class, or an ascendancy). */
  className?: string;
  ascendancy?: string;
  /** Skills the build line or the question names, with their game data. */
  skills?: SkillRef[];
  /** Weapons and shields attached to the question (or, one day, worn). */
  weapons?: WeaponRef[];
  /** Keystones named by the build line or the question (names as in the passives table). */
  keystones?: string[];
  /** Passives the player has taken. Unknown today: a Path of Building import is the planned source (#hook). Their keystones count as facts. */
  allocated?: string[];
  /** Mechanics the ascendancy's passives are built around: facet ids with how many passives name each. Filled from the passives table. */
  ascendancyThemes?: Array<{ facet: string; count: number }>;
}

export class BuildFacets {
  private readonly map = new Map<string, FacetEntry>();
  readonly className?: string;
  readonly ascendancy?: string;
  readonly allocated: string[];
  /** The build line, as written (for the facts a reason can quote). */
  readonly build?: string;

  constructor(input: Pick<FacetInput, "className" | "ascendancy" | "allocated" | "build">) {
    if (input.className) this.className = input.className;
    if (input.ascendancy) this.ascendancy = input.ascendancy;
    if (input.build) this.build = input.build;
    this.allocated = input.allocated ?? [];
  }

  add(id: string, source: string, implied = false): void {
    const have = this.map.get(id);
    if (!have) this.map.set(id, { sources: [source], implied });
    else {
      if (!have.sources.includes(source)) have.sources.push(source);
      if (!implied) have.implied = false;
    }
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  /** 1 for a fact, 0.5 for an implied one, 0 for a facet the build doesn't have. */
  strength(id: string): number {
    const e = this.map.get(id);
    return e ? (e.implied ? 0.5 : 1) : 0;
  }

  sources(id: string): string[] {
    return this.map.get(id)?.sources ?? [];
  }

  /** Whether what the build does in this respect is known: a gate is only judged for a respect that is known. */
  known(group: "damage" | "kind" | "weapon" | "hands"): boolean {
    return KNOWN_BY[group]!.some((id) => this.map.has(id) && !this.map.get(id)!.implied);
  }

  /** Whether the build has this as a fact (not only implied). */
  firm(id: string): boolean {
    const e = this.map.get(id);
    return !!e && !e.implied;
  }

  /** Whether the build deals a kind of damage ("elemental": any of the three elements). */
  deals(type: string): boolean {
    if (type === "elemental") return ["elemental", "fire", "cold", "lightning"].some((t) => this.has(t));
    return this.has(type);
  }

  entries(): Array<[string, FacetEntry]> {
    return FACETS.map((f) => f.id)
      .concat([...this.map.keys()].filter((k) => k.startsWith("keystone:")))
      .filter((id) => this.map.has(id))
      .map((id) => [id, this.map.get(id)!]);
  }

  /** Facet ids, firm ones first. */
  list(): string[] {
    return this.entries().sort((a, b) => Number(a[1].implied) - Number(b[1].implied)).map(([id]) => id);
  }

  /** One short line of what the build is made of, for the model and for a log. */
  summary(): string {
    const firm = this.entries().filter(([, e]) => !e.implied).map(([id]) => labelOf(id));
    const implied = this.entries().filter(([, e]) => e.implied).map(([id]) => labelOf(id));
    return `${firm.join(", ") || "nothing known"}${implied.length ? `; implied: ${implied.join(", ")}` : ""}`;
  }
}

/** The weapon class of an item class ("Two Hand Swords" -> sword, two_handed). */
export function weaponFacetsOf(itemClass: string): string[] {
  const c = itemClass.toLowerCase();
  const out: string[] = [];
  const kinds: Array<[RegExp, string]> = [
    [/sword/, "sword"],
    [/\baxe/, "axe"],
    [/mace|sceptre/, c.includes("sceptre") ? "sceptre" : "mace"],
    [/spear/, "spear"],
    [/crossbow/, "crossbow"],
    [/\bbows?\b/, "bow"],
    [/quarterstaff|quarterstaves/, "quarterstaff"],
    [/dagger/, "dagger"],
    [/flail/, "flail"],
    [/wand/, "wand"],
    [/\bstaff|staves|warstaff/, "staff"],
    [/talisman/, "talisman"],
  ];
  for (const [re, id] of kinds) if (re.test(c)) out.push(id);
  if (/^two hand/.test(c) || /crossbow|^bows?$|quarterstaff|quarterstaves|staff|staves|talisman/.test(c)) out.push("two_handed");
  else if (/^one hand/.test(c) || /spear|wand|sceptre|dagger|flail/.test(c)) out.push("one_handed");
  if (/shield|buckler|targe/.test(c)) out.push("shield");
  return out;
}

const SKILL_TAGS: Record<string, string[]> = {
  attack: ["attack"],
  spell: ["spell"],
  melee: ["melee", "attack"],
  strike: ["strike", "melee", "attack"],
  slam: ["slam", "melee", "attack"],
  projectile: ["projectile"],
  aoe: ["area"],
  minion: ["minion"],
  totem: ["totem"],
  trap: ["trap"],
  warcry: ["warcry"],
  channelling: ["channelling"],
  shapeshift: ["shapeshift"],
  companion: ["companion"],
  banner: ["banner"],
  herald: ["herald"],
  curse: ["curse"],
  mark: ["mark"],
  grenade: ["grenade"],
  hazard: ["hazard"],
  physical: ["physical"],
  fire: ["fire"],
  cold: ["cold"],
  lightning: ["lightning"],
  chaos: ["chaos"],
  sword: ["sword"],
  bow: ["bow"],
  crossbow: ["crossbow"],
};

/** Mechanics a skill's own text names ("marked by Sacrificial Flames", "Heavy Stunning enemies Primed for Stun"). */
// Not charges ("Consume a Corpse or Power Charge" doesn't make a build about charges), critical hits or ailments in general.
const SKILL_TEXT_MECHANICS = FACETS.filter((f) => f.group === "mechanic" && !["ailment", "crit", "charges"].includes(f.id)).map((f) => f);

/** Text with the phrases that would trip a facet's words taken out ("critical strike" is not a strike; "energy shield" is not a shield). */
function scrub(text: string): string {
  return text.replace(/critical strikes?|crit strikes?/gi, "crit").replace(/\benergy shield\b/gi, "energyshield").replace(/\bES\b/g, "energyshield");
}

/** Facets from a free line of text: the build line. */
function fromText(text: string, add: (id: string, source: string, implied?: boolean) => void, source: string): void {
  const plain = scrub(text);
  const hadEs = /energyshield/i.test(plain);
  for (const f of FACETS) {
    if (f.id === "energy_shield") {
      if (hadEs) add(f.id, source);
      continue;
    }
    if (f.id === "armour" && /armou?r[- ]break|broken armou?r/i.test(plain) && !/\barmou?r\b(?![- ]break)/i.test(plain.replace(/armou?r[- ]break|broken armou?r/gi, ""))) continue;
    if (f.words?.test(plain)) add(f.id, source);
  }
  // "armour/evasion" or "armour + evasion" both count; "fire-only" names fire alone, which the words already give.
}

function implications(f: BuildFacets): void {
  if (f.firm("fire")) f.add("ignite", "fire damage tends to ignite", true);
  if (f.firm("cold")) {
    f.add("chill", "cold damage chills", true);
    f.add("freeze", "cold damage can freeze", true);
  }
  if (f.firm("lightning")) f.add("shock", "lightning damage shocks", true);
  if (f.firm("physical") && (f.has("attack") || f.has("melee"))) f.add("bleed", "physical attacks can bleed", true);
  if (f.firm("strike") || f.firm("slam")) {
    f.add("melee", "strike and slam skills are melee", true);
    f.add("attack", "strike and slam skills are attacks", true);
  }
  if (["fire", "cold", "lightning"].some((t) => f.firm(t))) f.add("elemental", "fire, cold and lightning are elemental", true);
  if (["sword", "axe", "mace", "spear", "quarterstaff", "flail", "dagger"].some((t) => f.firm(t))) f.add("attack", "a martial weapon", true);
  if (f.firm("bow") || f.firm("crossbow")) {
    f.add("attack", "a ranged weapon", true);
    f.add("projectile", "a ranged weapon", true);
  }
}

/** Everything the app knows about the build, as facets with their sources. */
export function deriveFacets(input: FacetInput): BuildFacets {
  const f = new BuildFacets(input);
  if (input.build?.trim()) fromText(input.build, (id, s, i) => f.add(id, s, i), "build line");
  for (const s of input.skills ?? []) {
    const note = `skill ${s.name}`;
    for (const tag of s.tags) for (const id of SKILL_TAGS[tag.toLowerCase()] ?? []) f.add(id, `${note} (${tag})`);
    for (const wp of s.weapons ?? []) for (const id of SKILL_TAGS[wp.toLowerCase()] ?? weaponFacetsOf(wp)) f.add(id, `${note} (${wp})`);
    // What its own text names: Rage, Ignite, Sacrificial Flames... (descriptions link the game's keywords).
    const text = `${s.description ?? ""} ${s.stats ?? ""}`;
    for (const m of SKILL_TEXT_MECHANICS) if (m.words?.test(text)) f.add(m.id, `${note} (its text names ${m.label})`);
  }
  for (const wp of input.weapons ?? []) {
    const note = `${wp.name}`;
    for (const id of weaponFacetsOf(wp.itemClass)) f.add(id, `weapon ${note} (${wp.itemClass})`);
    for (const d of wp.damage ?? []) f.add(d, `weapon ${note} (its damage)`);
  }
  for (const k of input.keystones ?? []) f.add(keystoneFacet(k), "build line");
  if (f.has("keystone:iron_reflexes")) f.add("armour", "Iron Reflexes (all Evasion Rating becomes Armour)");
  for (const a of input.allocated ?? []) if (a) f.add(keystoneFacet(a), "allocated passive");
  for (const t of input.ascendancyThemes ?? []) if (t.count >= 2 && !f.has(t.facet)) f.add(t.facet, `ascendancy ${input.ascendancy ?? input.className} (${t.count} of its passives are about ${labelOf(t.facet)})`, true);
  implications(f);
  return f;
}
