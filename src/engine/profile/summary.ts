import type { ParsedItem } from "../item/types";
import { deriveDefenceTags, formatAge, isStale, SLOT_LABELS } from "./profile";
import { SLOTS, type Profile } from "./types";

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
    profile.skills.length ? `skills: ${profile.skills.join(", ")}` : "",
  ].filter(Boolean);
  if (build.length) out.push(`Build tags: ${build.join("; ")}`);

  const worn = SLOTS.filter((s) => profile.gear[s]);
  if (!worn.length) {
    if (!out.length) return "";
    out.push("Equipped gear: none recorded.");
    return out.join("\n");
  }
  out.push("Equipped gear (as the player last recorded it; may be out of date where marked):");
  for (const slot of worn) {
    const e = profile.gear[slot]!;
    const stale = isStale(profile, e, now) ? ", POSSIBLY STALE" : "";
    out.push(`- ${SLOT_LABELS[slot]} [synced ${formatAge(e.syncedAt, now)}${stale}]: ${itemLine(e.item)}`);
  }
  return out.join("\n");
}
