import { appendFile, mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { currentPlace, feedPlace, forgetPlaces } from "./place";
import { LogTail } from "./logTail";

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "logtail-"));
  file = path.join(dir, "Client.txt");
  forgetPlaces();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const L = (time: string, rest: string): string => `2026/12/15 ${time} 1234567 abc ${rest}\n`;
const gen = (time: string, level: number, id: string): string => L(time, `[DEBUG Client 1] Generating level ${level} area "${id}" with seed 1`);
const scene = (time: string, name: string): string => L(time, `[INFO Client 1] [SCENE] Set Source [${name}]`);
const START = (time: string): string => L(time, "[INFO Client 1] [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64");
const move = (time: string, level: number, id: string, name: string): string => gen(time, level, id) + scene(time, "(null)") + scene(time, name);

describe("reading a growing log", () => {
  it("reads the tail the first time and then only what was appended", async () => {
    await writeFile(file, "one\ntwo\n");
    const tail = new LogTail();
    expect(await tail.read(file)).toEqual({ text: "one\ntwo\n", reset: true });
    expect(await tail.read(file)).toEqual({ text: "", reset: false });
    await appendFile(file, "three\n");
    expect(await tail.read(file)).toEqual({ text: "three\n", reset: false });
  });

  it("holds back a half-written last line until it is finished", async () => {
    await writeFile(file, "one\ntw");
    const tail = new LogTail();
    expect((await tail.read(file))?.text).toBe("one\n");
    expect((await tail.read(file))?.text).toBe("");
    await appendFile(file, "o\nthr");
    expect((await tail.read(file))?.text).toBe("two\n");
    await appendFile(file, "ee\n");
    expect((await tail.read(file))?.text).toBe("three\n");
  });

  it("starts the first read at a whole line when the file is bigger than the window", async () => {
    await writeFile(file, `${"a".repeat(30)}\n${"b".repeat(30)}\n${"c".repeat(30)}\n`);
    const tail = new LogTail(50);
    const r = await tail.read(file);
    expect(r?.reset).toBe(true);
    expect(r?.text).toBe(`${"c".repeat(30)}\n`);
  });

  it("notices a log that was truncated", async () => {
    await writeFile(file, "aaaa\nbbbb\ncccc\n");
    const tail = new LogTail();
    await tail.read(file);
    await truncate(file, 0);
    await appendFile(file, "dd\n");
    expect(await tail.read(file)).toEqual({ text: "dd\n", reset: true });
  });

  it("notices a log that was replaced by one that has already grown past our place", async () => {
    await writeFile(file, "first session line 1\nfirst session line 2\n");
    const tail = new LogTail();
    await tail.read(file);
    await writeFile(file, `second session, longer than the old file: ${"x".repeat(100)}\nand another\n`);
    const r = await tail.read(file);
    expect(r?.reset).toBe(true);
    expect(r?.text).toContain("second session");
  });

  it("starts over when it fell further behind than the window", async () => {
    await writeFile(file, "a\n");
    const tail = new LogTail(40);
    await tail.read(file);
    await appendFile(file, `${"x".repeat(30)}\n${"y".repeat(30)}\n`);
    const r = await tail.read(file);
    expect(r?.reset).toBe(true);
    expect(r?.text).toBe(`${"y".repeat(30)}\n`);
  });

  it("reads lines before a place, whole", async () => {
    await writeFile(file, "line one\nline two\nline three\n");
    const tail = new LogTail();
    expect(await tail.readBefore(file, 18, 12)).toEqual({ text: "line two\n", start: 9 });
    expect((await tail.readBefore(file, 18, 100)).text).toBe("line one\nline two\n");
  });
});

describe("where the player is, read from the log", () => {
  const press = async (tail: LogTail): Promise<ReturnType<typeof currentPlace>> => {
    const r = await tail.read(file);
    if (r) await feedPlace(r, tail, file);
    return currentPlace("Nadoros");
  };

  it("follows the player as the log grows", async () => {
    await writeFile(file, START("01:00:00") + move("01:01:00", 64, "G6_town", "All That Remains"));
    const tail = new LogTail();
    expect((await press(tail))?.name).toBe("All That Remains");
    await appendFile(file, move("01:05:00", 61, "G6_1", "Corrupted Expanse"));
    const v = await press(tail);
    expect(v).toMatchObject({ id: "G6_1", name: "Corrupted Expanse", level: 61 });
    expect(v?.before.map((b) => b.name)).toEqual(["All That Remains"]);
  });

  it("is right after a restart: the tail of the log is enough, and a session that began before the window is looked for", async () => {
    let text = START("01:00:00") + move("01:01:00", 64, "G6_town", "All That Remains") + move("01:02:00", 61, "G6_1", "Corrupted Expanse");
    for (let i = 0; i < 40; i++) text += L("01:03:00", "[INFO Client 1] Some other line the game wrote, long enough to fill the window");
    await writeFile(file, text);
    const small = new LogTail(600); // the window doesn't reach the moves
    const v = await press(small);
    expect(v).toMatchObject({ id: "G6_1", name: "Corrupted Expanse" });
    expect(v?.before.map((b) => b.name)).toEqual(["All That Remains"]);
  });

  it("is nowhere for a new game session that hasn't entered an area yet, even though the log has an older one", async () => {
    await writeFile(file, START("01:00:00") + move("01:01:00", 61, "G6_1", "Corrupted Expanse"));
    expect((await press(new LogTail()))?.name).toBe("Corrupted Expanse");
    await appendFile(file, START("09:00:00"));
    const tail = new LogTail();
    forgetPlaces();
    expect(await press(tail)).toBeUndefined(); // restarted app, new session
    await appendFile(file, move("09:01:00", 1, "G1_1", "The Riverbank"));
    expect((await press(tail))?.name).toBe("The Riverbank");
  });

  it("drops the old session when the game starts while the app is running", async () => {
    await writeFile(file, START("01:00:00") + move("01:01:00", 61, "G6_1", "Corrupted Expanse"));
    const tail = new LogTail();
    expect((await press(tail))?.id).toBe("G6_1");
    await appendFile(file, START("09:00:00"));
    expect(await press(tail)).toBeUndefined();
  });

  it("rebuilds from a rotated log, and a half-written line doesn't break it", async () => {
    await writeFile(file, START("01:00:00") + move("01:01:00", 61, "G6_1", "Corrupted Expanse"));
    const tail = new LogTail();
    await press(tail);
    await writeFile(file, START("10:00:00") + move("10:01:00", 3, "G1_3", "Mud Burrow") + gen("10:02:00", 4, "G1_4").slice(0, 40));
    expect((await press(tail))?.name).toBe("Mud Burrow");
    await appendFile(file, `${gen("10:02:00", 4, "G1_4").slice(40)}${scene("10:02:01", "The Grelwood")}`);
    expect((await press(tail))).toMatchObject({ id: "G1_4", name: "The Grelwood" });
  });
});
