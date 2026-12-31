import { buildCard, buildData, buildMatches, readBuild, withBuild, type Choice } from "../engine/pob";
import type { ItemReport } from "../engine/analyze";
import { itemCard } from "../engine/components";
import { gemFacts } from "../engine/gem/describe";
import { looksLikeGem, parseGem } from "../engine/gem/parse";
import type { GameDataIndex } from "../engine/data/gamedata";
import { createProfile, emptyProfile, setBuild, type Profile } from "../engine/profile";
import type { Condition, GameTables } from "../engine/data/tablesQuery";
import type { TableName } from "../engine/data/tables";
import { placeLine, placeView, type PlaceView, type Visit } from "../engine/place";
import { analyzeText, characterText, factsOf, makeRefLookup, pickItem, type RefItem } from "../answer/context";
import type { PromptItem, Turn } from "../answer/prompt";
import { compactReport } from "../engine/summary";
import type { RefLookup } from "../engine/components";
import { resolveItem, resolvePob } from "./cases";
import type { EvalCase } from "./types";

/** What the app would tell the model for a case, built with the same engine code the app uses. */
/** An item of a case's conversation, as the app would hold it. */
export interface CaseItem extends RefItem {
  text: string;
  /** Absent for a gem. */
  report?: ItemReport;
  facts: string;
  compact: string;
}

export interface CaseContext {
  profile?: Profile;
  /** The item a tool call defaults to: the one added last in the latest question that had items. */
  report?: ItemReport;
  facts?: string;
  character?: string;
  /** The case's Path of Building build, as the build tool reads it. */
  pob?: Choice;
  buildMatches?: string;
  refLookup: RefLookup;
  /** Every item of the conversation, by ref, in the order they came in. */
  items: CaseItem[];
  /** The items each earlier turn holds, and the question's own. A question holding none is about `latest`. */
  turnItems: CaseItem[][];
  own: CaseItem[];
  latest: CaseItem[];
  /** The earlier turns' questions and the question, with {1} {2} in them turned into [item1: Name]. */
  turnQuestions: string[];
  question: string;
  /** The ref "hovered" stands for: set while the conversation has just one item. */
  alias?: string;
  /** The time "captured ... ago" counts from, and when each item was captured. */
  now: number;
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

export function buildCaseContext(c: EvalCase, index: GameDataIndex, now = Date.now(), tables?: GameTables): CaseContext {
  let profile: Profile | undefined;
  if (c.character || c.build) {
    profile = c.character ? createProfile(c.character.name, c.character.className, c.character.level, now) : emptyProfile();
    if (profile.character && c.character?.ascendancy) profile = { ...profile, character: { ...profile.character, ascendancy: c.character.ascendancy } };
    if (c.build) profile = setBuild(profile, c.build);
  }
  const items: CaseItem[] = [];
  const intern = (raw: string): CaseItem => {
    const text = resolveItem(raw);
    let found = items.find((i) => i.text === text);
    if (!found) {
      if (looksLikeGem(text)) {
        const gem = parseGem(text);
        found = { ref: `item${items.length + 1}`, name: gem.name || "Gem", text, facts: gemFacts(gem), compact: gemFacts(gem, undefined, true).split("\n").map((l) => l.slice(0, 160)).join("; "), gem: { gem, gameVersion: "" } };
        items.push(found);
        return found;
      }
      const report = analyzeText(text, index);
      found = { ref: `item${items.length + 1}`, name: report.item.name ?? report.item.baseType, text, report, facts: factsOf(report), compact: compactReport(report) };
      items.push(found);
    }
    return found;
  };
  // A turn that names no item is about the one before it, the first about the case's own item (the older, single-item way).
  const history = c.history ?? [];
  const turnItems = history.map((t, i) => (t.items ?? (t.item ? [t.item] : i === 0 && !c.items && c.item ? [c.item] : [])).map(intern));
  const mentioned = [...turnItems.flat()];
  const latestBefore = [...turnItems].reverse().find((t) => t.length) ?? [];
  const caseItems = (c.items ?? (c.item ? [c.item] : [])).map(intern);
  // A single item the earlier turns were about already isn't brought in again; any other is.
  const own = c.items ? caseItems : caseItems.filter((i) => !(history.length && latestBefore.includes(i)));
  const latest = own.length ? own : latestBefore.length ? latestBefore : caseItems;
  void mentioned;
  const expand = (q: string, list: readonly CaseItem[]): string => q.replace(/\{(\d+)\}/g, (m, n: string) => (list[Number(n) - 1] ? `[${list[Number(n) - 1]!.ref}: ${list[Number(n) - 1]!.name}]` : m));
  const report = items.length ? (own.length ? own : latest).at(-1)?.report : undefined;
  const area = caseArea(c, now);
  const build = c.pob ? readBuild(resolvePob(c.pob)) : undefined;
  const pob: Choice | undefined = build && { switched: false, found: { key: "case", name: "My build", pasted: false, savedAt: now - 2 * 3_600_000, build } };
  return {
    place: area && placeLine(area, now),
    placeView: area,
    profile,
    report,
    facts: report ? factsOf(report) : undefined,
    character: withBuild(characterText(profile), pob && buildCard(pob, buildData(tables), now)),
    ...(pob ? { pob, buildMatches: buildMatches(pob, buildData(tables), c.question) } : {}),
    refLookup: makeRefLookup(items),
    items,
    turnItems,
    own,
    latest,
    turnQuestions: history.map((t, i) => expand(t.q, turnItems[i]!)),
    question: expand(c.question, own),
    alias: items.length === 1 ? items[0]!.ref : undefined,
    now,
  };
}

/** What the model is told about an item: captured a minute before the case ran. */
export const promptItem = (i: CaseItem, now: number): PromptItem => ({ ref: i.ref, name: i.name, at: now - 60_000, facts: i.facts, compact: i.compact });

/** The item backend a tool call sees: the conversation's items by ref, the default being the one added last in the latest question that had items. */
export const caseItemPicker = (ctx: CaseContext) => (ref?: string) => pickItem(ctx.items, ctx.latest.map((i) => i.ref), ctx.latest.at(-1)?.ref, ref);

/**
 * The earlier turns as the app sends them (decision 0016, amended by #86): each question carries the items it holds, described where they first come
 * up, and a question that holds none is about the latest items of the conversation.
 */
export function caseHistory(c: EvalCase, ctx: CaseContext): { turns: Turn[]; items: PromptItem[]; latest: PromptItem[] } {
  const turns = (c.history ?? []).flatMap((t, i): Turn[] => {
    const held = ctx.turnItems[i]!.map((x) => promptItem(x, ctx.now));
    return [
      { role: "user", content: ctx.turnQuestions[i]!, ...(held.length ? { items: held } : {}), ...(t.lookups ? { lookups: t.lookups } : {}) },
      { role: "assistant", content: t.a },
    ];
  });
  return { turns, items: ctx.own.map((i) => promptItem(i, ctx.now)), latest: ctx.own.length ? [] : ctx.latest.map((i) => promptItem(i, ctx.now)) };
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
  const { report } = env.context;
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
