import { itemName } from "./build";
import { ageText, mainSkill, namedGroups, num, originOf, resistancePenalty, slotName, stat, type BuildData } from "./describe";
import type { Choice, FoundBuild } from "./select";

// The few lines about the build that go in the <character> block with every question (decision 0036). Everything else is behind
// the build tool.

/** The card's last line: it also tells the answering code that there is a build to search. */
export const BUILD_CARD_END = "This is only an outline. Supports, modifiers, passives and their effects, every number, config and notes are in the build tool: look there before saying anything about them.";

export const buildTitle = (f: FoundBuild): string => (f.pasted ? "a PoB code the player pasted" : `the PoB build "${f.name}"`);

/** The <character> block: what it held already (the player's line, the logged character), then the build. */
export const withBuild = (block: string | undefined, build: string | undefined): string | undefined => [block, build].filter(Boolean).join("\n") || undefined;

export interface LoggedName {
  name: string;
  className: string;
  level: number;
}

function numbers(choice: Choice): string[] {
  const b = choice.found.build;
  if (!b.stats.length) return ["PoB saved no calculated numbers with this build."];
  const part = (label: string, name: string, unit = "", decimals?: number): string | undefined => {
    const v = stat(b, name);
    return v ? `${label} ${num(v, decimals)}${unit}` : undefined;
  };
  const line = (parts: Array<string | undefined>, head = ""): string[] => (parts.some(Boolean) ? [`${head}${parts.filter(Boolean).join(", ")}.`] : []);
  const resists = (["Fire", "Cold", "Lightning", "Chaos"] as const).flatMap((r) => {
    const v = stat(b, `${r}Resist`);
    if (v === undefined) return [];
    const over = stat(b, `${r}ResistOverCap`);
    return [`${r.toLowerCase()} ${num(v)}${over ? ` (+${num(over)} over cap)` : ""}`];
  });
  const hits = (["Physical", "Fire", "Cold", "Lightning", "Chaos"] as const).flatMap((t) => {
    const v = stat(b, `${t}MaximumHitTaken`);
    return v ? [{ t: t.toLowerCase(), v }] : [];
  });
  const lowest = hits.sort((a, c) => a.v - c.v)[0];
  const attributes = (["Str", "Dex", "Int"] as const).flatMap((a) => {
    const v = stat(b, a);
    const req = stat(b, `Req${a}`);
    return v === undefined ? [] : [`${a} ${num(v)}${req ? ` (needs ${num(req)})` : ""}`];
  });
  return [
    ...line(
      [part("hit DPS", "TotalDPS"), stat(b, "CombinedDPS") !== stat(b, "TotalDPS") ? part("combined DPS", "CombinedDPS") : undefined, part("full DPS", "FullDPS"), part("average hit", "AverageDamage"), part("uses/s", "Speed", "", 2), part("hit chance", "HitChance", "%"), part("crit chance", "CritChance", "%")],
      `PoB's numbers are for ${mainSkill(b) ?? "one skill"}, the skill PoB was set to calculate, with the build's config, as of that save: `,
    ),
    ...line([part("Life", "Life"), part("mana", "Mana"), part("energy shield", "EnergyShield"), part("spirit", "Spirit"), part("armour", "Armour"), part("evasion", "Evasion"), part("block", "EffectiveBlockChance", "%")]),
    ...(resists.length ? [`Resistances (with ${resistancePenalty(b)}): ${resists.join(", ")}.`] : []),
    ...line([lowest && `Lowest max hit taken: ${lowest.t} ${num(lowest.v)}`, attributes.join(", ") || undefined]),
  ];
}

const SHOWN_MOST_SUPPORTED = 3;

/** A hint at what the player really uses, since PoB's selection is only what it was set to calculate. */
function supported(choice: Choice, data: BuildData): string[] {
  const b = choice.found.build;
  const count = (s: (typeof b.skills)[number]): number => s.gems.filter((g) => g.support && g.enabled).length;
  const most = b.skills.filter((s) => s.enabled && count(s)).sort((x, y) => count(y) - count(x)).slice(0, SHOWN_MOST_SUPPORTED);
  const calculated = b.skills.find((s) => s.main);
  const attack = calculated?.gems.find((g) => !g.support);
  const doubt = !calculated || !attack ? undefined : originOf(b, calculated, attack, data).defaultAttack ? "a default attack" : count(calculated) ? undefined : "a skill with no supports";
  return [
    ...(doubt && b.stats.length ? [`That is ${doubt}, so those damage numbers may not reflect the skills the player uses.`] : []),
    ...(most.length ? [`Most supported: ${most.map((s) => `${s.gems.find((g) => !g.support)?.name ?? s.gems[0]!.name} (${count(s)} support${count(s) === 1 ? "" : "s"})`).join(", ")}.`] : []),
  ];
}

export function buildCard(choice: Choice, data: BuildData, now: number, logged?: LoggedName): string {
  const f = choice.found;
  const b = f.build;
  const groups = namedGroups(b, data).filter((s) => s.enabled);
  const skills = groups.map((s) => {
    const actives = s.gems.filter((g) => !g.support);
    const granted = actives[0] && originOf(b, s, actives[0], data).granted;
    return `${actives.map((g) => g.name).join(" + ") || s.gems[0]!.name}${granted ? " (not a gem)" : ""}`;
  });
  return [
    `Build from ${buildTitle(f)}, ${f.pasted ? "pasted" : "saved"} ${ageText(f.savedAt, now)}: ${[b.className, b.ascendancy].filter(Boolean).join(" / ") || "no class set"}, level ${b.level}.`,
    ...(choice.switched && logged ? [`The game log last saw ${logged.name} (${logged.className} ${logged.level}), and this build is another character: go by the build's class, ascendancy and level.`] : []),
    ...numbers(choice),
    ...supported(choice, data),
    ...(skills.length ? [`Skills: ${[...new Set(skills)].join("; ")}.`] : []),
    ...(b.gear.length ? [`Gear: ${b.gear.filter((g) => !/^(Flask|Charm)/.test(g.slot)).map((g) => `${slotName(g.slot)}: ${itemName(g.item)}`).join("; ")}.`] : []),
    BUILD_CARD_END,
  ].join("\n");
}
