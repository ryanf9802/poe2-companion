import type { PatchNotesFile } from "../patchnotes/types";
import type { WikiIndexFile, WikiPage } from "../wiki/types";
import type { GameTablesFile, Row, TableName } from "./tables";
import { nameKey } from "./tablesQuery";

// Gems, uniques and runes that the game's files still hold but the player can no longer get (#removed-gems). The export has no flag for it
// (checked: skill_gems.json and base_items.json say "released" for all of them), so it is derived from the official patch notes, with each
// page's own Version history on the wiki as a second source. The LATEST event wins: removed and later re-enabled stays live. Where the sources
// leave a doubt, the row is not flagged and is listed in the report instead (a wrong flag on a live gem is as bad as the bug it fixes).

export interface Removal {
  version: string;
  /** The line it was derived from, with where it came from. */
  note: string;
}

export interface RemovalReport {
  /** Rows flagged, by table. */
  flagged: Partial<Record<TableName, Array<{ name: string; version: string; note: string }>>>;
  /** Rows the sources leave in doubt: not flagged. */
  ambiguous: Array<{ table: TableName; name: string; why: string }>;
  /** "A has been renamed to B" lines: whether the tables hold the old name, the new one, or both. */
  renames: Array<{ from: string; to: string; version: string; fromInTables: boolean; toInTables: boolean }>;
}

/**
 * Whether a wiki page is the page of a gem (its infobox opens "Name (Support Skill Gem)"). Some gems share a title with a live mechanic
 * ("Incision", "Armour Break", "Volatility" are debuffs and status effects too): that page is about the mechanic and stays visible.
 */
export function isGemPage(page: WikiPage): boolean {
  return /\((?:Support |Spirit )?Skill Gem\)/i.test(page.sections.slice(0, 2).map((s) => s.text.slice(0, 200)).join(" "));
}

// ---------------------------------------------------------------- versions

/** "0.5.5h" -> [0, 5, 5, "h"]; undefined for anything else. */
function parts(v: string): [number, number, number, string] | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)([a-z]*)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4]!] : undefined;
}

export function compareVersions(a: string, b: string): number {
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
  return x[3].localeCompare(y[3]);
}

// ---------------------------------------------------------------- what a line says

const REMOVED = /^(?:can|will) no longer be (?:obtained|engraved|acquired)|^(?:is|are) no longer obtainable|^has been removed from the game|^removed from the game/i;
const RESTORED = /re-?enabled|once again be obtained|can be obtained again|re-?added|re-?introduced|has returned|brought back|^introduced to the game|^(?:is|are) available again/i;
/** A line or an Overview that says the thing can still be had some other way: such a row is not flagged, it is listed as unclear. */
const STILL_OBTAINABLE = /\b(?:granted|provided|given|dropped|sold|awarded|obtained|acquired|bought|purchased) (?:by|from|through)\b|\bdrops? from\b|\bsold by\b|\bvendors?\b/i;
const TIER = /^(?:[IVX]{1,4}|\d)$/;

interface Event {
  type: "removed" | "restored";
  version: string;
  note: string;
  /** From a name without a tier that may stand for several rows: only counts for a row its own wiki page confirms. */
  family?: boolean;
  /** "Can no longer drop, will be reintroduced later": gone for now, but the notes themselves call it temporary. */
  temporary?: boolean;
  /** "Can no longer be engraved": it left the gemcutting menu, which for an active skill doesn't mean it is gone (sceptres and items still grant it). */
  menuOnly?: boolean;
  /** The whole line the event came from, to read what else it says. */
  full?: string;
}

/** "Bleed I, II, III, and IV" -> Bleed I, Bleed II, Bleed III, Bleed IV. A list of whole names ("Admixture, Barbs III") stays as it is. */
export function namesIn(left: string): string[] {
  const tokens = left
    .replace(/\bSupport(?: Gems?)?\b/gi, " ")
    .replace(/^(?:the following[^:]*:)/i, "")
    .split(/,\s*(?:and\s+)?|\s+and\s+/i)
    .map((t) => t.trim().replace(/^the\s+/i, "").replace(/\s+/g, " "))
    .filter(Boolean);
  const out: string[] = [];
  let base = "";
  for (const t of tokens) {
    if (TIER.test(t) && base) out.push(`${base} ${t}`);
    else {
      out.push(t);
      const m = /^(.*?)\s+(?:[IVX]{1,4}|\d)$/.exec(t);
      base = m ? m[1]! : t;
    }
  }
  return out;
}

