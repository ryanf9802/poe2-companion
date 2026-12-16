import { cleanWikitext } from "../wiki/clean";
import { pageUrl } from "../wiki/types";
import { versionOfTitle, type PatchNoteSection, type PatchNotesVersion } from "./types";

// Splits a "Version X.Y.Z" wiki page into small entries that keep their section. These pages are mostly lists of
// single changes, so the unit is one bullet with its sub-bullets, not a block of text (decision 0024).

/** A bullet group longer than this is split at its sub-bullets. */
const MAX_ENTRY = 1000;
const MIN_ENTRY = 12;

/** Private markers: they survive the wiki cleaner, which would otherwise flatten bullet depth. */
const BULLET = "";
const BULLET_END = "";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "December 11, 2026" to "2026-12-11". */
export function isoDate(text: string | undefined): string | undefined {
  const m = /([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(text ?? "");
  const month = m ? MONTHS.findIndex((name) => name.startsWith(m[1]!.toLowerCase().slice(0, 3)) && m[1]!.length >= 3) : -1;
  if (!m || month < 0) return undefined;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
}

/** Notices every version page repeats. They say nothing about the game. */
const BOILERPLATE = [
  /^These are the (official )?patch notes for\b/i,
  /^The following hotfixes were deployed\b/i,
  /^This patch has been deployed without restarting\b/i,
  /^You will need to restart your client\b/i,
  /^Console players should have an update\b/i,
  /^\(?Updated patch notes\)?:?$/i,
];

function versionBox(wikitext: string): Record<string, string> {
  const box = /\{\{\s*version\b([\s\S]*?)\n\}\}/i.exec(wikitext)?.[1] ?? "";
  const out: Record<string, string> = {};
  for (const m of box.matchAll(/^\s*\|\s*(\w+)\s*=\s*(.*)$/gm)) out[m[1]!.toLowerCase()] = m[2]!.trim();
  return out;
}

/** Hotfix dates: each hotfix section points at a named reference whose citation carries the date. */
function hotfixDates(wikitext: string): { bySection: Map<string, string>; published?: string } {
  const refDates = new Map<string, string>();
  for (const m of wikitext.matchAll(/<ref\s+name="([^"]+)"\s*>\s*\{\{cite web([\s\S]*?)\}\}\s*<\/ref>/gi)) {
    const date = isoDate(/\|\s*date\s*=\s*([^\n|]+)/i.exec(m[2]!)?.[1]);
    if (date) refDates.set(m[1]!, date);
  }
  const bySection = new Map<string, string>();
  let heading = "";
  for (const line of wikitext.split("\n")) {
    const h = /^={2,6}\s*(.*?)\s*={2,6}\s*$/.exec(line.trim());
    if (h) {
      heading = h[1]!.replace(/'+/g, "");
      continue;
    }
    const ref = /<ref\s+name="([^"]+)"\s*\/>/i.exec(line);
    const date = ref && refDates.get(ref[1]!);
    if (date && heading && !bySection.has(heading)) bySection.set(heading, date);
  }
  return { bySection, published: refDates.get("Patch Notes") };
}

/** Bullets keep their depth, a line that is only bold becomes a deepest-level heading ("'''Unique Items'''" in update lists). */
function markBullets(wikitext: string): string {
  return wikitext
    .split("\n")
    .map((line) => {
      const bold = /^'''([^'][^\n]*?)'''\s*:?\s*$/.exec(line);
      if (bold && !/^\s*\*/.test(line)) return `====== ${bold[1]} ======`;
      const b = /^([*#]+)\s*(.*)$/.exec(line);
      return b ? `${BULLET}${b[1]!.length}${BULLET_END}${b[2]}` : line;
    })
    .join("\n");
}

interface Group {
  lead: string;
  /** Sub-bullets, indented by depth. */
  children: { depth: number; text: string }[];
}

const render = (g: Group): string => [g.lead, ...g.children.map((c) => `${"  ".repeat(c.depth - 2)}- ${c.text}`)].join("\n");

/** Split a group that is too long at its sub-bullets, repeating the lead (cut short) in front of each. */
function splitGroup(g: Group): string[] {
  const whole = render(g);
  if (whole.length <= MAX_ENTRY || !g.children.length) return [whole.length > MAX_ENTRY * 2 ? `${whole.slice(0, MAX_ENTRY * 2).replace(/\s+\S*$/, "")}…` : whole];
  const lead = g.lead.length > 90 ? `${g.lead.slice(0, 90).replace(/\s+\S*$/, "")}…` : g.lead;
  const parts: Group[] = [];
  for (const child of g.children) {
    if (child.depth === 2 || !parts.length) parts.push({ lead: `${lead}: ${child.text}`, children: [] });
    else parts[parts.length - 1]!.children.push({ depth: child.depth - 1, text: child.text });
  }
  return parts.map((p) => render(p));
}

/** The entries of one section: bullets with their sub-bullets, and plain paragraphs. */
function entriesOf(lines: string[]): string[] {
  const out: string[] = [];
  let group: Group | undefined;
  let para: string[] = [];
  const flushGroup = () => {
    if (group) out.push(...splitGroup(group));
    group = undefined;
  };
  const flushPara = () => {
    if (para.length) out.push(para.join(" "));
    para = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const b = new RegExp(`^${BULLET}(\\d+)${BULLET_END}\\s*(.*)$`).exec(line);
    if (b) {
      flushPara();
      const depth = Number(b[1]);
      const text = b[2]!.trim();
      if (!text) continue;
      if (depth <= 1 || !group) {
        flushGroup();
        group = { lead: text, children: [] };
      } else group.children.push({ depth: Math.min(depth, 4), text });
    } else if (!line) {
      flushPara();
    } else {
      flushGroup();
      para.push(line);
    }
  }
  flushGroup();
  flushPara();
  return out.map((e) => e.replace(/:{2,}/g, ":").trim()).filter((e) => e.length >= MIN_ENTRY && !BOILERPLATE.some((re) => re.test(e)));
}

/** One version page to its entries, or undefined when it isn't a version page or has no notes. */
export function parsePatchNotesPage(title: string, revisionTimestamp: string, wikitext: string): PatchNotesVersion | undefined {
  const version = versionOfTitle(title);
  if (!version || /^\s*#redirect/i.test(wikitext)) return undefined;
  const box = versionBox(wikitext);
  const { bySection: dates, published } = hotfixDates(wikitext);
  const clean = cleanWikitext(markBullets(wikitext));

  const sections: PatchNoteSection[] = [];
  const stack: { level: number; name: string }[] = [];
  let buf: string[] = [];
  let inRefs = false;
  const flush = () => {
    const entries = entriesOf(buf);
    buf = [];
    if (!entries.length || inRefs) return;
    const names = stack.map((s) => s.name);
    if (names[0]?.toLowerCase() === "patch notes") names.shift();
    const date = dates.get(names.at(-1) ?? "");
    sections.push({ path: names.join(" > "), ...(date ? { date } : {}), entries });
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
    stack.push({ level, name: m[2]!.trim() });
    inRefs = /^(references|external links|see also|navigation)$/i.test(stack[0]!.name);
  }
  flush();
  if (!sections.length) return undefined;
  const date = isoDate(box.patchdate);
  return {
    version,
    title,
    url: pageUrl(title),
    ...(date ? { date } : {}),
    ...(published && published !== date ? { published } : {}),
    ...(box.before ? { before: box.before.replace(/^Version\s+/i, "") } : {}),
    ...(box.after ? { after: box.after.replace(/^Version\s+/i, "") } : {}),
    revisionTimestamp,
    sections,
  };
}
