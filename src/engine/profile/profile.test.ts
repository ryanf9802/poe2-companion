import { describe, expect, it } from "vitest";
import {
  applyLogEvents,
  createProfile,
  deserialize,
  emptyProfile,
  notMyCharacter,
  parseLogLine,
  parseLogText,
  profileSummary,
  serialize,
  storedVersion,
} from "./index";

const LOG = `2026/12/14 19:20:01 100 abc [INFO Client 1] : You have entered Clearfell.
2026/12/14 19:23:45 200 abc [INFO Client 1] : Bob (Mercenary) is now level 11
2026/12/14 19:30:00 300 abc [INFO Client 1] Connecting to instance server at 1.2.3.4
2026/12/14 19:31:10 400 abc [INFO Client 1] : Bob (Mercenary) is now level 12
garbage line (with parens) is now level x`;

describe("log parsing", () => {
  it("reads level lines with name, class and time", () => {
    const e = parseLogLine("2026/12/14 19:23:45 200 abc [INFO Client 1] : Bob (Mercenary) is now level 11");
    expect(e).toMatchObject({ type: "level", name: "Bob", className: "Mercenary", level: 11 });
    expect(e).toHaveProperty("at", new Date(2026, 11, 14, 19, 23, 45).getTime());
  });
  it("ignores other lines and handles CRLF", () => {
    expect(parseLogLine("2026/12/14 19:20:01 100 abc [INFO Client 1] : You have entered Clearfell.")).toBeUndefined();
    expect(parseLogText(LOG.replace(/\n/g, "\r\n"))).toHaveLength(2);
  });
  it("keeps names with spaces", () => {
    expect(parseLogLine("x [INFO Client 1] : Some Name (Witchhunter) is now level 40")).toMatchObject({ name: "Some Name", className: "Witchhunter", level: 40 });
  });
  it("rejects absurd levels", () => {
    expect(parseLogLine("x [INFO Client 1] : A (B) is now level 0")).toBeUndefined();
  });
});

describe("profile from the log", () => {
  it("creates and levels a profile", () => {
    const p = applyLogEvents(undefined, parseLogText(LOG))!;
    expect(p.character).toMatchObject({ name: "Bob", className: "Mercenary", level: 12 });
  });
  const at = (t: string, text: string) => `2026/12/14 ${t} 1 abc [INFO Client 1] : ${text}`;
  const PARTY = [
    at("20:00:00", "Friend has joined the area."),
    at("20:01:00", "Friend (Shaman) is now level 58"),
    at("20:02:00", "Nadoros (Master at Arms) is now level 58"),
    at("20:03:00", "Friend (Shaman) is now level 59"),
    at("20:04:00", "Nadoros (Master at Arms) is now level 59"),
    at("20:05:00", "Friend (Shaman) is now level 60"),
    at("20:06:00", "Stranger (Witch) is now level 62"),
  ].join("\n");
  it("picks the player, not a party member or a stranger in town", () => {
    expect(applyLogEvents(undefined, parseLogText(PARTY))?.character).toMatchObject({ name: "Nadoros", className: "Master at Arms", level: 59 });
  });
  it("keeps the character when others level up and when the log is read again after a restart", () => {
    let p = applyLogEvents(undefined, parseLogText(PARTY))!;
    p = applyLogEvents(deserialize(serialize(p)), parseLogText(PARTY))!;
    p = applyLogEvents(p, parseLogText(at("21:00:00", "Friend (Shaman) is now level 61")))!;
    p = applyLogEvents(p, parseLogText(at("21:01:00", "Stranger (Witch) is now level 63")))!;
    expect(p.character?.name).toBe("Nadoros");
  });
  it("drops a character that turns out to be someone else", () => {
    const p = createProfile("Friend", "Shaman", 60);
    const q = applyLogEvents(p, parseLogText(at("20:00:00", "Friend has left the area.")))!;
    expect(q.character).toBeUndefined();
  });
  it("parks the character when the player switches, and takes it back", () => {
    const p = createProfile("Bob", "Mercenary", 12);
    const alt = applyLogEvents(p, parseLogText([at("20:00:00", "Alice (Witch) is now level 2"), at("20:05:00", "Alice (Witch) is now level 3")].join("\n")))!;
    expect(alt.character?.name).toBe("Alice");
    expect(alt.parked.Bob?.character.name).toBe("Bob");
    const back = applyLogEvents(deserialize(serialize(alt)), parseLogText(at("21:00:00", "Bob (Mercenary) is now level 13")))!;
    expect(back.character).toMatchObject({ name: "Bob", level: 13 });
    expect(back.parked.Alice?.character.name).toBe("Alice");
  });
  it("finds the right character after \"not me\"", () => {
    const wrong = applyLogEvents(undefined, parseLogText(LOG))!;
    const q = applyLogEvents(notMyCharacter(wrong), parseLogText(`${LOG}\n${PARTY}`))!;
    expect(q.character?.name).toBe("Nadoros");
  });
  it("never lowers the level of the same character", () => {
    const p = applyLogEvents(createProfile("Bob", "Mercenary", 12), parseLogText("x [INFO Client 1] : Bob (Mercenary) is now level 5"))!;
    expect(p.character?.level).toBe(12);
  });
});