/** "Name(s): text" or "Names can no longer be obtained": the names on the left, the statement on the right. */
function statement(entry: string): { left: string; right: string } | undefined {
  const first = entry.split("\n")[0]!;
  const colon = first.indexOf(": ");
  if (colon > 0 && colon < 120) return { left: first.slice(0, colon), right: first.slice(colon + 2).trim() };
  const m = /^(.{3,250}?)\s+((?:can|will) no longer be (?:obtained|engraved).*)$/i.exec(first);
  return m ? { left: m[1]!, right: m[2]! } : undefined;
}

// ---------------------------------------------------------------- the finder

interface Index {
  rows: Row[];
  byKey: Map<string, Row[]>;
}

const indexOf = (rows: Row[]): Index => {
  const byKey = new Map<string, Row[]>();
  for (const r of rows) byKey.set(nameKey(String(r.name)), [...(byKey.get(nameKey(String(r.name))) ?? []), r]);
  return { rows, byKey };
};

/** The rows a name in the notes stands for, and whether it might stand for a whole family of tiers. */
function rowsFor(name: string, ix: Index): { rows: Row[]; family: boolean } {
  const key = nameKey(name);
  const exact = ix.byKey.get(key);
  if (exact) return { rows: exact, family: false };
  // "Armour Break I": the first tier of a gem whose row has no numeral ("Armour Break").
  const tier1 = /^(.*) 1$/.exec(key);
  if (tier1 && ix.byKey.has(tier1[1]!)) return { rows: ix.byKey.get(tier1[1]!)!, family: false };
  // "Branching Fissures" with rows "Branching Fissures I" and "II": which of them is not said.
  const fam = ix.rows.filter((r) => nameKey(String(r.name)).startsWith(`${key} `) && TIER.test(nameKey(String(r.name)).slice(key.length + 1).replace(/^1$/, "I").replace(/^(\d)$/, "$1").toUpperCase()));
  return { rows: fam, family: true };
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Finds what can't be obtained any more. `notes` is the official patch notes (data/patch-notes.json), `wiki` the wiki index (for each page's own
 * Version history): either may be missing, and the result then rests on the other.
 */
