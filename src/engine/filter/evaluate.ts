import type { Block, BlockRef, Candidate, Condition, EvalContext, Evaluation, FilterItem, ParsedFilter, Visibility } from "./types";

// What a filter does to one copied item. Blocks run top to bottom; the first one whose conditions all hold decides, unless it says
// Continue. A condition the app can't read from copied text is "unknown", never guessed: a block with one (and no condition that
// fails) may or may not match, and the result says so (principle 4).

type Verdict = { r: "yes" | "no" } | { r: "unknown"; why: string };
const YES: Verdict = { r: "yes" };
const NO: Verdict = { r: "no" };
const unknown = (why: string): Verdict => ({ r: "unknown", why });
const bool = (b: boolean): Verdict => (b ? YES : NO);

const RARITIES = ["normal", "magic", "rare", "unique"];

/** The game treats currency, gems and the like as normal items for the Rarity condition. */
function rarityRank(rarity: string): number {
  const i = RARITIES.indexOf(rarity.trim().toLowerCase());
  return i < 0 ? 0 : i;
}

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) && s.trim() !== "" ? n : undefined;
};

function compare(have: number, op: Condition["op"], want: number): boolean {
  switch (op) {
    case "=":
    case "==":
      return have === want;
    case "!=":
      return have !== want;
    case "<":
      return have < want;
    case "<=":
      return have <= want;
    case ">":
      return have > want;
    case ">=":
      return have >= want;
  }
}

/** A number condition. Several values with = or == mean any of them. */
function numeric(have: number | undefined, c: Condition, missing: Verdict): Verdict {
  if (have === undefined) return missing;
  const wants = c.values.map(num);
  if (!wants.length || wants.some((w) => w === undefined)) return unknown(`${c.name} has a value the app can't read (${c.values.join(" ")})`);
  if (c.op === "=" || c.op === "==") return bool(wants.some((w) => have === w));
  if (c.op === "!=") return bool(wants.every((w) => have !== w));
  return bool(compare(have, c.op, wants[0]!));
}

/** Text conditions: `=` matches a part of the name, `==` the whole of it; either may list several, any of which will do. */
function text(have: string, c: Condition, partialOk: boolean): Verdict {
  const h = have.trim().toLowerCase();
  const hit = (exact: boolean) => c.values.some((v) => (exact ? h === v.trim().toLowerCase() : h.includes(v.trim().toLowerCase())));
  switch (c.op) {
    case "==":
      return bool(hit(true));
    case "=":
      return bool(hit(!partialOk));
    case "!=":
      return bool(!hit(true));
    default:
      return unknown(`${c.name} used with ${c.op}, which doesn't mean anything for names`);
  }
}

function wantedBool(c: Condition): boolean | undefined {
  const v = c.values[0]?.toLowerCase();
  return v === "true" ? true : v === "false" ? false : undefined;
}

function flag(have: boolean, c: Condition): Verdict {
  const want = wantedBool(c);
  if (want === undefined) return unknown(`${c.name} has a value the app can't read (${c.values.join(" ")})`);
  return bool(c.op === "!=" ? have !== want : have === want);
}

/** A condition the copied text can't settle for some items: a flag that is only ever true for a rarer kind of item. */
function flagUnless(cannotHave: boolean, c: Condition, why: string): Verdict {
  const want = wantedBool(c);
  if (want === undefined) return unknown(`${c.name} has a value the app can't read (${c.values.join(" ")})`);
  // The item can't have it, so the flag is false.
  if (cannotHave) return bool(c.op === "!=" ? want : !want);
  return unknown(why);
}

export const COPY_LIMIT = "isn't in the copied item text";

