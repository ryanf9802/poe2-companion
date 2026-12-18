import type { CellValue, Doc } from "./types";
import { MAX_FORMULA } from "./types";

// The formulas of a document's cells (decision 0030). Computed here, in code, never by the model, and never with eval: a tokenizer, a parser
// into a small tree and an evaluator over it. A bad formula is an error shown in its cell, never a crash.

/** What a cell evaluates to. An error is a value, so it can sit in a cell and in a range. */
export class DocError {
  constructor(
    readonly code: "#PARSE!" | "#NAME?" | "#REF!" | "#VALUE!" | "#DIV/0!" | "#CYCLE!" | "#TOODEEP!",
    readonly why: string,
  ) {}
}
export type Value = number | string | boolean | null | DocError;

// ---------- tokens ----------

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "id"; v: string }
  | { t: "col"; v: string }
  | { t: "op"; v: string };

const MAX_DEPTH = 40;
const MAX_NODES = 500;

class ParseError extends Error {}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)/.exec(src.slice(i));
      if (!m) throw new ParseError(`unexpected "${c}"`);
      out.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
    } else if (c === '"') {
      const end = src.indexOf('"', i + 1);
      if (end < 0) throw new ParseError("a text is not closed");
      out.push({ t: "str", v: src.slice(i + 1, end) });
      i = end + 1;
    } else if (c === "[") {
      const end = src.indexOf("]", i + 1);
      if (end < 0) throw new ParseError("a [column name] is not closed");
      out.push({ t: "col", v: src.slice(i + 1, end).trim() });
      i = end + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: "id", v: m[0] });
      i += m[0].length;
    } else if ("<>=".includes(c)) {
      const two = src.slice(i, i + 2);
      if (two === "<=" || two === ">=" || two === "<>") {
        out.push({ t: "op", v: two });
        i += 2;
      } else {
        out.push({ t: "op", v: c });
        i++;
      }
    } else if ("+-*/(),:".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
    } else throw new ParseError(`unexpected "${c}"`);
  }
  return out;
}

// ---------- the tree ----------

type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "name"; v: string }
  | { k: "range"; a: { col: number; row: number }; b: { col: number; row: number } }
  | { k: "neg"; x: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "call"; fn: string; args: Node[] };

const CELL = /^([A-Za-z]{1,2})(\d{1,4})$/;

