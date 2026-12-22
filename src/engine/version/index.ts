// Game version parsing, comparison and the app's "am I up to date?" assessment. See decision 0013.

/** A parsed game version. The hotfix letter and the export build number never take part in matching. */
export interface GameVersion {
  major: number;
  minor: number;
  patch: number;
  /** Hotfix letter in the game's own numbering: "1.0.0b" -> "b". */
  hotfix?: string;
  /** Fourth number on data exports: "1.0.0.4" -> 4. */
  build?: number;
  /** Every number after the patch, in order: "1.0.0.4.3" -> [4, 3]. Absent for a plain version. */
  extra?: number[];
}

/** "1.0.0", "1.0.0b" (hotfix), "1.0.0.4" and "1.0.0.4.3" (data exports: any number of further numbers). */
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)((?:\.\d+)*)([a-z])?$/i;
/** "1.0.x" or "1.0": any patch of that minor version. */
const SERIES = /^v?(\d+)\.(\d+)(?:\.x)?$/i;

export function parseGameVersion(text: string | undefined): GameVersion | undefined {
  const m = VERSION.exec((text ?? "").trim());
  if (!m) return undefined;
  const extra = m[4] ? m[4].slice(1).split(".").map(Number) : [];
  const v: GameVersion = { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
  if (extra.length) {
    v.build = extra[0];
    v.extra = extra;
  }
  if (m[5]) v.hotfix = m[5].toLowerCase();
  return v;
}

/** Compare at patch level (major, minor, patch). Hotfix letters and build numbers are ignored. */
export function compareGameVersions(a: GameVersion, b: GameVersion): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** Compare every number, a shorter version counting as zeros after its end (1.0.0.4 < 1.0.0.4.3 < 1.0.0.5; 1.0.10 > 1.0.9). The hotfix letter breaks a tie. */
export function compareVersionsFully(a: GameVersion, b: GameVersion): number {
  const na = [a.major, a.minor, a.patch, ...(a.extra ?? [])];
  const nb = [b.major, b.minor, b.patch, ...(b.extra ?? [])];
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (na[i] ?? 0) - (nb[i] ?? 0);
    if (d) return d;
  }
  return (a.hotfix ?? "").localeCompare(b.hotfix ?? "");
}

export type Target = { kind: "patch"; version: GameVersion } | { kind: "series"; major: number; minor: number };

/** A target is "1.0.0" (that patch, any hotfix) or "1.0.x" (any patch of 1.0). */
export function parseTarget(text: string): Target | undefined {
  const t = text.trim();
  const patch = parseGameVersion(t);
  if (patch && !patch.extra && !patch.hotfix) return { kind: "patch", version: patch };
  const s = SERIES.exec(t);
  if (s) return { kind: "series", major: Number(s[1]), minor: Number(s[2]) };
  return undefined;
}

export function matchesTarget(game: GameVersion, target: Target): boolean {
  if (target.kind === "series") return game.major === target.major && game.minor === target.minor;
  return compareGameVersions(game, target.version) === 0;
}

/** Highest version a target covers. A series covers every patch of its minor version. */
function targetCeiling(t: Target): GameVersion {
  return t.kind === "series" ? { major: t.major, minor: t.minor, patch: Number.POSITIVE_INFINITY } : t.version;
}

export function formatTarget(text: string): string {
  const t = parseTarget(text);
  if (!t) return text;
  return t.kind === "series" ? `${t.major}.${t.minor}.x` : `${t.version.major}.${t.version.minor}.${t.version.patch}`;
}

/** Version from a Client.txt line: "[HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64". */
export function parseClientLogVersion(line: string): string | undefined {
  return /User agent: PoE poe2_\w+\/tags\/(\d+\.\d+\.\d+[a-z]?)(?=\s|$)/i.exec(line)?.[1];
}

/** The newest session's version in a block of log text (the last matching line), if any. */
export function lastLogVersion(text: string): string | undefined {
  let found: string | undefined;
  for (const line of text.split("\n")) found = parseClientLogVersion(line) ?? found;
  return found;
}

export type CompatState = "unknown" | "ok" | "data-outdated" | "app-outdated";

export interface CompatInput {
  /** Detected game version, e.g. "1.0.0b". */
  game?: string;
  /** Versions this app release targets, e.g. ["1.0.x"]. */
  targets: readonly string[];
  /** Version of the loaded game data, e.g. "1.0.0.4". */
  dataVersion?: string;
  /** Version the loaded wiki index reflects, e.g. "1.0.0b". */
  wikiVersion?: string;
  /** True while an automatic data refresh is running. */
  refreshing?: boolean;
}

export interface CompatReport {
  state: CompatState;
  game?: string;
  /** Targets as shown to the player, e.g. "1.0.x". */
  targets: string[];
  /** Which sources are older than the game (only set for "data-outdated"). */
  behind: Array<"data" | "wiki">;
  /** One compact line for the panel; undefined when nothing needs saying. */
  notice?: string;
}

/** Decide what, if anything, the player should be told. Unknown or unparsable versions never warn. */
export function assessCompat(input: CompatInput): CompatReport {
  const targets = input.targets.map(formatTarget);
  const game = parseGameVersion(input.game);
  const base = { targets, behind: [] as Array<"data" | "wiki">, ...(input.game ? { game: input.game } : {}) };
  const parsedTargets = input.targets.map(parseTarget).filter((t): t is Target => !!t);
  if (!game || !parsedTargets.length) return { ...base, state: "unknown" };

  if (!parsedTargets.some((t) => matchesTarget(game, t))) {
    const newerThanAll = parsedTargets.every((t) => compareGameVersions(game, targetCeiling(t)) > 0);
    if (newerThanAll) {
      const built = `built for ${targets.join(", ")}`;
      return { ...base, state: "app-outdated", notice: `Game ${input.game} is newer than this app (${built}). Answers may be out of date.` };
    }
    return { ...base, state: "ok" }; // older than the targets (e.g. a beta branch): nothing useful to say
  }

  const behind: Array<"data" | "wiki"> = [];
  const data = parseGameVersion(input.dataVersion);
  const wiki = parseGameVersion(input.wikiVersion);
  if (data && compareGameVersions(data, game) < 0) behind.push("data");
  if (wiki && compareGameVersions(wiki, game) < 0) behind.push("wiki");
  if (!behind.length) return { ...base, state: "ok" };
  // A refresh in progress needs no warning yet; if it fails or finds nothing newer, the next report warns.
  if (input.refreshing && !behind.includes("wiki")) return { ...base, state: "data-outdated", behind };
  const what = behind.map((b) => (b === "data" ? `game data (${input.dataVersion})` : `wiki (${input.wikiVersion})`)).join(" and ");
  return { ...base, state: "data-outdated", behind, notice: `Game ${input.game} is newer than the ${what}. Answers may be out of date.` };
}

/** One line of context for the model, only when there is a real mismatch. */
export function promptNote(report: CompatReport): string | undefined {
  return report.notice ? `App status: ${report.notice.replace(/ Answers may be out of date\.$/, "")}` : undefined;
}
