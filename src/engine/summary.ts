import type { ItemReport } from "./analyze";

/** Plain-text facts about an analyzed item: for the model, and for copying out. Every number comes from the engine. */
export function summarizeReport(report: ItemReport): string {
  const { item, base } = report;
  const out: string[] = [];
  out.push(`Item: ${[item.name, item.baseType].filter(Boolean).join(", ")} (${item.rarity} ${item.itemClass})`);
  if (base && base.name !== item.baseType) out.push(`Base: ${base.name}`);
  const facts = [
    item.itemLevel !== undefined ? `item level ${item.itemLevel}` : undefined,
    item.quality !== undefined ? `quality ${item.quality}%` : undefined,
    item.corrupted ? "corrupted" : undefined,
  ].filter(Boolean);
  if (facts.length) out.push(`Facts: ${facts.join(", ")}`);
  const req = item.requirements;
  const reqParts = [
    req.level ? `level ${req.level}` : "",
    req.str ? `${req.str} Str` : "",
    req.dex ? `${req.dex} Dex` : "",
    req.int ? `${req.int} Int` : "",
  ].filter(Boolean);
  if (reqParts.length) out.push(`Requires: ${reqParts.join(", ")}`);

  for (const [k, v] of Object.entries(item.properties)) out.push(`${k}: ${v}`);

  if (report.weapon) {
    const w = report.weapon.modeled;
    out.push(`Weapon DPS (engine): ${round(w.totalDps)} total, ${round(w.physicalDps)} physical, ${round(w.elementalDps)} elemental at ${w.attacksPerSecond} attacks/s`);
  }
  if (report.defence) {
    const d = report.defence.modeled;
    out.push(`Defences (engine): ${d.armour} armour, ${d.evasion} evasion, ${d.energyShield} energy shield`);
  }
  const q = report.atMaxQuality;
  if (q && !report.locked) {
    const sign = q.changePercent >= 0 ? "+" : "";
    if (q.defence && report.defence) {
      const now = report.defence.modeled;
      const parts = (["armour", "evasion", "energyShield"] as const).filter((k) => q.defence![k] || now[k]).map((k) => `${q.defence![k]} ${k === "energyShield" ? "energy shield" : k} (now ${now[k]})`);
      out.push(`At ${q.quality}% quality (engine): ${parts.join(", ")}; ${sign}${q.changePercent}% on the item's total defence. Quality adds ${q.quality}% to the item's increased defences (the same sum as its % increased modifiers: it is not a separate multiplier), so don't work it out yourself.`);
    } else if (q.weapon && report.weapon) {
      const w = report.weapon.modeled;
      out.push(`At ${q.quality}% quality (engine): ${round(q.weapon.totalDps)} DPS (now ${round(w.totalDps)}), physical ${q.weapon.physical.min}-${q.weapon.physical.max} (now ${w.physical.min}-${w.physical.max}); ${sign}${q.changePercent}%. Quality adds ${q.quality}% to the weapon's increased physical damage (the same sum as its % increased modifiers: it is not a separate multiplier), so don't work it out yourself.`);
    }
  }
  if (report.locked) out.push(report.locked);
  if (report.maxPrefixes !== undefined && !report.locked) {
    out.push(
      `Affixes: ${report.prefixes}/${report.maxPrefixes} prefixes, ${report.suffixes}/${report.maxSuffixes} suffixes (open: ${Math.max(0, report.maxPrefixes - report.prefixes)} prefix, ${Math.max(0, (report.maxSuffixes ?? 0) - report.suffixes)} suffix)`,
    );
  }

  out.push("Modifiers:");
  for (const r of report.mods) {
    const lines = [r.mod.text, ...(r.mod.extraLines ?? [])].join(" / ");
    const kind = r.mod.kind === "explicit" ? (r.affix ?? "explicit") : r.mod.kind;
    const m = r.match;
    if (r.mod.unrevealed) {
      out.push(`- [${kind}] unrevealed desecrated modifier`);
    } else if (m) {
      const parts = [`T${m.tier} of ${m.tierCount} "${m.def.name}"`, `range ${m.def.text.replace(/\n/g, " / ")}`];
      if (m.rollPercent !== undefined) parts.push(`roll ${m.rollPercent}% of range`);
      if (m.bestAtItemLevel && !report.locked) parts.push(`best possible at this item level: T${m.bestAtItemLevel.tier}`);
      if (m.next && !report.locked) parts.push(`next tier T${m.next.tier} ${m.next.text.replace(/\n/g, " / ")} needs item level ${m.next.requiredLevel}${m.next.available ? "" : " (not possible on this item)"}`);
      out.push(`- [${kind}] ${lines}: ${parts.join("; ")}`);
    } else {
      out.push(`- [${kind}] ${lines}`);
    }
  }

  if (report.upgrades.length && !report.locked) {
    out.push("Upgrade options (engine-calculated change to the item's own DPS or total defence):");
    for (const u of report.upgrades) {
      out.push(`- ${u.label}: ${u.detail}; ${u.changePercent >= 0 ? "+" : ""}${u.changePercent}%${u.available ? "" : ` (unavailable: ${u.reason})`}`);
    }
  }
  for (const n of report.notes) out.push(`Note: ${n}`);
  if (/\bquest items?\b/i.test(item.itemClass)) out.push(`Note: ${QUEST_ITEM_NOTE}`);
  out.push(`Game data version: ${report.gameVersion}`);
  return out.join("\n");
}

