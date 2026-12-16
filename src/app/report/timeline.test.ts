import { describe, expect, it } from "vitest";
import { renderTimeline } from "./timeline";
import { createZip, readZip } from "./zip";

const ev = (t: string, event: string, data: object = {}) => JSON.stringify({ t: `2026-12-14T${t}.000Z`, event, ...data });
const log = [
  ev("10:00:00", "start", { version: "0.1.0", windows: "Windows 11" }),
  ev("10:01:00", "ask", { question: "does efficiency 2 work", item: null }),
  ev("10:01:01", "wiki", { pages: ["Efficiency II"], gameData: [], notes: "skipped" }),
  ev("10:01:02", "lookup", { tool: "wiki", ok: true }),
  ev("10:01:05", "answer", { ms: 4100, chars: 300 }),
  ev("10:02:00", "ask", { question: "second" }),
  ev("10:02:03", "askFailed", { ms: 3000, error: "401 bad key", status: 401, type: "authentication_error" }),
  ev("10:03:00", "captureEmpty", { ms: 190, gameActive: true }),
  "this line is not json",
  ev("10:04:00", "someEventFromTheFuture", { x: 1 }),
  '{"t":"2026-12-14T10:05:00.000Z","event":"cut',
].join("\n");
const zip = (extra: { name: string; data: Buffer }[] = []) =>
  readZip(createZip([{ name: "summary.txt", data: Buffer.from("poe2c problem report\r\nVersion: 0.1.0") }, { name: "logs/poe2c-2026-12-14.log", data: Buffer.from(log) }, ...extra]));

describe("timeline", () => {
  it("shows per question what was asked, looked up and how it ended", () => {
    const text = renderTimeline(zip());
    expect(text).toMatch(/QUESTION: does efficiency 2 work/);
    expect(text).toMatch(/wiki pages \[Efficiency II\]/);
    expect(text).toMatch(/answered in 4100 ms/);
    expect(text).toMatch(/FAILED after 3000 ms: .*status=401/);
    expect(text).toMatch(/captureEmpty/);
    expect(text).toMatch(/Version: 0.1.0/);
  });
  it("tolerates bad lines, unknown events and a missing summary", () => {
    const only = readZip(createZip([{ name: "logs/poe2c-2026-12-14.log", data: Buffer.from(log) }]));
    const text = renderTimeline(only);
    expect(text).toMatch(/summary.txt is missing/);
    expect(text).toMatch(/QUESTION/);
  });
  it("tolerates a report with no logs, a damaged zip and a bad history file", () => {
    expect(renderTimeline(readZip(createZip([])))).toMatch(/no log events/);
    expect(renderTimeline(readZip(Buffer.from("garbage")))).toMatch(/Trouble reading/);
    expect(renderTimeline(zip([{ name: "history.json", data: Buffer.from("{not json") }]))).toMatch(/history.json couldn't be read/);
  });
  it("shows the reported answer, or says it probably ended in an error", () => {
    const h = (turn: number | undefined) => ({ name: "history.json", data: Buffer.from(JSON.stringify({ reported: { thread: "t", turn, question: "q?" }, threads: [{ id: "t", turns: [{ q: "q?", a: "the answer" }] }] })) });
    expect(renderTimeline(zip([h(0)]))).toMatch(/A: the answer/);
    expect(renderTimeline(zip([h(undefined)]))).toMatch(/probably ended in an error/);
  });
});