describe("storage", () => {
  const p = createProfile("Bob", "Mercenary", 12, 5);
  it("round-trips", () => {
    const text = serialize(p);
    expect(JSON.parse(text).schemaVersion).toBe(6);
    expect(JSON.parse(text).gear).toBeUndefined();
    expect(JSON.parse(text).build).toBeUndefined();
    const back = deserialize(text)!;
    expect(back.character?.levelAt).toBe(5);
  });
  it("rejects corrupt, unknown-version and malformed data", () => {
    expect(deserialize("{nope")).toBeUndefined();
    expect(deserialize("null")).toBeUndefined();
    expect(deserialize(JSON.stringify({ schemaVersion: 99 }))).toBeUndefined();
  });
  it("reads the version a file was written with", () => {
    expect(storedVersion(JSON.stringify({ schemaVersion: 4 }))).toBe(4);
    expect(storedVersion("{nope")).toBeUndefined();
    expect(storedVersion("null")).toBeUndefined();
  });
  it("migrates a v4 file: gear, skills and the build line are dropped, the character, parked characters and log position stay", () => {
    const v4 = JSON.stringify({
      schemaVersion: 4,
      build: "Duelist",
      character: { name: "Bob", className: "Mercenary", level: 12, levelAt: 5 },
      damageTags: ["lightning"],
      defenceTags: ["armour"],
      skills: [{ raw: "Item Class: Skill Gems", syncedAt: 1, supports: [] }],
      gear: { ring1: { raw: "x", syncedAt: 1 } },
      parked: { Alice: { character: { name: "Alice", className: "Witch", level: 30 }, build: "Minions", gear: { helmet: { raw: "y", syncedAt: 1 } }, skills: [] } },
      others: ["Friend"],
      candidate: { name: "Zed", count: 1 },
      logAt: 99,
    });
    const back = deserialize(v4)!;
    expect(back.schemaVersion).toBe(6);
    expect(back.character).toMatchObject({ name: "Bob", level: 12, levelAt: 5 });
    expect(back.parked.Alice).toEqual({ character: { name: "Alice", className: "Witch", level: 30 } });
    expect(back.others).toEqual(["Friend"]);
    expect(back.candidate).toEqual({ name: "Zed", count: 1 });
    expect(back.logAt).toBe(99);
    const text = serialize(back);
    for (const gone of ["gear", "skills", "damageTags", "defenceTags", "build"]) expect(JSON.parse(text)).not.toHaveProperty(gone);
    expect(JSON.parse(text).parked.Alice).not.toHaveProperty("gear");
    expect(JSON.parse(text).parked.Alice).not.toHaveProperty("build");
  });
});

describe("profileSummary", () => {
  it("has the character, and nothing about gear or a build", () => {
    const text = profileSummary(createProfile("Bob", "Mercenary", 12));
    expect(text).toBe("Character: Bob, level 12 Mercenary");
    expect(text).not.toMatch(/gear|build/i);
  });
  it("is empty with nothing known", () => {
    expect(profileSummary(emptyProfile())).toBe("");
  });
});

describe("older files", () => {
  it("migrates older files: the unreliable character goes, the build line goes (it is in memory now)", () => {
    const v2 = JSON.stringify({ schemaVersion: 2, build: "Duelist", character: { name: "Friend", className: "Shaman", level: 60 }, damageTags: [], defenceTags: [], skills: [], gear: {} });
    const old = deserialize(v2)!;
    expect(old.schemaVersion).toBe(6);
    expect(old.character).toBeUndefined();
    expect(old).not.toHaveProperty("build");
  });
  it("migrates a v5 file by dropping the build line, here and on parked characters", () => {
    const v5 = JSON.stringify({ schemaVersion: 5, build: "Duelist", character: { name: "Bob", className: "Mercenary", level: 3 }, parked: { Al: { character: { name: "Al", className: "Witch", level: 9 }, build: "Minions" } }, others: [] });
    const back = deserialize(v5)!;
    expect(back.schemaVersion).toBe(6);
    expect(back).not.toHaveProperty("build");
    expect(back.parked.Al).toEqual({ character: { name: "Al", className: "Witch", level: 9 } });
  });
});