/** From the wiki's "Quest item" page (read 2026-12-21); it says nothing of league quest items, and says items can be dropped, which players report isn't so for these. */
export const QUEST_ITEM_NOTE = "Quest items can't be traded or put in a stash (wiki, Quest item). Whether this particular item can be dropped isn't known (players report that the current league's quest items can't be dropped), and nothing says what it is for: never offer the wiki's general line about dropping quest items as applying to it, say only what a source for this item says, and take the player's word on what the game lets them do.";

const round = (n: number): number => Math.round(n * 10) / 10;

/**
 * One line of facts about an item, for a question that holds many (decision 0016, amended by #86): name, base, class, item level,
 * requirements, properties, the engine's DPS or defences, and every modifier with its tier where the engine knows it. No upgrade lists.
 */
export function compactReport(report: ItemReport): string {
  const { item, base } = report;
  const req = item.requirements;
  const reqText = [req.level ? `level ${req.level}` : "", req.str ? `${req.str} Str` : "", req.dex ? `${req.dex} Dex` : "", req.int ? `${req.int} Int` : ""].filter(Boolean).join(", ");
  const props = Object.entries(item.properties).map(([k, v]) => `${k} ${v}`);
  const parts = [
    `${[item.name, item.baseType].filter(Boolean).join(", ")} (${item.rarity} ${item.itemClass}${base && base.name !== item.baseType ? `, base ${base.name}` : ""})`,
    item.itemLevel !== undefined ? `item level ${item.itemLevel}` : "",
    item.quality !== undefined ? `quality ${item.quality}%` : "",
    item.corrupted && !report.locked ? "corrupted" : "",
    reqText ? `requires ${reqText}` : "",
    ...props,
  ];
  if (report.weapon) {
    const w = report.weapon.modeled;
    parts.push(`DPS ${round(w.totalDps)} (${round(w.physicalDps)} physical, ${round(w.elementalDps)} elemental, ${w.attacksPerSecond} attacks/s)`);
  }
  if (report.defence) {
    const d = report.defence.modeled;
    parts.push(`defences ${d.armour} armour, ${d.evasion} evasion, ${d.energyShield} energy shield`);
  }
  if (report.locked) parts.push(report.locked.replace(/^This item is /, ""));
  const mods = report.mods.map((r) => {
    if (r.mod.unrevealed) return "unrevealed desecrated modifier";
    const text = [r.mod.text, ...(r.mod.extraLines ?? [])].join(" / ");
    return r.match ? `${text} (T${r.match.tier}/${r.match.tierCount})` : text;
  });
  if (mods.length) parts.push(`modifiers: ${mods.join("; ")}`);
  return `${parts.filter(Boolean).join("; ")}.`;
}