function evalCondition(c: Condition, fi: FilterItem, ctx: EvalContext): Verdict {
  const it = fi.item;
  const raw = it.raw ?? "";
  switch (c.name.toLowerCase()) {
    case "class":
      return it.itemClass ? text(it.itemClass, c, true) : unknown(`the item class ${COPY_LIMIT}`);
    case "basetype": {
      const name = fi.base?.name ?? it.baseType;
      if (!name) return unknown(`the base type ${COPY_LIMIT}`);
      // A magic item's name has its affixes in it, so an exact match needs the base the game data found. Without it, a listed base that
      // isn't in the name at all can't be the item's base; one that is in the name might be.
      if ((c.op === "==" || c.op === "!=") && !fi.base && /^magic$/i.test(it.rarity)) {
        const inName = c.values.some((v) => name.toLowerCase().includes(v.trim().toLowerCase()));
        if (inName) return unknown("the base type of this magic item couldn't be separated from its modifier names, so an exact match can't be checked");
        return bool(c.op === "!=");
      }
      return text(name, c, true);
    }
    case "rarity": {
      const have = rarityRank(it.rarity);
      const wants = c.values.map((v) => RARITIES.indexOf(v.trim().toLowerCase()));
      if (!wants.length || wants.some((w) => w < 0)) return unknown(`Rarity has a value the app can't read (${c.values.join(" ")})`);
      if (c.op === "=" || c.op === "==") return bool(wants.includes(have));
      if (c.op === "!=") return bool(!wants.includes(have));
      return bool(compare(have, c.op, wants[0]!));
    }
    case "itemlevel":
      return numeric(it.itemLevel, c, unknown(`the item level ${COPY_LIMIT}`));
    case "arealevel":
      return numeric(ctx.areaLevel, c, unknown("the area level isn't in the copied item (it comes from the game log, and wasn't known)"));
    case "quality":
      return numeric(it.quality ?? 0, c, NO);
    case "stacksize": {
      const m = /^[\d,]+/.exec(it.properties["Stack Size"] ?? "");
      return numeric(m ? num(m[0]) : undefined, c, NO);
    }
    case "sockets": {
      if (c.values.some((v) => num(v) === undefined)) return unknown("a socket colour or link condition can't be read from the copy");
      const n = it.sockets ? it.sockets.split(/[\s-]+/).filter(Boolean).length : 0;
      return numeric(n, c, NO);
    }
    case "gemlevel": {
      const m = /^Level:\s*(\d+)/im.exec(raw) ?? /\(Level (\d+)\)/i.exec(raw);
      if (m) return numeric(Number(m[1]), c, NO);
      return /gem/i.test(it.itemClass) ? unknown(`the gem's level ${COPY_LIMIT}`) : NO;
    }
    case "waystonetier": {
      const m = /^Waystone Tier:\s*(\d+)/im.exec(raw);
      if (m) return numeric(Number(m[1]), c, NO);
      return /waystone/i.test(it.itemClass) ? unknown(`the waystone's tier ${COPY_LIMIT}`) : NO;
    }
    case "droplevel":
      return numeric(fi.base?.dropLevel, c, unknown("the base's drop level isn't known for this item"));
    case "basearmour":
    case "baseevasion":
    case "baseenergyshield": {
      const key = c.name.toLowerCase() === "basearmour" ? "armour" : c.name.toLowerCase() === "baseevasion" ? "evasion" : "energyShield";
      if (!fi.base?.props) return unknown("the base's own defence values aren't known for this item");
      return numeric(fi.base.props[key] ?? 0, c, NO);
    }
    case "corrupted":
      return flag(it.corrupted, c);
    case "mirrored":
      return flag(!!it.mirrored, c);
    case "identified":
      return flag(!it.unidentified, c);
    case "anyenchantment":
      return flag(it.mods.some((m) => m.kind === "enchant"), c);
    case "fractureditem": {
      if (it.mods.some((m) => m.kind === "fractured")) return flag(true, c);
      return it.advanced ? flag(false, c) : flagUnless(/^normal$/i.test(it.rarity) || it.rarity === "Currency", c, "a fractured modifier is only marked in the detailed (Ctrl+Alt+C) copy");
    }
    case "twicecorrupted":
      return flagUnless(!it.corrupted, c, "the copy shows Corrupted but not whether it is corrupted twice");
    case "isvaalunique":
    case "hasvaaluniquemod":
      return flagUnless(!/^unique$/i.test(it.rarity), c, `Vaal modifiers ${COPY_LIMIT}`);
    case "unidentifieditemtier":
      return it.unidentified ? unknown("the tier of an unidentified item's hidden modifiers isn't in the copy") : NO;
    case "hasexplicitmod": {
      if (/^normal$/i.test(it.rarity) || it.rarity === "Currency") return NO;
      if (!it.advanced) return unknown("modifier names are only in the detailed (Ctrl+Alt+C) copy");
      // `HasExplicitMod >= 2 "A" "B"`: at least two of the listed modifiers. With no count, at least one.
      const counted = num(c.values[0]) !== undefined;
      const names = (counted ? c.values.slice(1) : c.values).map((v) => v.toLowerCase());
      const have = it.mods.filter((m) => m.affixName && names.includes(m.affixName.toLowerCase())).length;
      return bool(counted ? compare(have, c.op, num(c.values[0])!) : have >= 1);
    }
    case "width":
    case "height":
      return unknown(`the item's size in the inventory ${COPY_LIMIT}`);
    default:
      return unknown(`${c.name} isn't a condition the app can read from a copied item`);
  }
}

interface BlockResult {
  r: "yes" | "no" | "unknown";
  unknown: string[];
}

function evalBlock(b: Block, fi: FilterItem, ctx: EvalContext): BlockResult {
  if (b.unreadable) return { r: "unknown", unknown: [b.unreadable] };
  const open: string[] = [];
  for (const c of b.conditions) {
    const v = evalCondition(c, fi, ctx);
    if (v.r === "no") return { r: "no", unknown: [] };
    if (v.r === "unknown") open.push(`${c.raw}: ${v.why}`);
  }
  return open.length ? { r: "unknown", unknown: open } : { r: "yes", unknown: [] };
}

