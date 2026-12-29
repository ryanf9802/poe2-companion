import { readFile } from "node:fs/promises";
import path from "node:path";
import { PATCH_NOTES_FILE, type PatchNotesFile } from "../engine/patchnotes/types";
import { patchOf } from "./patch";
import { PatchNotes, phraseTokens, type NoteEntry, type NoteFilter } from "../engine/patchnotes/notes";
import type { ToolDef } from "./types";

// Decision 0024: the official patch notes as a tool, as a first search for questions about changes, and as corrections
// next to wiki excerpts that predate the current major patch.

const str = (description: string) => ({ type: "string" as const, description });

export const PATCH_NOTES_TOOL: ToolDef = {
  name: "search_patch_notes",
  description:
    "The official patch notes, version 0.1.0 onwards, one entry per change, each with its version, date and section. They are the authority on WHAT CHANGED AND WHEN. Use for nerfs, buffs, reworks, removals, new content, \"does X still work\", and to correct a wiki page that may predate the change. Modes: " +
    "(1) `query` with keywords; (2) `name` for the full history of one skill, gem, item, mod or mechanic, oldest to newest, matched as an exact name (tiers, apostrophes and plurals handled; \"Efficiency II\" is not \"Efficiency I\"); " +
    "(3) `version` alone for a summary of that patch by section with counts (\"0.5\" is every 0.5.x), then `version` with `section` to read one section. `from` and `to` limit by version. " +
    "No entry for something does not mean it was unchanged: the notes may word it differently, and the newest hotfixes may not be written up yet.",
  parameters: {
    type: "object",
    properties: {
      query: str("Keywords, e.g. \"gas arrow poison\""),
      name: str("One exact name for its full history, e.g. \"Cyclone\" or \"Efficiency II\""),
      version: str("One version (\"1.0.0\", \"0.5.5h\") or a series (\"0.5\")"),
      section: str("Part of a section heading, with `version`, e.g. \"Bow Skill\" or \"Ascendancy\""),
      from: str("Oldest version to include"),
      to: str("Newest version to include"),
      limit: { type: "integer", description: "Entries to return, default 10, at most 25" },
    },
  },
};

/** Read data/patch-notes.json (built by `npm run wiki`). Undefined when it's missing or the wrong version. */
export async function loadPatchNotes(dataDir: string): Promise<PatchNotes | undefined> {
  try {
    const file = JSON.parse(await readFile(path.join(dataDir, PATCH_NOTES_FILE), "utf8")) as PatchNotesFile;
    if (file.schema !== 1 || !file.versions.length) return undefined;
    return new PatchNotes(file);
  } catch {
    return undefined;
  }
}

export const NOTES_TOOL_LABEL = "Searching the patch notes";