/** "A" is 0, "B" is 1 ... "AA" is 26. */
export function columnIndex(letters: string): number {
  return [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}
export function columnLetters(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function parse(src: string): Node {
  const toks = tokenize(src);
  let at = 0;
  let nodes = 0;
  const peek = (): Tok | undefined => toks[at];
  const isOp = (v: string): boolean => {
    const t = peek();
    return t?.t === "op" && t.v === v;
  };
  const make = <N extends Node>(n: N): N => {
    if (++nodes > MAX_NODES) throw new ParseError("the formula is too long");
    return n;
  };
  const expr = (depth: number): Node => {
    if (depth > MAX_DEPTH) throw new ParseError("the formula is nested too deeply");
    let left = additive(depth + 1);
    const t = peek();
    if (t?.t === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(t.v)) {
      at++;
      left = make({ k: "bin", op: t.v, a: left, b: additive(depth + 1) });
    }
    return left;
  };
  const additive = (depth: number): Node => {
    let left = term(depth);
    while (isOp("+") || isOp("-")) {
      const op = (toks[at++] as { v: string }).v;
      left = make({ k: "bin", op, a: left, b: term(depth) });
    }
    return left;
  };
  const term = (depth: number): Node => {
    let left = unary(depth);
    while (isOp("*") || isOp("/")) {
      const op = (toks[at++] as { v: string }).v;
      left = make({ k: "bin", op, a: left, b: unary(depth) });
    }
    return left;
  };
  const unary = (depth: number): Node => {
    if (depth > MAX_DEPTH) throw new ParseError("the formula is nested too deeply");
    if (isOp("-")) {
      at++;
      return make({ k: "neg", x: unary(depth + 1) });
    }
    if (isOp("+")) {
      at++;
      return unary(depth + 1);
    }
    return primary(depth);
  };
  const cellOf = (id: string): { col: number; row: number } | undefined => {
    const m = CELL.exec(id);
    return m ? { col: columnIndex(m[1]!), row: Number(m[2]) - 1 } : undefined;
  };
  const primary = (depth: number): Node => {
    const t = toks[at++];
    if (!t) throw new ParseError("the formula ends too soon");
    if (t.t === "num") return make({ k: "num", v: t.v });
    if (t.t === "str") return make({ k: "str", v: t.v });
    if (t.t === "col") return make({ k: "name", v: t.v });
    if (t.t === "op") {
      if (t.v !== "(") throw new ParseError(`unexpected "${t.v}"`);
      const inner = expr(depth + 1);
      if (!isOp(")")) throw new ParseError('a ")" is missing');
      at++;
      return inner;
    }
    const up = t.v.toUpperCase();
    if (isOp("(")) {
      at++;
      const args: Node[] = [];
      if (!isOp(")")) {
        for (;;) {
          args.push(expr(depth + 1));
          if (isOp(",")) at++;
          else break;
        }
      }
      if (!isOp(")")) throw new ParseError('a ")" is missing');
      at++;
      return make({ k: "call", fn: up, args });
    }
    if (up === "TRUE" || up === "FALSE") return make({ k: "bool", v: up === "TRUE" });
    // A name can also read as a cell (a column called "A1"): the cell reading is used only when no column has the name, which the evaluator checks.
    const a = cellOf(t.v);
    if (a && isOp(":")) {
      at++;
      const e = toks[at++];
      const b = e?.t === "id" ? cellOf(e.v) : undefined;
      if (!b) throw new ParseError('a range needs a cell after ":"');
      return make({ k: "range", a, b });
    }
    return make({ k: "name", v: t.v });
  };
  const root = expr(0);
  if (at < toks.length) throw new ParseError(`unexpected "${(toks[at] as { v: string | number }).v}"`);
  return root;
}

// ---------- evaluating ----------

const err = (code: DocError["code"], why: string): DocError => new DocError(code, why);
const isErr = (v: unknown): v is DocError => v instanceof DocError;

interface Ctx {
  doc: Doc;
  parsed: Map<string, Node | DocError>;
  done: Map<string, Value>;
  visiting: Set<string>;
}

function parsed(ctx: Ctx, formula: string): Node | DocError {
  const known = ctx.parsed.get(formula);
  if (known) return known;
  let out: Node | DocError;
  if (formula.length > MAX_FORMULA) out = err("#PARSE!", "the formula is too long");
  else {
    try {
      out = parse(formula.replace(/^\s*=/, ""));
    } catch (e) {
      out = err("#PARSE!", e instanceof ParseError ? e.message : "the formula can't be read");
    }
  }
  ctx.parsed.set(formula, out);
  return out;
}

const columnByName = (doc: Doc, name: string): number => doc.columns.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());

/** The stored value of a cell, or what its column's formula gives. Cycles and errors are values. */
function cellValue(ctx: Ctx, row: number, col: number): Value {
  const key = `${row}:${col}`;
  if (ctx.done.has(key)) return ctx.done.get(key)!;
  if (ctx.visiting.has(key)) return err("#CYCLE!", "the formula refers to itself");
  const r = ctx.doc.rows[row];
  const column = ctx.doc.columns[col];
  if (!r || !column) return err("#REF!", "no such cell");
  const raw: CellValue = r.cells[col] ?? null;
  let out: Value;
  const formula = typeof raw === "string" && raw.trim().startsWith("=") ? raw : (raw === null || raw === "") && column.formula ? column.formula : undefined;
  if (formula) {
    ctx.visiting.add(key);
    const tree = parsed(ctx, formula);
    out = isErr(tree) ? tree : evaluate(ctx, tree, row, 0);
    ctx.visiting.delete(key);
  } else if (column.type === "number" && typeof raw === "string" && raw.trim() !== "" && Number.isFinite(Number(raw))) out = Number(raw);
  else if (column.type === "check") out = raw === true || raw === "true";
  else out = raw;
  ctx.done.set(key, out);
  return out;
}

type Arg = Value | Value[];

/** A range's values, row by row, left to right. */
function rangeValues(ctx: Ctx, a: { col: number; row: number }, b: { col: number; row: number }): Value[] | DocError {
  const [c1, c2] = [Math.min(a.col, b.col), Math.max(a.col, b.col)];
  const [r1, r2] = [Math.min(a.row, b.row), Math.max(a.row, b.row)];
  if (c2 >= ctx.doc.columns.length || r2 >= ctx.doc.rows.length || c1 < 0 || r1 < 0) return err("#REF!", "the range is outside the document");
  const out: Value[] = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(cellValue(ctx, r, c));
  return out;
}

/** Evaluates a node. `row` is the row a bare column name means (-1: none, as in a footer). */
function evaluate(ctx: Ctx, n: Node, row: number, depth: number): Value {
  const v = evalArg(ctx, n, row, depth, false);
  return Array.isArray(v) ? err("#VALUE!", "a range needs a function such as SUM") : v;
}

function evalArg(ctx: Ctx, n: Node, row: number, depth: number, wantRange: boolean): Arg {
  if (depth > MAX_DEPTH) return err("#TOODEEP!", "the formula is nested too deeply");
  switch (n.k) {
    case "num":
    case "str":
    case "bool":
      return n.v;
    case "name": {
      const col = columnByName(ctx.doc, n.v);
      if (col < 0) {
        const m = CELL.exec(n.v);
        if (m) {
          const at = { col: columnIndex(m[1]!), row: Number(m[2]) - 1 };
          if (at.col >= ctx.doc.columns.length || at.row >= ctx.doc.rows.length) return err("#REF!", `${n.v} is outside the document`);
          return cellValue(ctx, at.row, at.col);
        }
        return err("#NAME?", `no column called "${n.v}"`);
      }
      if (wantRange) {
        const out: Value[] = [];
        for (let r = 0; r < ctx.doc.rows.length; r++) out.push(cellValue(ctx, r, col));
        return out;
      }
      if (row < 0) return err("#REF!", `"${n.v}" has no row here: use a function such as SUM(${n.v})`);
      return cellValue(ctx, row, col);
    }
    case "range":
      return rangeValues(ctx, n.a, n.b);
    case "neg": {
      const x = evaluate(ctx, n.x, row, depth + 1);
      const num = toNumber(x);
      return typeof num === "number" ? -num : num;
    }
    case "bin": {
      const a = evaluate(ctx, n.a, row, depth + 1);
      const b = evaluate(ctx, n.b, row, depth + 1);
      return binary(n.op, a, b);
    }
    case "call":
      return call(ctx, n.fn, n.args, row, depth + 1);
  }
}

/** A value as a number: blank is 0, true is 1, text that reads as a number is that number. */
function toNumber(v: Value): number | DocError {
  if (isErr(v)) return v;
  if (v === null || v === "") return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) ? n : err("#VALUE!", `"${v.slice(0, 30)}" is text, not a number`);
}

