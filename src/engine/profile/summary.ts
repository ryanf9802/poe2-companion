import { levelText } from "../gem/describe";
import type { ParsedItem } from "../item/types";
import { deriveDefenceTags, formatAge, isStale, SLOT_LABELS } from "./profile";
import { skillAge, skillStale } from "./skills";
import { SLOTS, type Profile, type SkillEntry } from "./types";

function itemLine(item: ParsedItem): string {
  const head = [item.name, item.baseType].filter(Boolean).join(", ");
  const bits = [`${item.rarity}`];
  if (item.itemLevel !== undefined) bits.push(`ilvl ${item.itemLevel}`);
  if (item.quality) bits.push(`${item.quality}% quality`);
  if (item.corrupted) bits.push("corrupted");
  const props = Object.entries(item.properties).map(([k, v]) => `${k} ${v}`);
  const mods = item.mods.filter((m) => !m.unrevealed).map((m) => [m.text, ...(m.extraLines ?? [])].join(" / "));
  return `${head} (${bits.join(", ")})${props.length ? ` | ${props.join("; ")}` : ""}${mods.length ? ` | ${mods.join("; ")}` : ""}`;
}

/** Plain text for the AI prompt: the build and what the player is wearing. Facts only; the model does no maths on it. */
export function profileSummary(profile: Profile, now: number = Date.now()): string {
  const c = profile.character;
  const out: string[] = [];
  if (profile.build) out.push(`Build: ${profile.build}`);
  if (c) out.push(`Character: ${c.name}, level ${c.level} ${c.ascendancy ? `${c.ascendancy} (${c.className})` : c.className}`);
  const defence = deriveDefenceTags(profile);
  const build = [
    profile.damageTags.length ? `damage: ${profile.damageTags.join(", ")}` : "",
    defence.length ? `defence: ${defence.join(", ")}` : "",
  ].filter(Boolean);
  if (build.length) out.push(`Build tags: ${build.join("; ")}`);

  const worn = SLOTS.filter((s) => profile.gear[s]);
  if (!out.length && !worn.length && !profile.skills.length) return "";
  if (!worn.length) out.push("Equipped gear: none recorded.");
  else {
    out.push("Equipped gear (as the player last recorded it; may be out of date where marked):");
    for (const slot of worn) {
      const e = profile.gear[slot]!;
      const stale = isStale(profile, e, now) ? ", POSSIBLY STALE" : "";
      out.push(`- ${SLOT_LABELS[slot]} [synced ${formatAge(e.syncedAt, now)}${stale}]: ${itemLine(e.item)}`);
    }
  }
  if (profile.skills.length) {
    out.push("Skills the player recorded, in the order saved (supports are the gems in its sockets; free sockets are unfilled):");
    for (const skill of profile.skills) out.push(`- ${skillLine(profile, skill, now)}`);
  }
  return out.join("\n");
}

function skillLine(profile: Profile, skill: SkillEntry, now: number): string {
  const g = skill.gem.gem;
  const facts = [levelText(g), g.quality ? `quality ${g.quality}%` : "", g.cost ? `cost ${g.cost}` : "", g.reservation ? `reserves ${g.reservation}` : ""].filter(Boolean).join(", ");
  const free = g.supportSockets - skill.supports.length;
  const supports = skill.supports.length ? skill.supports.map((s) => s.name).join(", ") : "none";
  const sockets = g.supportSockets ? `, ${free > 0 ? `${free} free support socket${free === 1 ? "" : "s"}` : "no free support sockets"}` : ", takes supports like any skill but comes without a gem, so how many sockets it has isn't known: never say it has none";
  const stale = skillStale(profile, skill, now) ? `; POSSIBLY STALE, saved ${skillAge(skill, now)}` : "";
  return `${g.name}${facts ? ` (${facts})` : ""}: supports ${supports}${sockets}${stale}`;
}