const OUTPUT_BUDGET = 6500;
const ENTRY_CLIP = 700;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}…` : text);

/** One entry, labelled with the page it comes from, so the sources line can name it ("Patch notes 1.0.0"). */
export function formatEntry(e: NoteEntry, max = ENTRY_CLIP): string {
  const where = [e.date, e.section].filter(Boolean).join(" > ");
  return `[Patch notes ${e.version}${where ? `, ${where}` : ""}]\n${clip(e.text, max)}`;
}

function coverage(notes: PatchNotes): string {
  const first = notes.versions[0];
  const last = notes.latest;
  if (!first || !last) return "The patch notes are empty.";
  const hotfix = notes.versions.at(-1)?.sections.flatMap((s) => (s.date ? [s.date] : [])).sort().at(-1);
  return `Patch notes cover ${first.version} to ${last.version} (${notes.versions.length} pages; newest ${last.version}${last.date ? `, ${last.date}` : ""}${hotfix ? `, hotfix notes to ${hotfix}` : ""}).`;
}

/** Entries as text up to a budget, saying how many were left out. */
function listing(entries: NoteEntry[], budget = OUTPUT_BUDGET, max = entries.length): string {
  const parts: string[] = [];
  let used = 0;
  for (const e of entries.slice(0, max)) {
    const text = formatEntry(e);
    if (used + text.length > budget && parts.length) break;
    parts.push(text);
    used += text.length + 2;
  }
  const left = entries.length - parts.length;
  return `${parts.join("\n\n")}${left ? `\n\n[${left} more not shown: narrow with version, section, from or to]` : ""}`;
}

/** The line before search results: whether any entry holds the query as a whole name. */
function nearest(query: string, hits: { phrase: boolean }[]): string {
  const exact = phraseTokens(query).length >= 2 && !hits.some((h) => h.phrase);
  return exact ? `No entry contains "${query}" as a phrase; these are the nearest by words, newest first:\n\n` : "Newest first:\n\n";
}

/** A patch this small is given whole: a summary would only cost another lookup. */
const SMALL_PATCH = 15;

/** Summary of one version (or series) by section, with counts. A small patch on its own comes with all its entries. */
export function summaryText(notes: PatchNotes, version: string): string {
  const pages = notes.summary(version);
  if (!pages.length) return `There are no patch notes for "${version}". ${coverage(notes)}`;
  return pages
    .map(({ version: v, groups }) => {
      const total = groups.reduce((n, g) => n + g.count, 0);
      const whole = pages.length === 1 && total <= SMALL_PATCH;
      const head = `Patch notes ${v.version}${v.date ? `, released ${v.date}` : ""}${v.before ? `, after ${v.before}` : ""}${v.after ? `, before ${v.after}` : ""}: ${total} entries.`;
      if (whole) return `${head} All of them:\n\n${listing(notes.section(v.version, ""), OUTPUT_BUDGET, SMALL_PATCH)}`;
      const lines = groups.slice(0, 40).map((g) => `- ${g.section}: ${g.count}${g.sub.length ? ` (${g.sub.slice(0, 8).map((s) => `${s.section} ${s.count}`).join(", ")}${g.sub.length > 8 ? ", ..." : ""})` : ""}`);
      return `${head}\n${lines.join("\n")}`;
    })
    .join("\n\n")
    .concat(pages.length === 1 && pages[0]!.groups.reduce((n, g) => n + g.count, 0) <= SMALL_PATCH ? "" : "\n\nRead one section with version and section (part of the heading).");
}

const need = (input: Record<string, unknown>, key: string): string | undefined => {
  const v = input[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
};

/** Run the tool. Reads only the local notes: nothing leaves the PC. */
export function runPatchNotesTool(notes: PatchNotes | undefined, input: Record<string, unknown>): string {
  if (!notes) return "The patch notes aren't available on this PC. Use search_wiki and read the wiki's \"Version\" pages instead.";
  const filter: NoteFilter = { from: need(input, "from"), to: need(input, "to"), version: need(input, "version") };
  const limit = Math.min(Math.max(1, Math.round(typeof input.limit === "number" ? input.limit : 10)), 25);
  const name = need(input, "name");
  const query = need(input, "query");
  const section = need(input, "section");
  const head = coverage(notes);

  if (name) {
    const all = notes.history(name, filter);
    if (!all.length) {
      return `${head}\nNo entry contains "${name}" as a name. That doesn't show it was unchanged: the notes may call it something else (try query), and the newest hotfixes may not be written up.`;
    }
    // Bug fixes last to go when there are too many; the oldest entries (where it appeared) stay.
    let shown = all;
    if (shown.length > 30) shown = shown.filter((e) => !e.fix);
    if (shown.length > 30) shown = [...shown.slice(0, 8), ...shown.slice(-22)];
    return `${head}\n${all.length} entries name "${name}", oldest first${shown.length < all.length ? ` (${all.length - shown.length} left out)` : ""}:\n\n${listing(shown)}`;
  }
  if (filter.version && !query && !section) return `${head}\n${summaryText(notes, filter.version)}`;
  if (filter.version && section && !query) {
    const entries = notes.section(filter.version, section);
    if (!entries.length) return `${head}\nNo section of ${filter.version} matches "${section}". ${summaryText(notes, filter.version)}`;
    return `${head}\n${entries.length} entries in ${filter.version} under "${section}":\n\n${listing(entries, OUTPUT_BUDGET, typeof input.limit === "number" ? limit : 20)}`;
  }
  if (query && !filter.version && !filter.from && !filter.to) {
    const latest = latestNotesText(notes, query);
    if (latest) return `${head}\n${latest}`;
  }
  if (query || section) {
    const hits = notes.search(query ?? section!, filter, limit);
    if (!hits.length) return `${head}\nNothing in the notes matches "${query ?? section}". That doesn't show nothing changed: try other words or the name alone.`;
    return `${head}\n${nearest(query ?? section!, hits)}${listing(hits)}`;
  }
  throw new Error('Give "query", "name" or "version".');
}

