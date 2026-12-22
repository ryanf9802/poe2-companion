import { describe, expect, it } from "vitest";
import {
  assessCompat,
  compareGameVersions,
  compareVersionsFully,
  lastLogVersion,
  matchesTarget,
  parseClientLogVersion,
  parseGameVersion,
  parseTarget,
  promptNote,
} from "./index";

const v = (s: string) => parseGameVersion(s)!;

describe("parseGameVersion", () => {
  it("reads game, hotfix and data-export forms", () => {
    expect(v("1.0.0")).toEqual({ major: 1, minor: 0, patch: 0 });
    expect(v("1.0.0b")).toEqual({ major: 1, minor: 0, patch: 0, hotfix: "b" });
    expect(v("1.0.0.4")).toEqual({ major: 1, minor: 0, patch: 0, build: 4, extra: [4] });
    expect(v("1.0.0.4.3")).toEqual({ major: 1, minor: 0, patch: 0, build: 4, extra: [4, 3] });
    expect(v("1.0.0.4.3b")).toMatchObject({ hotfix: "b", extra: [4, 3] });
    expect(v(" v1.2.10 ")).toEqual({ major: 1, minor: 2, patch: 10 });
  });
  it("rejects junk", () => {
    for (const s of ["", "unknown", "1.0", "a.b.c", "1.0.0bb"]) expect(parseGameVersion(s)).toBeUndefined();
    expect(parseGameVersion(undefined)).toBeUndefined();
  });
});

describe("compareGameVersions", () => {
  it("compares numerically at patch level", () => {
    expect(compareGameVersions(v("1.0.9"), v("1.0.10"))).toBeLessThan(0);
    expect(compareGameVersions(v("1.1.0"), v("1.0.9"))).toBeGreaterThan(0);
    expect(compareGameVersions(v("2.0.0"), v("1.9.9"))).toBeGreaterThan(0);
  });
  it("ignores hotfix letters and export builds", () => {
    expect(compareGameVersions(v("1.0.0b"), v("1.0.0"))).toBe(0);
    expect(compareGameVersions(v("1.0.0.4"), v("1.0.0c"))).toBe(0);
  });
});

describe("targets", () => {
  it("matches an exact patch, any hotfix", () => {
    const t = parseTarget("1.0.0")!;
    expect(matchesTarget(v("1.0.0b"), t)).toBe(true);
    expect(matchesTarget(v("1.0.1"), t)).toBe(false);
  });
  it("matches a series", () => {
    for (const text of ["1.0.x", "1.0"]) {
      const t = parseTarget(text)!;
      expect(matchesTarget(v("1.0.7"), t)).toBe(true);
      expect(matchesTarget(v("1.1.0"), t)).toBe(false);
    }
  });
  it("rejects malformed targets", () => {
    expect(parseTarget("1.0.0b")).toBeUndefined();
    expect(parseTarget("latest")).toBeUndefined();
  });
});

describe("log parsing", () => {
  const LINES = `2026/02/11 17:55:25 1453937 a1e2d251 [INFO Client 27640] [HTTP2] User agent: PoE poe2_production/tags/4.4.0e Windows x64
2026/12/14 15:21:35 501000250 a1e49116 [INFO Client 6928] [HTTP2] User agent: PoE poe2_production/tags/1.0.0 Windows x64
2026/12/14 15:21:36 501000781 b394ac5c [INFO Client 6928] [ENGINE] Build Revision: 334003
2026/12/14 17:52:23 510047546 a1e49116 [INFO Client 38372] [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64
2026/12/14 17:52:24 510048078 b394ac5c [INFO Client 38372] [ENGINE] Build Revision: 334143`;
  it("reads the version from the user agent line", () => {
    const lines = LINES.split("\n");
    expect(parseClientLogVersion(lines[3] ?? "")).toBe("1.0.0b");
    expect(parseClientLogVersion(lines[2] ?? "")).toBeUndefined();
  });
  it("ignores other products", () => {
    expect(parseClientLogVersion("[HTTP2] User agent: PoE poe_production/tags/3.26.0 Windows x64")).toBeUndefined();
  });
  it("takes the newest session's version, with CRLF line endings too", () => {
    expect(lastLogVersion(LINES)).toBe("1.0.0b");
    expect(lastLogVersion(LINES.replace(/\n/g, "\r\n"))).toBe("1.0.0b");
    expect(lastLogVersion("nothing here\r\nat all")).toBeUndefined();
  });
});

