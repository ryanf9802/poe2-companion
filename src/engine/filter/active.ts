import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { evaluateItem } from "./evaluate";
import { importsIn, parseFilter } from "./parse";
import type { ActiveFilter, EvalContext, Evaluation, FilterItem, ParsedFilter, Strictness } from "./types";

// Reads the game's settings folder (decision 0033): the config's two filter keys, the selected filter and the files it imports. Read only:
// nothing here writes, creates, renames or deletes anything in that folder, and it reads only when a player's question asks.

export const CONFIG_FILE = "poe2_production_Config.ini";

/** The two keys the app takes from the config. Nothing else in the file is kept. */
export function configFilterKeys(text: string): { selected?: string; loaded?: string } {
  const out: { selected?: string; loaded?: string } = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(item_filter|item_filter_loaded_successfully)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    if (m[1] === "item_filter") out.selected = m[2]!;
    else out.loaded = m[2]!;
  }
  return out;
}

const HEADER_LINES = 120;

/** NeverSink's strictness scale, as his "# TYPE:" line writes it. */
const STRICTNESS: Record<number, string> = { 0: "Soft", 1: "Regular", 2: "Semi-Strict", 3: "Strict", 4: "Very Strict", 5: "Uber Strict", 6: "Uber-Plus Strict" };

export function strictnessOf(raw: string): Strictness {
  const level = /^\s*(\d)\b/.exec(raw)?.[1];
  const n = level === undefined ? undefined : Number(level);
  const label = n !== undefined ? STRICTNESS[n] : undefined;
  return { raw: raw.trim(), ...(n !== undefined ? { level: n } : {}), ...(label ? { label } : {}) };
}

/** The tag in a NeverSink filter's name ("NeverSink-2semistr-PoE2") that says its strictness, when the file has no "# TYPE:" line. */
const NAME_TAGS: Array<[RegExp, number]> = [[/soft/, 0], [/regular/, 1], [/semistr/, 2], [/verystr/, 4], [/uberstr/, 5], [/uberplu/, 6], [/strict/, 3]];

export function strictnessFromName(name: string): Strictness | undefined {
  const m = /(?:^|[-_ ])([0-6])([a-z]+)(?=$|[-_ ])/i.exec(name);
  if (!m) return undefined;
  const tag = m[2]!.toLowerCase();
  const hit = NAME_TAGS.find(([re, n]) => re.test(tag) && n === Number(m[1]));
  return hit ? { raw: `${hit[1]}-${tag.toUpperCase()} (from the filter's name)`, level: hit[1], label: STRICTNESS[hit[1]]! } : undefined;
}

export interface FilterHeader {
  name?: string;
  version?: string;
  filterVersion?: string;
  updated?: string;
  filterType?: string;
  author?: string;
  style?: string;
  strictness?: Strictness;
}

/** What the comment lines at the top of a filter say about it: the game's own `#name:` lines for an online filter, NeverSink's `# TYPE:` lines for strictness. */
export function readHeader(text: string): FilterHeader {
  const h: FilterHeader = {};
  const lines = text.split(/\r?\n/, HEADER_LINES);
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (!t.startsWith("#")) break;
    const online = /^#(name|version|filterVersion|lastUpdate|filterType):(.*)$/.exec(t);
    if (online) {
      const v = online[2]!.trim();
      if (online[1] === "name") h.name ??= v;
      else if (online[1] === "version") h.version ??= v;
      else if (online[1] === "filterVersion") h.filterVersion ??= v;
      else if (online[1] === "lastUpdate") h.updated ??= v;
      else h.filterType ??= v;
      continue;
    }
    const styled = /^#\s*(TYPE|STYLE|VERSION|AUTHOR):\s*(.+)$/.exec(t);
    if (!styled) continue;
    const v = styled[2]!.trim();
    if (styled[1] === "TYPE") h.strictness ??= strictnessOf(v);
    else if (styled[1] === "STYLE") h.style ??= v;
    else if (styled[1] === "AUTHOR") h.author ??= v;
    else h.filterVersion ??= v;
  }
  return h;
}