/** What to say about a question's wording: is it about something that changed? */
const CHANGE_RE =
  /\b(nerf(?:s|ed|ing)?|buff(?:s|ed|ing)?|chang(?:e|es|ed|ing)|new in|remov(?:e|ed|es|al)|delet(?:e|ed)|patch(?:es|ed)?|hotfix(?:es)?|update[ds]?|rework(?:s|ed)?|any ?more|no longer|used to|since|still (?:work|works|worth|good|viable|valid|a thing|exist|exists|in the game|there)|added|introduced|replaced|renamed|what'?s new)\b/i;

export const isChangeQuestion = (question: string): boolean => CHANGE_RE.test(question);

const FIRST_BUDGET = 2400;

const RECENT = "(?:latest|newest|most recent|last|recent|current)";
const LATEST_HOTFIX_RE = new RegExp(`\\b${RECENT}\\s+(?:\\w+\\s+){0,2}hotfix(?:es)?\\b`, "i");
const LATEST_PATCH_RE = new RegExp(`\\b${RECENT}\\s+(?:\\w+\\s+){0,2}(?:patch(?:es)?|updates?|patch notes)\\b`, "i");
/** Words that only frame a "what's in the latest ..." question; whatever is left names a topic and wants a keyword search instead. */
const FRAMING = /\b(?:latest|newest|most|recent|last|current|hotfix(?:es)?|patch(?:es)?|updates?|notes?|did|do|does|changed?|changes|changing|new|in|of|add(?:ed)?|fix(?:ed|es)?|include[ds]?|contain(?:ed|s)?|bring|brought|release[ds]?|the|a|what|whats|what's|is|was|were|tell|me|about|show|say|says)\b/gi;

/** "latest hotfix" / "latest patch" with no version and no topic: the question is about recency, which keywords can't answer. */
export function latestKind(question: string): "hotfix" | "patch" | undefined {
  if (/\b\d+\.\d+\.\d+[a-z]?\b/.test(question)) return undefined;
  const kind = LATEST_HOTFIX_RE.test(question) ? "hotfix" : LATEST_PATCH_RE.test(question) ? "patch" : undefined;
  if (!kind) return undefined;
  return phraseTokens(question.replace(/['’]s\b/g, "").replace(FRAMING, " ")).length ? undefined : kind;
}

const HOTFIX_SECTION = /^Hotfixes > Hotfix \d+$/;

/** The newest patch's summary, or the newest dated hotfix notes, picked by recency, labelled with version and date. */
export function latestNotesText(notes: PatchNotes, question: string): string | undefined {
  const kind = latestKind(question);
  const newest = notes.latest;
  if (!kind || !newest) return undefined;
  const stamp = (v: { date?: string }) => (v.date ? `, ${v.date}` : "");
  const dated = (v: (typeof notes.versions)[number]) => v.sections.filter((s) => s.date && HOTFIX_SECTION.test(s.path));
  if (kind === "patch") return `Newest patch notes page: ${newest.version}${stamp(newest)}.\n\n${summaryText(notes, newest.version)}`;
  let best: { version: string; date: string } | undefined;
  for (const v of notes.versions) for (const s of dated(v)) if (!best || s.date! >= best.date) best = { version: v.version, date: s.date! };
  const own = dated(newest).length;
  const head = `Newest patch notes page: ${newest.version}${stamp(newest)}, ${own ? `${own} hotfix section${own === 1 ? "" : "s"}` : "no hotfixes written up yet"}.`;
  if (!best) return `${head} No hotfix notes are available.`;
  const entries = notes.section(best.version, "Hotfixes").filter((e) => e.date === best!.date);
  return `${head} The newest hotfix notes are those of ${best.version}, ${best.date}:\n\n${listing(entries, FIRST_BUDGET + 1000)}`;
}

/**
 * The first search for a question about changes (decision 0024), so a simple one needs no extra step: a summary when it names
 * a version, else the best entries. Undefined for other questions, or when there are no notes.
 */
export function patchNotesContext(notes: PatchNotes | undefined, question: string): string | undefined {
  if (!notes || !isChangeQuestion(question)) return undefined;
  const latest = latestNotesText(notes, question);
  if (latest) return latest;
  const named = [...question.matchAll(/\b(\d+\.\d+\.\d+[a-z]?)\b/g)].map((m) => m[1]!).filter((v) => notes.version(v));
  // "What changed in 1.0.0" has nothing else to look for: summarise the patch.
  if (named.length === 1 && !phraseTokens(question).length) return summaryText(notes, named[0]!);
  const hits = notes.search(question, {}, 6);
  if (!hits.length) return `Searched the patch notes (${notes.versions[0]?.version} to ${notes.latest?.version}) with this question's words: no entry matched.`;
  return listing(hits, FIRST_BUDGET);
}

/** When the current major patch's notes were published: the player's patch, else the newest x.y.0 we hold. */
export function majorPatchDate(notes: PatchNotes, gameVersion: string | undefined): string | undefined {
  const own = patchOf(gameVersion);
  const date = own ? notes.publishedOf(own) : undefined;
  if (date) return date;
  const newest = [...notes.versions].reverse().find((v) => /^\d+\.\d+\.0$/.test(v.version) && v.date);
  return newest && (newest.published ?? newest.date);
}

/** One wiki excerpt's page, as the search reports it. */
export interface PageRef {
  title: string;
  /** ISO timestamp of the page's last edit. */
  revisionTimestamp: string;
}

/**
 * For a wiki page last edited before the current major patch: the patch-note entries about that same thing, dated after the edit,
 * to print next to the excerpt. Undefined when there are none. Returns a function so each page is annotated once per question.
 */
export function patchCorrections(notes: PatchNotes | undefined, gameVersion: string | undefined): ((page: PageRef) => string | undefined) | undefined {
  const major = notes && majorPatchDate(notes, gameVersion);
  if (!notes || !major) return undefined;
  const done = new Set<string>();
  return (page) => {
    const edited = page.revisionTimestamp.slice(0, 10);
    if (edited >= major || done.has(page.title)) return undefined;
    done.add(page.title);
    const entries = notes.about(page.title, { since: edited, limit: 3 });
    if (!entries.length) return undefined;
    return `Patch notes about "${page.title}" since this page was last edited (${edited}). They are newer than the page, so where they differ they win:\n${entries.map((e) => `- Patch notes ${e.version}${e.date ? ` (${e.date})` : ""}: ${clip(e.text.replace(/\n/g, " "), 260)}`).join("\n")}`;
  };
}