describe("assessCompat", () => {
  const base = { targets: ["1.0.x"], dataVersion: "1.0.0.4", wikiVersion: "1.0.0b" };
  it("is silent when everything matches", () => {
    const r = assessCompat({ ...base, game: "1.0.0b" });
    expect(r.state).toBe("ok");
    expect(r.notice).toBeUndefined();
    expect(promptNote(r)).toBeUndefined();
  });
  it("is silent when the game version is unknown", () => {
    expect(assessCompat({ ...base }).state).toBe("unknown");
    expect(assessCompat({ ...base }).notice).toBeUndefined();
  });
  it("flags an app older than the game", () => {
    const r = assessCompat({ ...base, game: "1.1.0" });
    expect(r.state).toBe("app-outdated");
    expect(r.notice).toBe("Game 1.1.0 is newer than this app (built for 1.0.x). Answers may be out of date.");
    expect(promptNote(r)).toBe("App status: Game 1.1.0 is newer than this app (built for 1.0.x).");
  });
  it("does not flag a game older than the targets", () => {
    expect(assessCompat({ ...base, targets: ["1.1.0"], game: "1.0.0" }).state).toBe("ok");
  });
  it("is silent for outdated data while a refresh runs, then warns", () => {
    const stale = { targets: ["1.0.x", "1.1.x"], game: "1.1.0", dataVersion: "1.0.0.4", wikiVersion: "1.1.0" };
    const during = assessCompat({ ...stale, refreshing: true });
    expect(during.state).toBe("data-outdated");
    expect(during.notice).toBeUndefined();
    const after = assessCompat(stale);
    expect(after.notice).toBe("Game 1.1.0 is newer than the game data (1.0.0.4). Answers may be out of date.");
  });
  it("warns about an outdated wiki even during a data refresh", () => {
    const r = assessCompat({ targets: ["1.1.x"], game: "1.1.0", dataVersion: "1.0.0.4", wikiVersion: "1.0.0b", refreshing: true });
    expect(r.behind).toEqual(["data", "wiki"]);
    expect(r.notice).toContain("game data (1.0.0.4) and wiki (1.0.0b)");
  });
  it("treats an unparsable data version as unknown, not stale", () => {
    expect(assessCompat({ targets: ["1.0.x"], game: "1.0.0", dataVersion: "unknown" }).state).toBe("ok");
  });
  it("lists several targets", () => {
    expect(assessCompat({ targets: ["1.0.x", "1.1.0"], game: "1.2.0" }).notice).toContain("built for 1.0.x, 1.1.0");
  });
});

describe("versions of any length (1.0.0.4.3)", () => {
  const all = ["1.0.0", "1.0.0b", "1.0.0.4", "1.0.0.4.3", "1.0.1", "1.0.10"];
  it("parses each, and nonsense not at all", () => {
    for (const s of all) expect(parseGameVersion(s), s).toBeDefined();
    for (const s of ["", "1.0", "1.0.0.", "1.0.0.x", "1.0.0..4", "one.two.three", "1.0.0.4.3.b.c", undefined]) expect(parseGameVersion(s as string), String(s)).toBeUndefined();
  });

  it("at patch level the build numbers and letters never count (what 'older than the game' means)", () => {
    expect(compareGameVersions(v("1.0.0.4.3"), v("1.0.0b"))).toBe(0);
    expect(compareGameVersions(v("1.0.0.4"), v("1.0.0.4.3"))).toBe(0);
    expect(compareGameVersions(v("1.0.0.4.3"), v("1.0.1"))).toBeLessThan(0);
    expect(compareGameVersions(v("1.0.10"), v("1.0.1"))).toBeGreaterThan(0);
  });

  it("compared in full, a shorter version is zeros after its end", () => {
    const ordered = ["1.0.0", "1.0.0b", "1.0.0.4", "1.0.0.4.3", "1.0.0.5", "1.0.1", "1.0.10"];
    for (let i = 0; i < ordered.length - 1; i++) expect(compareVersionsFully(v(ordered[i]!), v(ordered[i + 1]!)), `${ordered[i]} < ${ordered[i + 1]}`).toBeLessThan(0);
    expect(compareVersionsFully(v("1.0.0.4"), v("1.0.0.4.0"))).toBe(0);
    expect(compareVersionsFully(v("1.0.9"), v("1.0.10"))).toBeLessThan(0);
  });

  it("targets stay plain: 1.0.0.4.3 is not a target, 1.0.x covers it", () => {
    expect(parseTarget("1.0.0.4.3")).toBeUndefined();
    expect(matchesTarget(v("1.0.0.4.3"), parseTarget("1.0.x")!)).toBe(true);
  });

  it("the data being 1.0.0.4.3 no longer hides that it lags the game", () => {
    expect(assessCompat({ game: "1.0.1", targets: ["1.0.x"], dataVersion: "1.0.0.4.3" })).toMatchObject({ state: "data-outdated", behind: ["data"] });
    expect(assessCompat({ game: "1.0.0b", targets: ["1.0.x"], dataVersion: "1.0.0.4.3" }).state).toBe("ok");
  });
});