const visOf = (b: Block): Visibility => (b.kind === "Hide" ? "hide" : b.kind === "Minimal" ? "minimal" : "show");

export function blockRef(b: Block): BlockRef {
  return { kind: b.kind, line: b.line, ...(b.section ? { section: b.section } : {}), ...(b.tag ? { tag: b.tag } : {}), conditions: b.conditions.map((c) => c.raw), actions: b.actions };
}

interface State {
  vis?: Visibility;
  decider?: Block;
  /** The decider is a block that only might match. */
  viaMaybe: boolean;
  matched: Block[];
  maybes: Map<Block, string[]>;
  done: boolean;
}

const keyOf = (s: State): string => `${s.done}|${s.vis ?? ""}|${s.decider?.line ?? ""}|${s.decider?.unreadable ? "u" : ""}`;

function merge(states: State[]): State[] {
  const by = new Map<string, State>();
  for (const s of states) {
    const k = keyOf(s);
    const have = by.get(k);
    if (!have) by.set(k, s);
    else {
      // The same outcome by two routes: keep the one with the fewest open questions.
      const keep = have.maybes.size <= s.maybes.size ? have : s;
      const other = keep === have ? s : have;
      for (const [b, why] of other.maybes) if (!keep.maybes.has(b)) keep.maybes.set(b, why);
      by.set(k, keep);
    }
  }
  return [...by.values()];
}

export function evaluateItem(filter: ParsedFilter, fi: FilterItem, ctx: EvalContext = {}): Evaluation {
  let states: State[] = [{ viaMaybe: false, matched: [], maybes: new Map(), done: false }];
  for (const b of filter.blocks) {
    if (states.every((s) => s.done)) break;
    const res = evalBlock(b, fi, ctx);
    if (res.r === "no") continue;
    const next: State[] = [];
    for (const s of states) {
      if (s.done) {
        next.push(s);
        continue;
      }
      if (res.r === "yes") {
        next.push({ ...s, vis: visOf(b), decider: b, viaMaybe: false, matched: [...s.matched, b], done: !b.continues });
      } else {
        const maybes = new Map(s.maybes).set(b, res.unknown);
        // It didn't match: the state carries on, with the question noted. It did: the state is decided by a block that might not apply.
        next.push({ ...s, maybes });
        next.push({ ...s, vis: b.unreadable ? undefined : visOf(b), decider: b, viaMaybe: true, maybes, done: !b.continues });
      }
    }
    states = merge(next);
  }
  const finals = states;
  const outcomes = new Set(finals.map((s) => (s.decider?.unreadable ? "unknown" : (s.vis ?? "show"))));
  const outcome = outcomes.size === 1 ? ([...outcomes][0] as Visibility | "unknown") : "unknown";
  const sole = finals.length === 1 ? finals[0]! : undefined;
  const certain = !!sole && !sole.viaMaybe && !sole.decider?.unreadable;
  const candidateOf = (b: Block, why: string[]): Candidate => ({ block: blockRef(b), unknown: why, outcome: b.unreadable ? "unknown" : visOf(b) });
  const deciders = new Map<Block, string[]>();
  for (const s of finals) if (s.viaMaybe && s.decider) deciders.set(s.decider, s.maybes.get(s.decider) ?? []);
  const definiteOnes = new Set(finals.filter((s) => !s.viaMaybe && s.decider).map((s) => s.decider!));
  const candidates = [...deciders].map(([b, why]) => candidateOf(b, why));
  // A Continue block that might match only styles the item when the outcome doesn't depend on it.
  const decidingLines = new Set([...deciders.keys(), ...definiteOnes].map((b) => b.line));
  const styling: Candidate[] = [];
  const seen = new Set<Block>();
  for (const s of finals) {
    for (const [b, why] of s.maybes) {
      if (decidingLines.has(b.line) || seen.has(b)) continue;
      seen.add(b);
      styling.push(candidateOf(b, why));
    }
  }
  if (sole && !sole.viaMaybe) {
    return { outcome, certain, ...(sole.decider ? { decidedBy: blockRef(sole.decider) } : {}), defaulted: !sole.decider, alsoMatched: sole.matched.slice(0, -1).filter((b) => b.continues).map(blockRef), candidates: [], stylingOnly: styling };
  }
  // Open: the definite block some paths end in is a candidate too.
  const all = [...candidates];
  for (const b of definiteOnes) all.push({ block: blockRef(b), unknown: [], outcome: visOf(b) });
  if (finals.some((s) => !s.decider)) all.push({ block: { kind: "Show", line: 0, tag: "no block matches: the game shows the item as it is", conditions: [], actions: [] }, unknown: [], outcome: "show" });
  all.sort((a, b) => (a.block.line || Infinity) - (b.block.line || Infinity));
  return { outcome, certain: false, defaulted: false, alsoMatched: [], candidates: all, stylingOnly: styling };
}
