import type { WikiSection } from "./types";

// Turns MediaWiki wikitext into clean plain-text sections. Only what the poe2wiki pages need:
// templates are expanded for the handful that carry text (item infobox, links, version history)
// and dropped otherwise (they are mostly Cargo queries that render tables we can't see here).

const MAX_CHUNK = 1200;
const MAX_PAGE_CHARS = 60_000;
const SKIP_SECTIONS = new Set(["references", "external links", "see also", "gallery", "navigation", "notes", "footnotes"]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-" };

// ---------- templates ----------

/** Index of the `}}` closing the `{{` at `start`, or -1. */
function matchClose(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === "{" && text[i + 1] === "{") {
      depth++;
      i++;
    } else if (text[i] === "}" && text[i + 1] === "}") {
      depth--;
      i++;
      if (depth === 0) return i - 1;
    }
  }
  return -1;
}

/** Split on `|` that is not inside {{ }} or [[ ]]. */
function splitArgs(inner: string): string[] {
  const parts: string[] = [];
  let depthT = 0;
  let depthL = 0;
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const two = inner.slice(i, i + 2);
    if (two === "{{" || two === "}}" || two === "[[" || two === "]]") {
      if (two === "{{") depthT++;
      else if (two === "}}") depthT--;
      else if (two === "[[") depthL++;
      else depthL--;
      cur += two;
      i++;
    } else if (inner[i] === "|" && depthT === 0 && depthL === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += inner[i];
    }
  }
  parts.push(cur);
  return parts;
}

interface Args {
  positional: string[];
  named: Map<string, string>;
}

function parseArgs(parts: string[]): Args {
  const positional: string[] = [];
  const named = new Map<string, string>();
  for (const part of parts) {
    const m = /^\s*([A-Za-z0-9_ .\-/]+?)\s*=([\s\S]*)$/.exec(part);
    if (m && !part.trimStart().startsWith("[[")) named.set(m[1]!.toLowerCase(), m[2]!.trim());
    else positional.push(part.trim());
  }
  return { positional, named };
}

const LINK_TEMPLATES = new Set(["il", "sl", "psl", "stl", "ql", "item link", "skill link", "passive link", "pl", "sil"]);
const YES_NO: Record<string, string> = { yes: "Yes", no: "No", "n/a": "n/a" };

function renderItemInfobox(a: Args): string {
  // The wiki hard-wraps long values; stat_text uses <br> for line breaks, which survives this.
  const get = (k: string) => a.named.get(k)?.replace(/\s*\n\s*/g, " ");
  const lines: string[] = [];
  const name = get("name");
  const cls = get("class_id");
  if (name) lines.push(`${name}${cls ? ` (${cls})` : ""}`);
  const tags = get("gem_tags");
  if (tags) lines.push(`Tags: ${tags}`);
  const desc = get("gem_description") ?? get("description");
  if (desc) lines.push(desc);
  const stats = get("stat_text");
  if (stats) lines.push(`Effects: ${stats.replace(/<br\s*\/?>/gi, "; ")}`);
  for (const key of ["implicit_stat_text", "explicit_stat_text"]) {
    const v = get(key);
    if (v) lines.push(`${key.startsWith("implicit") ? "Implicit" : "Modifiers"}: ${v.replace(/<br\s*\/?>/gi, "; ")}`);
  }
  for (const [k, v] of a.named) {
    if (/^quality_type\d+_stat_text$/.test(k) && v) lines.push(`Quality: ${v}`);
  }
  const spirit = get("static_spirit_reservation_flat");
  if (spirit) lines.push(`Spirit reservation: ${spirit}`);
  const cost = get("static_cost_multiplier");
  if (cost && cost !== "100") lines.push(`Cost multiplier: ${cost}%`);
  const lvl = get("required_level");
  if (lvl) lines.push(`Required level: ${lvl}`);
  return lines.length ? `\n\n==Summary==\n${lines.join("\n\n")}\n\n==Overview==\n` : "";
}

