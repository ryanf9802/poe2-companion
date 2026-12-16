import type { LoadoutReport, Total } from "./loadout";
import { SLOT_LABEL } from "./slots";
import type { StatKey } from "./stats";

// The report as text for the model (#106). The numbers are all here; the model chooses words, not sums.

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

function parts(t: Total, unit = ""): string {
  return t.parts.map((p) => `${p.piece} ${signed(p.value)}${unit}`).join(", ");
}

function line(label: string, t: Total, unit = ""): string {
  return t.parts.length ? `- ${label}: ${t.value}${unit} (${parts(t, unit)})` : `- ${label}: none`;
}

/** Facts for the model: build first, then the player's own numbers, the sums, the gaps, the ranked problems and what to keep. */
export function loadoutFacts(r: LoadoutReport, o: { cardLabel?: string; cardSummary?: string } = {}): string {
  const out: string[] = [];
  const n = r.pieces.length;
  const counted = r.pieces.filter((p) => p.active).length;
  out.push(`Gear review facts. The app added up the ${n} items the player sent${counted < n ? ` (${counted} counted)` : ""}; use these numbers and don't add anything up yourself. Players don't know their rares' names: refer to every piece the way the facts do, slot first ("your boots (Tide Stride)"), and never by the bare name alone.`);
  if (r.build) out.push(`Build (the player's own words; the review is for this build, refer to it): ${r.build}`);
  else out.push("No build is saved: review the gear for resistances, life and sockets, and say that a saved build in Settings would sharpen it.");
  if (r.tags.known) {
    const tagNames = (["physical", "fire", "cold", "lightning", "chaos", "elemental", "attack", "spell", "melee", "projectile", "minion"] as const).filter((k) => r.tags[k]);
    out.push(`Damage the build deals, read from it: ${tagNames.join(", ")}.`);
  }
  if (r.sheet) {
    const s = r.sheet;
    const bits = [s.fire !== undefined ? `fire ${s.fire}%` : "", s.cold !== undefined ? `cold ${s.cold}%` : "", s.lightning !== undefined ? `lightning ${s.lightning}%` : "", s.chaos !== undefined ? `chaos ${s.chaos}%` : "", s.life !== undefined ? `life ${s.life}` : ""].filter(Boolean);
    out.push(`From the player's character sheet (their own numbers, which win over sums from the items; they include passives and the area's penalty): ${bits.join(", ")}.`);
  }

  out.push("", "Slots (pieces sent):");
  for (const s of r.slots) out.push(`- ${SLOT_LABEL[s.slot]}${s.pieces.length > 1 ? ` x${s.pieces.length}` : ""}: ${s.pieces.join("; ")}`);
  if (r.missing.length) out.push(`Not among the items the player sent: ${r.missing.map((m) => m.label).join(", ")}. They may just not have been sent: ask, and never call these slots empty.`);
  for (const nt of r.notes) out.push(`Note: ${nt}`);
  for (const x of r.inactive) out.push(`Not counted (not in the totals, not to be judged or replaced): ${x.piece}: ${x.why}.`);

  out.push("", "Totals from the worn pieces (charms and flasks are left out: they only count while active):");
  const t = r.totals;
  const res = r.resistance;
  out.push(line("Fire resistance", t.fire, "%"), line("Cold resistance", t.cold, "%"), line("Lightning resistance", t.lightning, "%"), line("Chaos resistance", t.chaos, "%"));
  out.push(`Against the ${res.cap}% cap (the wiki's default; the maximum can be raised):`);
  for (const e of ["fire", "cold", "lightning"] as const) {
    const sheet = res.from[e] === "sheet";
    out.push(`- ${e}: ${res.effective[e]}%${sheet ? " (the player's character sheet)" : ` (gear ${res.fromItems[e]}% less ${res.penaltyAssumed ? "endgame's" : "the area's"} ${res.penalty}%, before passives)`}, ${res.gap[e] > 0 ? `${res.gap[e]} short of the cap` : "at the cap"}`);
  }
  if (Object.values(res.from).some((f) => f === "items")) {
    out.push(`The penalty is -10% per act after the first and -60% at endgame (the wiki's Resistance page).${res.penaltyAssumed ? " The player's area isn't known, so the endgame's is used." : ` The player's area is known, so ${res.penalty}% is used.`} THESE ARE ITEM SUMS, NOT THE PLAYER'S REAL RESISTANCES: passives add to them. Don't headline a negative number. Say that resistances look far short, give the gear total with the penalty ("${res.fromItems.cold}% cold from gear, and ${res.penaltyAssumed ? "endgame" : "this area"} takes ${res.penalty}% away"), and ask for the three numbers from the character screen.`);
  } else out.push("The player gave these numbers from their character sheet: state them and the gap in the first line of the answer.");
  for (const pen of r.penalties) {
    out.push(`- ${pen.piece} takes resistance away (${pen.takes.join("; ")}). Without it the three would be fire ${pen.without.fire}%, cold ${pen.without.cold}%, lightning ${pen.without.lightning}% (${(["fire", "cold", "lightning"] as const).map((e) => `${e} ${Math.max(0, r.resistance.cap - pen.without[e])} short`).join(", ")}). It gives in return: ${pen.gives.join("; ") || "nothing else"}. Weigh the two in points, for the build.`);
  }
  out.push(line("Flat life", t.lifeFlat));
  if (r.lifeFlat.source === "sheet") out.push(`  (the player says their life is ${r.lifeFlat.value})`);
  if (t.lifePct.parts.length) out.push(line("Increased maximum life", t.lifePct, "%"));
  out.push(r.noLife.length ? `- No life modifier on: ${r.noLife.join(", ")}` : "- Every piece that can roll life has some");
  out.push(line("Strength", t.strength), line("Dexterity", t.dexterity), line("Intelligence", t.intelligence));
  out.push(line("Armour", t.armour), line("Evasion", t.evasion), line("Energy shield", t.energyShield));
  out.push(line("Movement speed", t.movement, "%"), line("Spirit", t.spirit));

  if (r.sockets.length) {
    out.push("", "Rune sockets (an empty socket is only reported when it is certain; where the runes can't be counted, say nothing about empty sockets):");
    for (const s of r.sockets) {
      const filled = s.filled === undefined ? "runes can't be counted" : `${s.filled} filled${s.empty ? `, ${s.empty} EMPTY` : ""}`;
      const what = s.sockets ? `${s.sockets} socket${s.sockets === 1 ? "" : "s"}, ${filled}` : s.canAdd ? "no socket shown (an Artificer's Orb could add one)" : s.corrupted ? "no socket shown (corrupted: can't be changed)" : "no socket shown";
      out.push(`- ${s.piece} (${SLOT_LABEL[s.slot]}): ${what}${s.advice ? `. Rune for a free socket: ${s.advice}` : ""}`);
    }
    out.push("Elemental runes give resistance on armour only; on weapons the same runes add damage. Suggest the rune the facts name for that kind of item, with its effect and the level it needs. A Perfect rune is only made by using a Masterwork Rune on a Greater rune that is already socketed (the wiki's Rune page): mention it at most once, as a later luxury for a socketed Greater rune, never as something to swap in.");
  }
  if (r.runeUpgrades.length) {
    out.push("", "Runes already socketed that a better rune could replace (cheap to find):");
    for (const u of r.runeUpgrades) out.push(`- ${u.text}`);
  }
  out.push("", r.open.length ? `Open affixes (these pieces can still be crafted on): ${r.open.map((o) => `${o.piece} (${o.prefixes} prefix, ${o.suffixes} suffix)`).join("; ")}.` : "Open affixes: none. Every rare that isn't corrupted already has all its prefixes and suffixes, so don't tell the player to add modifiers to a piece: the fixes are replacing a piece or runes.");
  if (r.dead.length) {
    out.push("", "Modifiers that do nothing for the stated build (clear mismatches only; they only break ties between pieces, they are never a reason to replace one):");
    for (const d of r.dead) out.push(`- ${d.piece}: "${d.line}": ${d.reason}`);
  }
  if (r.minor.length) out.push("", `Real but minor (flat damage of another element: not a reason to replace anything): ${r.minor.map((m) => `${m.piece}: "${m.line}"`).join("; ")}.`);
  if (r.candidates.length) {
    out.push("", "Pieces to replace, in this order (the first one is the first piece to replace; a score: what the slot could give of the missing life and resistance against what the piece gives now, plus small parts for modifiers that do nothing, low item level and low tiers; weapons and uniques aren't ranked):");
    r.candidates.forEach((c, i) => out.push(`${i + 1}. ${c.piece}: score ${c.score}; gives ${c.gives}; ${c.parts.join("; ")}`));
  }
  if (r.path.length) {
    const total = r.path.reduce((n, s) => n + s.resistance, 0);
    out.push("", `Path to the cap (the gap is ${(["fire", "cold", "lightning"] as const).map((e) => `${e} ${r.resistance.gap[e]}`).join(", ")}; the steps bring about +${total} resistance points together, so one step alone is never the plan). Give the answer in the same two parts, at most 5 numbered items in all:`);
    out.push("Cheap now (runes and sockets):");
    r.path.filter((s) => s.phase === "cheap").forEach((s, i) => out.push(`${i + 1}. ${s.text}`));
    out.push("Then replace, in this order:");
    r.path.filter((s) => s.phase === "replace").forEach((s, i) => out.push(`${i + 1}. ${s.text}`));
  }

  out.push("", "Problems, ranked by rule (resistance, life, what to replace first, sockets, runes to upgrade, charms and flasks last). Fix the first first:");
  r.problems.forEach((p, i) => out.push(`${i + 1}. ${p.title}. ${p.reason} Cheapest fix: ${p.fix}`));
  if (!r.problems.length) out.push("(none found)");
  if (r.keep.length) out.push("", `Keep, don't tell the player to replace (they give a large share of what the gear has of life or resistance): ${r.keep.map((k) => `${k.piece} (${k.why})`).join("; ")}.`);
  if (o.cardLabel) out.push("", `The app made a Market filters card for the first piece to replace (${o.cardLabel})${o.cardSummary ? `: ${o.cardSummary}` : ""}. Put [[market:review]] alone on a line after your list.`);
  return out.join("\n");
}

export type { StatKey };