function binary(op: string, a: Value, b: Value): Value {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  if (["=", "<>", "<", ">", "<=", ">="].includes(op)) return compare(op, a, b);
  const x = toNumber(a);
  if (isErr(x)) return x;
  const y = toNumber(b);
  if (isErr(y)) return y;
  let r: number;
  switch (op) {
    case "+": r = x + y; break;
    case "-": r = x - y; break;
    case "*": r = x * y; break;
    default:
      if (y === 0) return err("#DIV/0!", "divided by zero");
      r = x / y;
  }
  return Number.isFinite(r) ? r : err("#VALUE!", "the result is not a number");
}

function compare(op: string, a: Value, b: Value): Value {
  const norm = (v: Value): number | string | boolean => (v === null ? "" : (v as number | string | boolean));
  const x = norm(a);
  const y = norm(b);
  let c: number;
  if (typeof x === "number" && typeof y === "number") c = x - y;
  else if (typeof x === "string" && typeof y === "string") c = x.toLowerCase() < y.toLowerCase() ? -1 : x.toLowerCase() > y.toLowerCase() ? 1 : 0;
  else if (typeof x === "boolean" && typeof y === "boolean") c = Number(x) - Number(y);
  else {
    // A blank cell against a number counts as 0; other mixes are unequal and can't be ordered.
    if ((a === null && typeof y === "number") || (b === null && typeof x === "number")) c = toNumberOr0(x) - toNumberOr0(y);
    else if (op === "=") return false;
    else if (op === "<>") return true;
    else return err("#VALUE!", "can't order a number and text");
  }
  switch (op) {
    case "=": return c === 0;
    case "<>": return c !== 0;
    case "<": return c < 0;
    case ">": return c > 0;
    case "<=": return c <= 0;
    default: return c >= 0;
  }
}
const toNumberOr0 = (v: number | string | boolean): number => (typeof v === "number" ? v : v === "" ? 0 : Number(v));

