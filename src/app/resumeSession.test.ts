import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveSession, takeSession } from "./resumeSession";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(path.join(tmpdir(), "resume-"))));
afterEach(async () => rm(dir, { recursive: true, force: true }));

describe("resume session", () => {
  it("brings the thread and the unsent text back once", async () => {
    await saveSession(dir, { threadId: "t1", text: "is this ring any good" });
    expect(await takeSession(dir, (id) => id === "t1")).toEqual({ threadId: "t1", text: "is this ring any good" });
    expect(await takeSession(dir, () => true)).toBeUndefined();
    expect(await readdir(dir)).toEqual([]);
  });
  it("drops a thread that history no longer has, keeping the text", async () => {
    await saveSession(dir, { threadId: "gone", text: "hello" });
    expect(await takeSession(dir, () => false)).toEqual({ text: "hello" });
  });
  it("writes nothing when there is nothing to keep", async () => {
    await saveSession(dir, { text: "" });
    expect(await readdir(dir)).toEqual([]);
  });
  it("ignores a damaged file", async () => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(dir, "resume.json"), "{nope");
    expect(await takeSession(dir, () => true)).toBeUndefined();
  });
});
