import { describe, expect, it } from "vitest";
import { buildReport, findAbout, MAX_REPORT_BYTES, pickThreads, recentErrors, settingsForReport, type ReportInput } from "./collect";
import { makeRedactor } from "./redact";
import { readZip } from "./zip";

// Fake secrets and a fake user name, planted in every source the report reads.
const KEY_A = "sk-ant-api03-PLANTEDANTHROPICKEY0123456789abcdefghij";
const KEY_O = "sk-proj-PLANTEDOPENAIKEY0123456789abcdefghijklmnop";
const SAVED = "plain-saved-key-value-not-shaped-like-anything";
const BLOB = Buffer.from("v10\x07\x08\x09PLANTED-ENCRYPTED-BLOB-BYTES-0123456789", "latin1");
const USER = "Quentin Plantwell";
const PATHS = [`C:\\Users\\${USER}\\AppData\\Roaming\\poe2c`, `C:\\\\Users\\\\${USER}\\\\AppData`, `C:/Users/${USER}/AppData`, "C:\\Users\\QUENTI~1\\AppData\\Local\\Temp"];
const planted = (label: string): string => `${label} ${KEY_A} ${KEY_O} ${SAVED} ${BLOB.toString("base64")} ${PATHS.join(" ")} Bearer PLANTEDBEARERTOKEN01234567`;

const redact = makeRedactor({ secrets: [SAVED], blobs: [BLOB], userNames: [USER, "QUENTI~1"], homes: [`C:\\Users\\${USER}`] });

function input(over: Partial<ReportInput> = {}): ReportInput {
  const log = (day: string, extra: string) => ({
    name: `poe2c-${day}.log`,
    text: [
      JSON.stringify({ t: `${day}T10:00:00.000Z`, event: "start", msg: planted("start") }),
      JSON.stringify({ t: `${day}T10:01:00.000Z`, event: "ask", question: planted("q") }),
      JSON.stringify({ t: `${day}T10:01:02.000Z`, event: "askFailed", ms: 2000, status: 401, error: planted("err"), apiKey: "PLANTEDFIELDVALUE0123456789abcdef" }),
      extra,
    ].join("\n"),
  });
  return {
    now: new Date("2026-12-15T12:00:00Z"),
    note: planted("note"),
    about: { threadId: "t1", question: planted("q"), error: planted("shown") },
    app: { version: "0.1.0", packaged: true, electron: "45.0.0" },
    system: { osVersion: "Windows 11", osRelease: "10.0.26300", arch: "x64", displays: [{ width: 2560, height: 1440, scale: 1.5 }], diskFreeMb: 1234 },
    game: { clientLogFound: true, version: "1.0.0", window: { title: planted("title"), width: 1, height: 1, mode: "x" } },
    data: { gameData: "1.0.0", targets: ["1.0.x"] },
    settings: settingsForReport({ hotkey: "`", openaiBaseUrl: `https://me:${KEY_O}@proxy.example.com/v1?key=${KEY_A}`, other: planted("setting") }),
    build: planted("build"),
    keys: { anthropic: true, openai: false },
    logs: [log("2026-12-13", planted("log1")), log("2026-12-14", planted("log2"))],
    threads: [
      { id: "t1", created: 1, updated: 2, newFieldFromTheFuture: { deep: planted("future") }, turns: [{ q: planted("q"), a: planted("a"), at: 2 }] },
      { id: "t2", created: 1, updated: 1, turns: [{ q: planted("q2"), a: planted("a2"), at: 1 }] },
    ],
    costs: planted("cost") + "\n",
    extra: [{ name: "memory.json", text: planted("memory") }],
    ...over,
  };
}

const all = (zip: Buffer): string => readZip(zip).entries.map((e) => `${e.name}\n${e.data.toString("utf8")}`).join("\n");