/** A name from the config or a filter's Import that stays inside the folder: no path parts. */
const plainName = (s: string): boolean => !!s && !/[\\/:]|\.\./.test(s) && !/[\0*?"<>|]/.test(s);

async function exists(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

interface Loaded {
  active: ActiveFilter;
  path?: string;
}

/** Reads the active filter's file, parses it on demand and keeps the parse until a file changes. */
export class FilterSource {
  private cache = new Map<string, { sig: string; text: string; parsed?: ParsedFilter; importKey?: string }>();

  constructor(private readonly folder: () => string | undefined) {}

  /** The player's selected filter: which file, who made it, how strict, how recent. */
  async active(): Promise<ActiveFilter> {
    return (await this.locate()).active;
  }

  /** What the active filter does to an item. `undefined` when there is no readable filter (`active()` says why). */
  async evaluate(fi: FilterItem, ctx: EvalContext = {}): Promise<{ active: ActiveFilter; evaluation?: Evaluation }> {
    const { active, path: file } = await this.locate();
    if (!file) return { active };
    const parsed = await this.parsed(file);
    return parsed ? { active, evaluation: evaluateItem(parsed, fi, ctx) } : { active: { ...active, status: "unreadable" } };
  }

  private async locate(): Promise<Loaded> {
    const folder = this.folder();
    const base: ActiveFilter = { status: "no-folder", notes: [] };
    if (!folder) return { active: { ...base, notes: ["The game's settings folder couldn't be found."] } };
    base.folder = folder;
    let config: string;
    try {
      config = await readFile(path.join(folder, CONFIG_FILE), "utf8");
    } catch {
      return { active: { ...base, status: "no-config", notes: [`There is no ${CONFIG_FILE} in ${folder}: the game hasn't been run on this account yet, or the folder is somewhere else.`] } };
    }
    const keys = configFilterKeys(config);
    if (!keys.selected) return { active: { ...base, status: "none-selected", notes: ["No item filter is selected in the game's options."] } };
    base.selected = keys.selected;
    base.loaded = keys.loaded ?? "";
    base.loadedOk = !!keys.loaded && keys.loaded === keys.selected;
    if (!plainName(keys.selected)) return { active: { ...base, status: "file-missing", notes: [`The selected filter "${keys.selected}" isn't a plain file name, so it wasn't read.`] } };
    const candidates = [
      { file: path.join("OnlineFilters", keys.selected), source: "online" as const },
      { file: keys.selected, source: "local" as const },
      ...(/\.filter$/i.test(keys.selected) ? [] : [{ file: `${keys.selected}.filter`, source: "local" as const }]),
    ];
    for (const c of candidates) {
      const full = path.join(folder, c.file);
      if (!(await exists(full))) continue;
      let text: string;
      try {
        text = await this.text(full);
      } catch {
        return { active: { ...base, status: "unreadable", file: c.file, notes: [`The file ${c.file} couldn't be read.`] } };
      }
      const h = readHeader(text);
      const notes: string[] = [];
      if (!base.loadedOk) notes.push(keys.loaded ? `The game last loaded "${keys.loaded}", not "${keys.selected}": it may not have picked up the newly selected filter yet, or it failed to load.` : "The game doesn't say it loaded this filter successfully (it may have failed to load, or the game hasn't been restarted or the filter reloaded since selecting it).");
      const name = h.name ?? c.file.replace(/^OnlineFilters[\\/]/, "").replace(/\.filter$/i, "");
      const strictness = h.strictness ?? strictnessFromName(name);
      return {
        path: full,
        active: { ...base, status: "ok", file: c.file, name, source: c.source, ...(strictness ? { strictness } : {}), ...(h.style ? { style: h.style } : {}), ...(h.author ? { author: h.author } : {}), ...(h.version ? { version: h.version } : {}), ...(h.filterVersion ? { filterVersion: h.filterVersion } : {}), ...(h.updated ? { updated: h.updated } : {}), ...(h.filterType ? { filterType: h.filterType } : {}), notes },
      };
    }
    return { active: { ...base, status: "file-missing", notes: [`The selected filter "${keys.selected}" isn't in the settings folder (checked OnlineFilters and the folder itself).`] } };
  }

  /** A file's text, read again only when its size or modified time changed. */
  private async text(file: string): Promise<string> {
    const s = await stat(file);
    const sig = `${s.mtimeMs}:${s.size}`;
    const kept = this.cache.get(file);
    if (kept && kept.sig === sig) return kept.text;
    const text = await readFile(file, "utf8");
    this.cache.set(file, { sig, text });
    return text;
  }

  private async parsed(file: string): Promise<ParsedFilter | undefined> {
    try {
      const text = await this.text(file);
      const kept = this.cache.get(file)!;
      const dir = this.folder() ?? path.dirname(file);
      // Imports are named from the settings folder (a name with path parts is refused); each is read as it is, and its signature joins the key so a change is seen.
      const imports = new Map<string, string>();
      const sigs: string[] = [];
      const queue = importsIn(text);
      for (let guard = 0; queue.length && guard < 20; guard++) {
        const name = queue.shift()!;
        if (imports.has(name) || !plainName(name)) continue;
        const full = path.join(dir, name);
        if (!(await exists(full))) continue;
        const body = await this.text(full);
        imports.set(name, body);
        sigs.push(`${name}:${this.cache.get(full)?.sig}`);
        queue.push(...importsIn(body));
      }
      const key = `${kept.sig}|${sigs.join(",")}`;
      if (kept.parsed && kept.importKey === key) return kept.parsed;
      kept.parsed = parseFilter(text, { imports });
      kept.importKey = key;
      return kept.parsed;
    } catch {
      return undefined;
    }
  }
}
