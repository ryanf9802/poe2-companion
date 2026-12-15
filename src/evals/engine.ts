import { analyzeItem, type ItemReport } from "../engine/analyze";
import { compareItems, itemCard } from "../engine/components";
import type { GameDataIndex } from "../engine/data/gamedata";
import { parseItem } from "../engine/item/parse";
import { addSupport, createProfile, emptyProfile, saveSkill, setBuild, setSlot, type Profile, type SlotId } from "../engine/profile";
import type { Condition, GameTables } from "../engine/data/tablesQuery";
import type { TableName } from "../engine/data/tables";
import { placeLine, placeView, type PlaceView, type Visit } from "../engine/place";
import { analyzeText, characterText, comparisonFacts, factsOf, gearSlotIds, makeRefLookup, wornComparisons } from "../answer/context";
import type { RefLookup } from "../engine/components";
import { resolveGem, resolveItem } from "./cases";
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
  /** The facts of the item each earlier turn was about, where the case names one. */
  historyFacts: (string | undefined)[];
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
  if (c.character || c.build || c.gear || c.skills) {
    profile = c.character ? createProfile(c.character.name, c.character.className, c.character.level, now) : emptyProfile();
    if (profile.character && c.character?.ascendancy) profile = { ...profile, character: { ...profile.character, ascendancy: c.character.ascendancy } };
    if (c.build) profile = setBuild(profile, c.build);
    for (const [slot, text] of Object.entries(c.gear ?? {})) {
      const raw = resolveItem(text);
      profile = setSlot(profile, slot as SlotId, raw, now, parseItem(raw));
    }
  }
  for (const s of c.skills ?? []) {
    const saved = saveSkill(profile!, resolveGem(s.gem), now);
    profile = saved.profile;
    for (const support of s.supports ?? []) profile = addSupport(profile, saved.gem.name, support, now);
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
    historyFacts: (c.history ?? []).map((t) => (t.item ? factsOf(analyzeText(resolveItem(t.item), index)) : undefined)),
    comparison: comparisonFacts(profile, report, itemText, index),
    character: characterText(profile),
    slotIds: gearSlotIds(profile),
    refLookup: makeRefLookup({ report, profile, index }),
    worn,
  };
}

/**
 * The earlier turns as the app sends them (decision 0016): the first question carries the item the conversation started with, a question
 * that brought in another item carries its facts, and `itemChanged` says the item now hovered isn't the one the last question was about.
 */
export function caseHistory(c: EvalCase, ctx: CaseContext): { turns: { role: "user" | "assistant"; content: string; facts?: string }[]; itemChanged: boolean } {
  let facts = ctx.historyFacts[0] ?? ctx.facts;
  const turns = (c.history ?? []).flatMap((t, i) => {
    const own = ctx.historyFacts[i];
    const brings = i > 0 && own !== undefined && own !== facts;
    if (own !== undefined) facts = own;
    const carried = i === 0 ? facts : brings ? facts : undefined;
    return [
      { role: "user" as const, content: t.q, ...(carried !== undefined ? { facts: carried } : {}) },
      { role: "assistant" as const, content: t.a },
    ];
  });
  return { turns, itemChanged: !!c.history?.length && !!ctx.facts && ctx.facts !== facts };
}

/** "waypoint=true,act<=6" as conditions on a table. */
function parseConditions(text: string): Condition[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part): Condition => {
      const m = /^(\w+)\s*(>=|<=|=)\s*(.+)$/.exec(part);
      if (!m) throw new Error(`Can't read the condition "${part}": write field=value, field>=n or field<=n`);
      const [, field, op, value] = m as unknown as [string, string, string, string];
      return { field, op: op === ">=" ? "atLeast" : op === "<=" ? "atMost" : "equals", value: /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value };
    });
}

export interface EngineEnv {
  context: CaseContext;
  gameVersion: string;
  wikiVersion?: string;
  /** The game tables, for "gamedata:" values. */
  tables?: GameTables;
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
    case "gamedata": {
      const tables = need(env.tables, "game tables (run `npm run data`)");
      const [what, table, ...more] = rest;
      if (what === "count") return tables.countWhere(table as TableName, parseConditions(more.join(":")));
      if (what === "field") {
        const [name, field] = more;
        const v = tables.fieldOf(table as TableName, need(name, "entry name"), need(field, "field"));
        if (typeof v !== "number" && typeof v !== "string") throw new Error(`${table} ${name}: ${field} isn't a number or text`);
        return v;
      }
      throw new Error(`Unknown gamedata value "${spec}": use count or field`);
    }
    case "rate": {
      const [have, want, amount] = rest;
      return (await env.rate(need(have, "currency"), need(want, "currency"))) * (amount ? Number(amount) : 1);
    }
    default:
      throw new Error(`Unknown engine value "${spec}"`);
  }
}