describe("the report", () => {
  it("holds none of the planted keys or the user name, from any source", () => {
    const { zip, files } = buildReport(input(), redact);
    const text = all(zip);
    expect(files).toEqual(expect.arrayContaining(["summary.txt", "history.json", "costs.jsonl", "memory.json", "logs/poe2c-2026-12-13.log"]));
    for (const secret of [KEY_A.slice(10), KEY_O.slice(10), SAVED, BLOB.toString("base64"), "PLANTEDBEARERTOKEN", "PLANTEDFIELDVALUE", "Plantwell", "QUENTI", "Quentin"]) expect(text, secret).not.toContain(secret);
    // What is wanted is still there.
    expect(text).toContain("[key removed]");
    expect(text).toContain("proxy.example.com");
    expect(readZip(zip).problems).toEqual([]);
  });
  it("keeps only the host of a custom address", () => {
    expect(settingsForReport({ openaiBaseUrl: "https://u:p@host.example:8080/v1" }).openaiBaseUrl).toBe("host.example:8080");
    expect(settingsForReport({ openaiBaseUrl: "nonsense" }).openaiBaseUrl).toBe("(not a valid address)");
  });
  it("says yes or no for keys, never the key", () => {
    const text = all(buildReport(input(), redact).zip);
    expect(text).toMatch(/anthropic: yes/);
    expect(text).toMatch(/openai: no/);
  });
  it("passes unknown fields in conversations through", () => {
    const history = JSON.parse(readZip(buildReport(input(), redact).zip).entries.find((e) => e.name === "history.json")!.data.toString()) as { reported: { turn: number }; threads: { newFieldFromTheFuture?: unknown }[] };
    expect(history.threads[0]!.newFieldFromTheFuture).toBeDefined();
    expect(history.reported.turn).toBe(0);
  });
  it("cuts the oldest logs first to stay under the limit", () => {
    const big = (day: string) => ({ name: `poe2c-${day}.log`, text: Array.from({ length: 40000 }, (_, i) => JSON.stringify({ t: `${day}T00:00:00Z`, event: "x", n: i, r: Math.random().toString(36) })).join("\n") });
    const logs = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"].map(big);
    const r = buildReport(input({ logs }), redact, 2_500_000);
    expect(r.zip.length).toBeLessThanOrEqual(2_500_000);
    expect(r.files).not.toContain("logs/poe2c-2026-12-09.log");
    expect(r.files).toContain("logs/poe2c-2026-12-14.log");
    expect(all(r.zip)).toMatch(/Left out to keep the file small/);
    expect(MAX_REPORT_BYTES).toBe(8 * 1024 * 1024);
  });
  it("includes the latest 20 conversations and the one reported on", () => {
    const threads = Array.from({ length: 30 }, (_, i) => ({ id: `t${i}`, turns: [{ q: `q${i}`, a: "a", at: i }] }));
    expect(pickThreads(threads, undefined).length).toBe(20);
    const picked = pickThreads(threads, { threadId: "t25" });
    expect(picked.length).toBe(21);
    expect(findAbout(picked, { threadId: "t25", question: "q25" }).turn).toBe(0);
  });
  it("works for an answer that ended in an error (not saved)", () => {
    const r = buildReport(input({ about: { threadId: "t2", question: "never saved", error: "401 bad key" } }), redact);
    const text = all(r.zip);
    expect(text).toContain("It ended in an error: 401 bad key");
  });
  it("lists the recent errors from the logs", () => {
    const errs = recentErrors(input().logs);
    expect(errs.length).toBe(2);
    expect(errs[0]).toMatch(/askFailed/);
  });
});

describe("finding the answer a report is about, with a long question (many item names)", () => {
  const names = Array.from({ length: 16 }, (_, i) => `[Rune-Etched Greatmaul of the Unbroken Vanguard ${i}]`).join(" ");
  const long = `at lvl 71 should I start investing in really good gear now? this is my current equipment: ${names} weapon set 2: [Beast Thirst] [Blood Refuge]`;
  const threads = [{ id: "t", turns: [{ q: "an earlier question", a: "x" }, { q: long, a: "y" }, { q: "a follow-up", a: "z" }] }];

  it("is longer than the 500 characters the page's copy used to be cut to", () => {
    expect(long.length).toBeGreaterThan(500);
  });

  it("finds it by the whole question, and when the question arrives cut short or with other spacing", () => {
    expect(findAbout(threads, { threadId: "t", question: long }).turn).toBe(1);
    expect(findAbout(threads, { threadId: "t", question: long.slice(0, 500) }).turn).toBe(1);
    expect(findAbout(threads, { threadId: "t", question: `  ${long.replace(/ /g, "  ")}\n` }).turn).toBe(1);
  });

  it("takes the last of equal questions, and still says nothing for one that was never saved", () => {
    const again = [{ id: "t", turns: [{ q: long, a: "1" }, { q: "other", a: "2" }, { q: long, a: "3" }] }];
    expect(findAbout(again, { threadId: "t", question: long.slice(0, 300) }).turn).toBe(2);
    expect(findAbout(threads, { threadId: "t", question: "never asked" }).turn).toBeUndefined();
  });
});

describe("a report about a price check (not part of a thread)", () => {
  const check = {
    id: "pc1",
    at: Date.parse("2026-12-14T10:01:30.000Z"),
    startedAt: Date.parse("2026-12-14T10:01:00.000Z"),
    name: "Doom Crown",
    rarity: "Rare",
    q: "Price check: [Doom Crown]",
    text: "**List it for about 3 Exalted.**\n\n2 to 5 Exalted from the cheapest 9 of 12 similar listings.\n\n[[market:p1]]",
    components: { "market:p1": { type: "market", category: "Helmet", rows: [{ text: "+# to maximum Life", min: 70, need: "must" }] } },
    outcome: { kind: "estimate", headline: "List it for about 3 Exalted.", searches: 1 },
  };
  const about = { priceCheck: "pc1" };
  const make = () => input({ about, priceChecks: [check] });
  const files = (): Map<string, string> => {
    const zip = readZip(buildReport(make(), (t) => t).zip).entries;
    return new Map(zip.map((f) => [f.name, f.data.toString("utf8")]));
  };

  it("names the check, what the player saw, the card and the trade outcome in the summary", () => {
    const text = files().get("summary.txt")!;
    expect(text).toContain("The price check this is about");
    expect(text).toContain("Item: Doom Crown");
    expect(text).toContain("List it for about 3 Exalted.");
    expect(text).toContain("+# to maximum Life");
    expect(text).toContain('"kind":"estimate"');
    expect(text).not.toContain("The answer wasn't found in the saved conversations");
  });
  it("includes the saved price checks and the log lines from while it ran", () => {
    const f = files();
    expect(JSON.parse(f.get("pricechecks.json")!).reported).toBe("pc1");
    const log = f.get("pricecheck-log.txt")!;
    expect(log).toContain("askFailed");
    expect(log).not.toContain('"event":"start"');
  });
  it("says so when the check is gone", () => {
    const zip = readZip(buildReport(input({ about, priceChecks: [] }), (t) => t).zip).entries;
    expect(zip.find((f) => f.name === "summary.txt")!.data.toString("utf8")).toContain("It wasn't found among the saved price checks.");
  });
});