function renderTemplate(inner: string): string {
  const parts = splitArgs(inner);
  const name = expandTemplates(parts[0]!).trim().toLowerCase().replace(/[_\s]+/g, " ");
  const args = parseArgs(parts.slice(1).map(expandTemplates));
  if (name.startsWith("#") || name.startsWith("!")) return "";
  if (name === "item") return renderItemInfobox(args);
  if (LINK_TEMPLATES.has(name)) return args.positional[0] ?? "";
  if (name === "c") return args.positional[1] ?? args.positional[0] ?? "";
  if (name in YES_NO) return YES_NO[name]!;
  if (name === "key press") return args.positional.join("+");
  if (name === "flatlist" || name === "plainlist") return args.positional[0] ?? "";
  if (name === "math") return (args.named.get("formula") ?? args.positional[0] ?? "").replace(/\\(?:text|dfrac|color)\s*(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, " ").replace(/\s+/g, " ");
  if (name === "main") return args.positional.length ? `Main article: ${args.positional.join(", ")}.` : "";
  if (name === "version history table row") {
    const [version, ...rest] = args.positional;
    const body = rest.join("|") + [...args.named.values()].join("");
    return `\n${body
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => `* (${version}) ${l.replace(/^[*#:]+\s*/, "")}`)
      .join("\n")}\n`;
  }
  if (name.startsWith("recommended support gems")) {
    const gems = [...args.named.entries()].filter(([k]) => /^t\d+_\d+$/.test(k)).map(([, v]) => v).filter(Boolean);
    return gems.length ? `\nRecommended support gems: ${gems.join(", ")}.\n` : "";
  }
  return "";
}

function expandTemplates(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "{" && text[i + 1] === "{" && text[i + 2] !== "{") {
      const end = matchClose(text, i);
      if (end < 0) {
        out += text.slice(i);
        break;
      }
      out += renderTemplate(text.slice(i + 2, end));
      i = end + 2;
    } else {
      out += text[i++];
    }
  }
  return out;
}

// ---------- links, formatting, tables ----------

function stripLinks(text: string): string {
  let t = text;
  // [[File:..]], [[Category:..]] and friends vanish; a File can contain nested links in its caption.
  for (let n = 0; n < 3; n++) t = t.replace(/\[\[(?:File|Image|Category|Media):[^[\]]*(?:\[\[[^\]]*\]\][^[\]]*)*\]\]/gi, "");
  t = t.replace(/\[\[:?([^\]|#]*)(?:#[^\]|]*)?\|([^\]]*)\]\]/g, (_m, target: string, label: string) => label || target);
  t = t.replace(/\[\[:?([^\]|]*?)(?:#[^\]|]*)?\]\]/g, "$1");
  t = t.replace(/\[(?:https?:)?\/\/\S+\s+([^\]]+)\]/g, "$1").replace(/\[(?:https?:)?\/\/\S+\]/g, "");
  return t;
}

function stripCellAttrs(cell: string): string {
  const m = /^\s*(?:[a-z-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s|]+)\s*)+\|(?!\|)([\s\S]*)$/i.exec(cell);
  return (m ? m[1]! : cell).trim();
}

function convertTables(text: string): string {
  const out: string[] = [];
  let depth = 0;
  let row: string[] = [];
  const flush = () => {
    const cells = row.map((c) => c.replace(/\s+/g, " ").trim()).filter((c, i, all) => c || all.length > 1);
    if (cells.length) out.push(cells.join(" | "));
    row = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/<br\s*\/?>/gi, " ");
    const t = line.trimStart();
    if (t.startsWith("{|")) {
      depth++;
      row = [];
    } else if (depth > 0 && t.startsWith("|}")) {
      flush();
      depth--;
      out.push("");
    } else if (depth > 0 && t.startsWith("|+")) {
      out.push(stripCellAttrs(t.slice(2)) + ":");
    } else if (depth > 0 && t.startsWith("|-")) {
      flush();
    } else if (depth > 0 && (t.startsWith("!") || t.startsWith("|"))) {
      const sep = t.startsWith("!") ? /!!|\|\|/ : /\|\|/;
      for (const cell of t.slice(1).split(sep)) row.push(stripCellAttrs(cell));
    } else if (depth > 0) {
      if (row.length && t) row[row.length - 1] += ` ${t}`;
    } else {
      out.push(raw);
    }
  }
  return out.join("\n");
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

/** Wikitext to plain text, headings kept as `== Heading ==` lines for the sectioner. */
export function cleanWikitext(raw: string): string {
  let t = raw.replace(/\r\n?/g, "\n");
  t = t.replace(/<!--[\s\S]*?-->/g, "");
  t = t.replace(/<ref\b[^>/]*\/>/gi, "").replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, "");
  t = t.replace(/<(gallery|math|syntaxhighlight|source|pre|noinclude|nowiki)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  t = t.replace(/<\/?(includeonly|onlyinclude)>/gi, "");
  t = expandTemplates(t);
  t = stripLinks(t);
  t = t.replace(/'{2,5}/g, "");
  t = convertTables(t);
  t = t.replace(/<br\s*\/?>/gi, "\n").replace(/<\/?(?:p|li|ul|ol|dl|dt|dd|tr|td|th|table)\b[^>]*>/gi, "\n");
  t = t.replace(/<[^>]+>/g, "");
  t = decodeEntities(t);
  t = t.replace(/__[A-Z]+__/g, "");
  const lines = t.split("\n").map((l) => {
    const heading = /^(={2,6})\s*(.*?)\s*\1\s*$/.exec(l.trim());
    if (heading) return `${heading[1]} ${heading[2]!.trim()} ${heading[1]}`;
    return l
      .replace(/^[*#]+\s*/, "- ")
      .replace(/^[:;]+\s*/, "")
      .replace(/[ \t]+/g, " ")
      .trim();
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- sections ----------

function splitSentences(text: string): string[] {
  return text.match(/[^.!?\n]+(?:[.!?]+(?=\s|$)|$)\s*/g) ?? [text];
}

/** Pack paragraphs into chunks of at most MAX_CHUNK characters. */
function chunk(text: string): string[] {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let cur = "";
  const push = (piece: string) => {
    if (cur && cur.length + piece.length + 2 > MAX_CHUNK) {
      chunks.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${piece}` : piece;
  };
  for (const p of paragraphs) {
    if (p.length <= MAX_CHUNK) {
      push(p);
      continue;
    }
    // A long paragraph or list: split by line, then by sentence.
    for (const line of p.split("\n")) {
      if (line.length <= MAX_CHUNK) push(line);
      else for (const s of splitSentences(line)) push(s.trim());
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** Clean wikitext and split into heading-labelled chunks. Returns [] for redirects and empty pages. */
export function wikitextToSections(wikitext: string): WikiSection[] {
  if (/^\s*#redirect/i.test(wikitext)) return [];
  const clean = cleanWikitext(wikitext);
  const sections: WikiSection[] = [];
  const stack: { level: number; name: string }[] = [];
  let heading = "";
  let buf: string[] = [];
  let skip = false;
  let total = 0;

  const flush = () => {
    const body = buf.join("\n").trim();
    buf = [];
    if (!body || skip || total > MAX_PAGE_CHARS) return;
    for (const c of chunk(body)) {
      total += c.length;
      if (total > MAX_PAGE_CHARS) break;
      sections.push({ heading, text: c });
    }
  };

  for (const line of clean.split("\n")) {
    const m = /^(={2,6}) (.*) \1$/.exec(line);
    if (!m) {
      buf.push(line);
      continue;
    }
    flush();
    const level = m[1]!.length;
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    stack.push({ level, name: m[2]! });
    heading = stack.map((s) => s.name).join(" > ");
    skip = SKIP_SECTIONS.has(stack[0]!.name.toLowerCase());
  }
  flush();
  return sections;
}