export function findRemovals(file: GameTablesFile, notes?: PatchNotesFile, wiki?: WikiIndexFile): { removals: Map<Row, Removal>; report: RemovalReport } {
  const report: RemovalReport = { flagged: {}, ambiguous: [], renames: [] };
  const removals = new Map<Row, Removal>();
  const events = new Map<Row, Event[]>();
  /** The Summary and Overview text of each row's wiki page, for what it says about how the thing is obtained. */
  const overview = new Map<Row, string>();
  const add = (row: Row, e: Event): void => void events.set(row, [...(events.get(row) ?? []), e]);

  const tables: Array<{ table: TableName; ix: Index; sections: RegExp }> = [
    { table: "skills", ix: indexOf((file.tables.skills ?? []).filter((r) => r.source === "gem")), sections: /(gem|support|skill)/i },
    { table: "uniques", ix: indexOf(file.tables.uniques ?? []), sections: /./ },
    { table: "augments", ix: indexOf(file.tables.augments ?? []), sections: /(item|rune|augment|socket|crafting)/i },
  ];
  const versions = [...(notes?.versions ?? [])].sort((a, b) => compareVersions(a.version, b.version));

  // --- the patch notes
  for (const v of versions) {
    for (const s of v.sections) {
      for (const entry of s.entries) {
        const st = statement(entry);
        // Renames ("A: Has been renamed to B"): the old name is gone, the new one is live from then on.
        const rn = /^(.{2,80}?):?\s+(?:has been|was) renamed to (.+?)(?:[,.;]| and |$)/i.exec(entry.split("\n")[0]!);
        if (rn && !/passive/i.test(s.path)) {
          const from = namesIn(rn[1]!.replace(/^(?:reworked|rebalanced)\s+unique\s+item:\s*/i, ""))[0]!;
          const to = namesIn(rn[2]!)[0]!;
          const inTables = (n: string): boolean => tables.some((t) => rowsFor(n, t.ix).rows.length > 0);
          report.renames.push({ from, to, version: v.version, fromInTables: inTables(from), toInTables: inTables(to) });
          for (const t of tables) for (const row of rowsFor(to, t.ix).rows) add(row, { type: "restored", version: v.version, note: `Patch notes ${v.version}: ${entry.split("\n")[0]!.slice(0, 160)}` });
        }
        for (const t of tables) {
          if (!t.sections.test(s.path) || (t.table === "skills" && /passive/i.test(s.path))) continue;
          if (t.table === "skills") {
            if (!st) continue;
            const removed = REMOVED.test(st.right);
            const restored = RESTORED.test(st.right);
            if (!removed && !restored) continue;
            const engraved = removed && /no longer be engraved/i.test(st.right) && !/no longer be obtained/i.test(st.right);
            for (const name of namesIn(st.left)) {
              const { rows, family } = rowsFor(name, t.ix);
              for (const row of rows) add(row, { type: removed ? "removed" : "restored", version: v.version, note: `Patch notes ${v.version}: ${entry.split("\n")[0]!.slice(0, 200)}`, family, full: entry, menuOnly: engraved && row.kind !== "support" });
            }
            continue;
          }
          // Uniques and runes: a sentence that names the item and says it can no longer be obtained, or a reworked unique that can be obtained again.
          const lines = entry.split("\n").map((l) => l.replace(/^-\s*/, ""));
          for (const line of lines) {
            const gone = /\bcan no longer (?:be obtained|drop)\b/i.exec(line);
            if (gone && (t.table !== "uniques" || /unique/i.test(`${s.path} ${line}`))) {
              const temporary = /reintroduced|re-introduced/i.test(line);
              const before = temporary ? line : line.slice(0, gone.index);
              for (const row of t.ix.rows) {
                const key = nameKey(String(row.name));
                // A family named in the plural ("Vision Runes") covers its tiers ("Lesser Vision Rune").
                const hit = new RegExp(`(^|\\s)${escape(key)}(\\s|$)`).test(nameKey(before)) || (t.table === "augments" && new RegExp(`(^|\\s)${escape(nameKey(before).split(" ").slice(-2).join(" "))}(\\s|$)`).test(key) && nameKey(before).split(" ").length >= 2 && key.includes(nameKey(before).split(" ").slice(-2).join(" ")));
                if (hit && key.length > 5) add(row, { type: "removed", version: v.version, temporary, note: `Patch notes ${v.version}: ${line.slice(0, 200)}` });
              }
            }
          }
          const subject = /Unique item:\s*([^.\n]+)/i.exec(entry.split("\n")[0]!);
          if (subject && /once again be obtained|re-?enabled|can be obtained again/i.test(entry)) {
            for (const name of [subject[1]!.trim(), ...(/renamed to ([^,.\n]+)/i.exec(entry)?.[1] ? [/renamed to ([^,.\n]+)/i.exec(entry)![1]!.trim()] : [])]) {
              for (const row of rowsFor(name, t.ix).rows) add(row, { type: "restored", version: v.version, note: `Patch notes ${v.version}: ${entry.split("\n")[0]!.slice(0, 120)}` });
            }
          }
        }
      }
    }
  }

  // --- the wiki's own Version history of each row's page (the second source)
  if (wiki) {
    const pages = new Map(wiki.pages.map((p) => [nameKey(p.title), p]));
    for (const t of tables) {
      for (const row of t.ix.rows) {
        const key = nameKey(String(row.name));
        const page = pages.get(key) ?? pages.get(`${key} 1`);
        if (!page || (t.table === "skills" && !isGemPage(page))) continue;
        overview.set(row, page.sections.filter((x) => /^(summary|overview)?$/i.test(x.heading)).map((x) => x.text).join(" "));
        for (const sec of page.sections.filter((x) => /version history$/i.test(x.heading))) {
          for (const m of sec.text.matchAll(/^- \((\d+\.\d+\.\d+[a-z]*)\)\s+(.+)$/gm)) {
            const right = m[2]!.trim();
            const type = REMOVED.test(right) ? "removed" : RESTORED.test(right) ? "restored" : undefined;
            if (type) add(row, { type, version: m[1]!, note: `Wiki, ${page.title}, Version history ${m[1]}: ${right.slice(0, 160)}`, full: right });
          }
        }
      }
    }
  }

  // --- the latest event wins
  for (const t of tables) {
    for (const row of t.ix.rows) {
      const list = events.get(row);
      if (!list?.length) continue;
      const name = String(row.name);
      // A name with no tier that might cover several rows counts only when the row's own wiki page says the same.
      const usable = list.filter((e) => {
        if (!e.family) return true;
        return list.some((o) => !o.family && o.type === e.type && o.version === e.version && o.note.startsWith("Wiki"));
      });
      if (!usable.length) {
        report.ambiguous.push({ table: t.table, name, why: `the notes name it only without its tier (${list[0]!.note}) and its own wiki page doesn't confirm` });
        continue;
      }
      const latest = usable.reduce((v, e) => (compareVersions(e.version, v) > 0 ? e.version : v), usable[0]!.version);
      const last = usable.filter((e) => e.version === latest);
      if (last.some((e) => e.type === "restored") && last.some((e) => e.type === "removed")) {
        report.ambiguous.push({ table: t.table, name, why: `removed and restored in the same version (${latest})` });
        continue;
      }
      if (last[0]!.type === "restored") continue;
      if (last.every((e) => e.temporary)) {
        report.ambiguous.push({ table: t.table, name, why: `${last[0]!.note.slice(0, 150)}: called temporary, and no later notes say it came back` });
        continue;
      }
      if (last.every((e) => e.menuOnly)) {
        report.ambiguous.push({ table: t.table, name, why: `only "can no longer be engraved" (${last[0]!.note.slice(0, 120)}): it left the gemcutting menu, and an active skill can still be granted by items` });
        continue;
      }
      const other = last.map((e) => e.full ?? "").join(" ").match(STILL_OBTAINABLE) ?? (overview.get(row) ?? "").match(STILL_OBTAINABLE);
      if (other) {
        report.ambiguous.push({ table: t.table, name, why: `removal line or wiki overview says it is still obtained another way ("${other[0]}")` });
        continue;
      }
      // Still talked about as live after its removal (an entry that opens with its name, in a gem or item section): leave it alone and say so.
      const re = new RegExp(`^(?:the )?${escape(name)}\\b`, "i");
      const later = versions.filter((v) => compareVersions(v.version, latest) > 0).flatMap((v) => v.sections.filter((s) => t.sections.test(s.path) && !/passive/i.test(s.path)).flatMap((s) => s.entries.filter((e) => re.test(e)).map((e) => `${v.version}: ${e.split("\n")[0]!.slice(0, 120)}`)));
      if (later.length) {
        report.ambiguous.push({ table: t.table, name, why: `removed in ${latest} but mentioned later: ${later[0]}` });
        continue;
      }
      const e = last[0]!;
      removals.set(row, { version: e.version, note: e.note });
      (report.flagged[t.table] ??= []).push({ name, version: e.version, note: e.note });
    }
  }
  return { removals, report };
}

/** Marks the rows (`removed` = the version, `removedNote` = the line) and returns what was found. Idempotent: earlier marks are cleared first. */
export function applyRemovals(file: GameTablesFile, notes?: PatchNotesFile, wiki?: WikiIndexFile): RemovalReport {
  for (const t of ["skills", "uniques", "augments"] as const) {
    for (const r of file.tables[t] ?? []) {
      delete r.removed;
      delete r.removedNote;
    }
  }
  const { removals, report } = findRemovals(file, notes, wiki);
  for (const [row, r] of removals) {
    row.removed = r.version;
    row.removedNote = r.note;
  }
  return report;
}
