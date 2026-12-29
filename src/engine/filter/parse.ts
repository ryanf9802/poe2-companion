import type { Block, BlockKind, Condition, Operator, ParsedFilter } from "./types";

// GGG's item filter syntax (https://www.pathofexile.com/item-filter/about): blocks that start with Show, Hide or Minimal, conditions that
// must all hold, actions, and Continue. Read only; nothing here writes a filter.

const OP = /^(==|!=|<=|>=|=|!|<|>)/;
const KINDS: Record<string, BlockKind> = { show: "Show", hide: "Hide", minimal: "Minimal" };

/** Words that start an action line. Everything else inside a block is a condition. */
const ACTION = /^(Set[A-Za-z]*|Play[A-Za-z]*|MinimapIcon|CustomAlertSound[A-Za-z]*|DisableDropSound|EnableDropSound|AlwaysShow|AlwaysHide|Disable[A-Za-z]*|Enable[A-Za-z]*)$/i;

interface Tokens {
  tokens: string[];
  comment?: string;
}

/** Words and "quoted values", up to a # outside quotes. */
export function tokenize(line: string): Tokens {
  const tokens: string[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "#") {
      return { tokens, comment: line.slice(i + 1).trim() };
    } else if (ch === '"') {
      const end = line.indexOf('"', i + 1);
      const stop = end < 0 ? line.length : end;
      tokens.push(line.slice(i + 1, stop));
      i = stop + 1;
    } else {
      let j = i;
      while (j < line.length && !/\s/.test(line[j]!) && line[j] !== "#" && line[j] !== '"') j++;
      tokens.push(line.slice(i, j));
      i = j;
    }
  }
  return { tokens };
}

/** Tokens that were quoted can't be operators: tokenize drops the quotes, so a quoted "<" is told apart by looking at the line. */
function parseCondition(name: string, rest: string, line: number, raw: string): Condition {
  let op: Operator = "=";
  let text = rest.trimStart();
  const m = OP.exec(text);
  if (m) {
    op = (m[1] === "!" ? "!=" : m[1]) as Operator;
    text = text.slice(m[1]!.length);
  }
  return { name, op, values: tokenize(text).tokens, line, raw };
}

const SEPARATOR = /^[#=\-_*~\s]+$/;
const SECTION = /^#\s*\[\[(\w+)\]\]\s*(.*?)\s*$/;
const SUB = /^#\s*\[(\w+)\]\s*(.*?)\s*$/;

/** The imported file's name from `Import "name" [Optional]`. */
export function importsIn(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Import\s+"([^"]+)"/i.exec(line);
    if (m) out.push(m[1]!);
  }
  return out;
}

export interface ParseOptions {
  /** The text of imported files by the name written in the filter. A name missing here is unreadable. */
  imports?: ReadonlyMap<string, string>;
  /** Imports are followed this deep. */
  depth?: number;
}

export function parseFilter(text: string, opts: ParseOptions = {}): ParsedFilter {
  const out: ParsedFilter = { blocks: [], imports: [] };
  collect(text, opts, out, opts.depth ?? 3);
  return out;
}

function collect(text: string, opts: ParseOptions, out: ParsedFilter, depth: number): void {
  let current: Block | undefined;
  let section: string | undefined;
  let sectionId: string | undefined;
  let sub: string | undefined;
  /** The last plain comment line, for files with no numbered section headers. */
  let plain: { text: string; line: number } | undefined;
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const lineNo = n + 1;
    const trimmed = lines[n]!.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("#")) {
      const sec = SECTION.exec(trimmed);
      const subm = !sec && SUB.exec(trimmed);
      if (sec && sec[2]) {
        section = sec[2];
        sectionId = sec[1];
        sub = undefined;
      } else if (subm && subm[2] && sectionId) sub = subm[2];
      else if (!SEPARATOR.test(trimmed) && !/^#\s*(!!|\$|%)/.test(trimmed)) plain = { text: trimmed.replace(/^#+\s*/, ""), line: lineNo };
      continue;
    }
    const { tokens, comment } = tokenize(trimmed);
    const word = tokens[0];
    if (!word) continue;
    const kind = KINDS[word.toLowerCase()];
    if (kind) {
      const title = section ? (sub ? `${section} > ${sub}` : section) : plain && lineNo - plain.line <= 2 ? plain.text : undefined;
      current = { kind, line: lineNo, ...(title ? { section: title } : {}), ...(comment ? { tag: comment } : {}), conditions: [], actions: [], continues: false };
      out.blocks.push(current);
      continue;
    }
    if (/^import$/i.test(word)) {
      const name = tokens[1] ?? "";
      const optional = tokens.slice(2).some((t) => /^optional$/i.test(t));
      const body = opts.imports?.get(name);
      out.imports.push({ name, line: lineNo, optional, read: body !== undefined });
      current = undefined;
      if (body !== undefined && depth > 0) collect(body, opts, out, depth - 1);
      else if (!optional) out.blocks.push({ kind: "Show", line: lineNo, tag: `Import "${name}"`, conditions: [], actions: [], continues: false, unreadable: `the filter imports "${name}", which the app couldn't read` });
      continue;
    }
    if (!current) continue;
    const raw = trimmed.replace(/\s*#[^"]*$/, "").trim();
    if (/^continue$/i.test(word)) {
      current.continues = true;
    } else if (ACTION.test(word)) {
      current.actions.push(raw);
    } else {
      const rest = raw.slice(raw.indexOf(word) + word.length);
      current.conditions.push(parseCondition(word, rest, lineNo, raw));
    }
  }
}