const RANGE_FUNCTIONS = new Set(["SUM", "AVG", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTIF"]);

/** The numbers among values (text, blanks and ticks are skipped, as a spreadsheet does); an error among them is returned. */
function numbersIn(values: Value[]): number[] | DocError {
  const out: number[] = [];
  for (const v of values) {
    if (isErr(v)) return v;
    if (typeof v === "number") out.push(v);
  }
  return out;
}

function call(ctx: Ctx, fn: string, args: Node[], row: number, depth: number): Value {
  const arity = (min: number, max: number): DocError | undefined => (args.length < min || args.length > max ? err("#VALUE!", `${fn} takes ${min === max ? min : `${min} to ${max}`} argument${max === 1 ? "" : "s"}`) : undefined);
  if (RANGE_FUNCTIONS.has(fn) && fn !== "COUNTIF") {
    if (!args.length) return err("#VALUE!", `${fn} needs something to work on`);
    const all: Value[] = [];
    for (const a of args) {
      const v = evalArg(ctx, a, row, depth, true);
      if (Array.isArray(v)) all.push(...v);
      else all.push(v);
    }
    if (fn === "COUNT") return all.filter((v) => typeof v === "number").length;
    const nums = numbersIn(all);
    if (isErr(nums)) return nums;
    if (fn === "SUM") return nums.reduce((s, x) => s + x, 0);
    if (fn === "MIN") return nums.length ? Math.min(...nums) : 0;
    if (fn === "MAX") return nums.length ? Math.max(...nums) : 0;
    return nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : err("#DIV/0!", "there is nothing to average");
  }
  switch (fn) {
    case "COUNTIF": {
      const bad = arity(2, 2);
      if (bad) return bad;
      const range = evalArg(ctx, args[0]!, row, depth, true);
      const crit = evaluate(ctx, args[1]!, row, depth);
      if (isErr(crit)) return crit;
      const values = Array.isArray(range) ? range : [range];
      const test = criterion(crit);
      return values.filter((v) => !isErr(v) && test(v)).length;
    }
    case "ROUND": {
      const bad = arity(1, 2);
      if (bad) return bad;
      const x = toNumber(evaluate(ctx, args[0]!, row, depth));
      if (isErr(x)) return x;
      const d = args[1] ? toNumber(evaluate(ctx, args[1], row, depth)) : 0;
      if (isErr(d)) return d;
      const digits = Math.max(-6, Math.min(10, Math.trunc(d)));
      const f = 10 ** digits;
      return (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9)) / f;
    }
    case "IF": {
      const bad = arity(2, 3);
      if (bad) return bad;
      const c = evaluate(ctx, args[0]!, row, depth);
      if (isErr(c)) return c;
      const yes = typeof c === "boolean" ? c : typeof c === "number" ? c !== 0 : c === null ? false : undefined;
      if (yes === undefined) return err("#VALUE!", "IF needs a yes or no, or a number");
      const pick = yes ? args[1]! : args[2];
      return pick ? evaluate(ctx, pick, row, depth) : false;
    }
    default:
      return err("#NAME?", `no function called ${fn}`);
  }
}

/** What COUNTIF counts: TRUE, a number, a text, or a text with a leading test (">=30", "<>Strength"). */
function criterion(c: Value): (v: Value) => boolean {
  if (typeof c === "boolean") return (v) => v === c;
  if (typeof c === "number") return (v) => v === c;
  const text = String(c ?? "").trim();
  const m = /^(>=|<=|<>|=|>|<)\s*(.*)$/.exec(text);
  const op = m?.[1] ?? "=";
  const want = (m?.[2] ?? text).trim();
  const asNum = want !== "" && Number.isFinite(Number(want)) ? Number(want) : undefined;
  const asBool = /^true$/i.test(want) ? true : /^false$/i.test(want) ? false : undefined;
  return (v) => {
    const r = asBool !== undefined ? compare(op, v, asBool) : asNum !== undefined ? (typeof v === "number" ? compare(op, v, asNum) : false) : typeof v === "string" ? compare(op, v, want) : false;
    return r === true;
  };
}

// ---------- the document ----------

export interface Computed {
  /** One value per cell, by row then column. */
  values: Value[][];
  /** One value per column; null where the column has no footer formula. */
  footer: Array<Value | undefined>;
}

/** Every cell and footer of a document, computed. Safe on any document: errors are values. */
export function computeDoc(doc: Doc): Computed {
  const ctx: Ctx = { doc, parsed: new Map(), done: new Map(), visiting: new Set() };
  const values = doc.rows.map((_, r) => doc.columns.map((_c, c) => cellValue(ctx, r, c)));
  const footer = doc.columns.map((col): Value | undefined => {
    if (!col.footer) return undefined;
    const tree = parsed(ctx, col.footer);
    return isErr(tree) ? tree : evaluate(ctx, tree, -1, 0);
  });
  return { values, footer };
}

/** The error a formula would give when stored in this document, or undefined when it reads and runs. Used to turn bad formulas away with a reason the model can act on. */
export function formulaProblem(doc: Doc, formula: string): string | undefined {
  const ctx: Ctx = { doc, parsed: new Map(), done: new Map(), visiting: new Set() };
  const tree = parsed(ctx, formula);
  if (isErr(tree)) return `${tree.code} ${tree.why}`;
  const names = (n: Node): string[] => (n.k === "name" ? [n.v] : n.k === "neg" ? names(n.x) : n.k === "bin" ? [...names(n.a), ...names(n.b)] : n.k === "call" ? n.args.flatMap(names) : []);
  const unknown = names(tree).find((v) => columnByName(doc, v) < 0 && !CELL.test(v));
  if (unknown) return `#NAME? no column called "${unknown}" (columns: ${doc.columns.map((c) => c.name).join(", ")})`;
  const fns = (n: Node): string[] => (n.k === "call" ? [n.fn, ...n.args.flatMap(fns)] : n.k === "neg" ? fns(n.x) : n.k === "bin" ? [...fns(n.a), ...fns(n.b)] : []);
  const known = new Set([...RANGE_FUNCTIONS, "ROUND", "IF"]);
  const badFn = fns(tree).find((f) => !known.has(f));
  return badFn ? `#NAME? no function called ${badFn} (use SUM, AVG, MIN, MAX, COUNT, COUNTIF, ROUND, IF)` : undefined;
}

/** A computed value as the cell shows it. */
export function formatValue(v: Value | undefined): string {
  if (v === null || v === undefined) return "";
  if (isErr(v)) return v.code;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6)));
  return v;
}

export const errorOf = (v: Value | undefined): DocError | undefined => (isErr(v) ? v : undefined);
