import { analyzeItem, type ItemReport } from "../engine/analyze";
import { compareItems, itemCard } from "../engine/components";
import type { GameDataIndex } from "../engine/data/gamedata";
import { parseItem } from "../engine/item/parse";
import { createProfile, emptyProfile, setBuild, setSlot, type Profile, type SlotId } from "../engine/profile";
import { placeLine, placeView, type PlaceView, type Visit } from "../engine/place";
import { analyzeText, characterText, comparisonFacts, factsOf, gearSlotIds, makeRefLookup, wornComparisons } from "../answer/context";
import type { RefLookup } from "../engine/components";
import { resolveItem } from "./cases";
import type { EvalCase } from "./types";

/** What the app would tell the model for a case, built with the same engine code the app uses. */
export interface CaseContext {
  profile?: Profile;
  report?: ItemReport;
  facts?: string;
  comparison?: string;
  character?: string;
  slotIds: SlotId[];
  refLookup: RefLookup;
  /** The saved gear the item would be compared with. */
  worn: ItemReport[];
  /** Where the player is, as the app tells the model, and the area behind it (for the search hint). */
  place?: string;
  placeView?: PlaceView;
}

/** The case's area as the tracker would hold it: the areas before, oldest first, then the current one. */
function caseArea(c: EvalCase, now: number): PlaceView | undefined {
  if (!c.area) return undefined;
  const who = c.character?.name ?? "Player";
  const visits: Visit[] = [...(c.area.before ?? [])].reverse().map((b) => ({ id: b.id, level: 1, ...(b.name ? { name: b.name } : {}), deaths: {} }));
  visits.push({ id: c.area.id, level: c.area.level, ...(c.area.name ? { name: c.area.name } : {}), ...(c.area.minutesAgo !== undefined ? { at: now - c.area.minutesAgo * 60_000 } : {}), deaths: c.area.deaths ? { [who]: c.area.deaths } : {} });
  return placeView(visits, { playerName: who });
}

export function buildCaseContext(c: EvalCase, index: GameDataIndex, now = Date.now()): CaseContext {
  let profile: Profile | undefined;
  if (c.character || c.build || c.gear) {
    profile = c.character ? createProfile(c.character.name, c.character.className, c.character.level, now) : emptyProfile();
    if (profile.character && c.character?.ascendancy) profile = { ...profile, character: { ...profile.character, ascendancy: c.character.ascendancy } };
    if (c.build) profile = setBuild(profile, c.build);
    for (const [slot, text] of Object.entries(c.gear ?? {})) {
      const raw = resolveItem(text);
      profile = setSlot(profile, slot as SlotId, raw, now, parseItem(raw));
    }
  }
  const itemText = c.item ? resolveItem(c.item) : undefined;
  const report = itemText ? analyzeText(itemText, index) : undefined;
  const worn = wornComparisons(profile, report, itemText).slice(0, 2).map(({ entry }) => analyzeItem(entry.item, index));
  const area = caseArea(c, now);
  return {
    place: area && placeLine(area, now),
    placeView: area,
    profile,
    report,
    facts: report ? factsOf(report) : undefined,
    comparison: comparisonFacts(profile, report, itemText, index),
    character: characterText(profile),
    slotIds: gearSlotIds(profile),
    refLookup: makeRefLookup({ report, profile, index }),
    worn,
  };
}

export interface EngineEnv {
  context: CaseContext;
  gameVersion: string;
  wikiVersion?: string;
  /** The exchange rate of one `have` in `want`, read through the same tool backend as the run (so a replay agrees with itself). */
  rate: (have: string, want: string) => Promise<number>;
}

/**
 * A number or text from the engine, computed when the case runs. Specs:
 * dps, armour, evasion, energyShield, bestUpgrade (percent), tier:<text of a mod>,
 * compare:<row label>:<pct|diff|a|b> (hovered item against the first saved item it would replace),
 * rate:<have>:<want>[:<amount>], wikiVersion, gameVersion.
 */
export async function engineValue(spec: string, env: EngineEnv): Promise<number | string> {
  // "...+200" adds a number to the value: a total across two things.
  const plus = /^(.*[^+])\+(\d+(?:\.\d+)?)$/.exec(spec);
  if (plus && !spec.startsWith("tier:")) {
    const inner = await engineValue(plus[1]!, env);
    if (typeof inner !== "number") throw new Error(`"${plus[1]}" isn't a number, so nothing can be added to it`);
    return inner + Number(plus[2]);
  }
  const { report, worn } = env.context;
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`The case has no ${what} for "${spec}"`);
    return value;
  };
  const [kind, ...rest] = spec.split(":");
  switch (kind) {
    case "gameVersion":
      return env.gameVersion;
    case "wikiVersion":
      return need(env.wikiVersion, "wiki version");
    case "dps":
      return Math.round(need(need(report, "item").weapon, "weapon").modeled.totalDps * 10) / 10;
    case "armour":
    case "evasion":
    case "energyShield": {
      const d = need(need(report, "item").defence, "defence").modeled;
      return kind === "armour" ? d.armour : kind === "evasion" ? d.evasion : d.energyShield;
    }
    case "bestUpgrade":
      return need(itemCard(need(report, "item"), { withBest: true }).best, "available upgrade").gain;
    case "tier": {
      const text = rest.join(":").toLowerCase();
      const mod = need(report, "item").mods.find((m) => m.mod.text.toLowerCase().includes(text) && m.match);
      return need(mod?.match, `mod containing "${text}"`).tier;
    }
    case "compare": {
      const [label, field] = rest;
      const other = need(worn[0], "saved item to compare with");
      const data = compareItems(need(report, "item"), other, { a: "This", b: "Worn" });
      const row = need(data.rows.find((r) => r.label.toLowerCase() === (label ?? "").toLowerCase()), `comparison row "${label}"`);
      const value = row[(field ?? "pct") as "pct" | "diff" | "a" | "b"];
      return need(value, `${field} in row "${label}"`);
    }
    case "rate": {
      const [have, want, amount] = rest;
      return (await env.rate(need(have, "currency"), need(want, "currency"))) * (amount ? Number(amount) : 1);
    }
    default:
      throw new Error(`Unknown engine value "${spec}"`);
  }
}
