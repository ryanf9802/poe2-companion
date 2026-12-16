import { describe, expect, it } from "vitest";
import {
  applyLogEvents,
  createProfile,
  deserialize,
  emptyProfile,
  looksLikeBuildStatement,
  notMyCharacter,
  parseLogLine,
  parseLogText,
  profileSummary,
  serialize,
  setBuild,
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
  it("keeps the build when others level up and when the log is read again after a restart", () => {
    let p = setBuild(applyLogEvents(undefined, parseLogText(PARTY))!, "Duelist");
    p = applyLogEvents(deserialize(serialize(p)), parseLogText(PARTY))!;
    p = applyLogEvents(p, parseLogText(at("21:00:00", "Friend (Shaman) is now level 61")))!;
    p = applyLogEvents(p, parseLogText(at("21:01:00", "Stranger (Witch) is now level 63")))!;
    expect(p.character?.name).toBe("Nadoros");
    expect(p.build).toBe("Duelist");
  });
  it("drops a character that turns out to be someone else, but not the build", () => {
    const p = setBuild(createProfile("Friend", "Shaman", 60), "Duelist");
    const q = applyLogEvents(p, parseLogText(at("20:00:00", "Friend has left the area.")))!;
    expect(q.character).toBeUndefined();
    expect(q.build).toBe("Duelist");
  });
  it("parks the build when the player switches character, and brings it back", () => {
    const p = setBuild(createProfile("Bob", "Mercenary", 12), "Crossbows");
    const alt = applyLogEvents(p, parseLogText([at("20:00:00", "Alice (Witch) is now level 2"), at("20:05:00", "Alice (Witch) is now level 3")].join("\n")))!;
    expect(alt.character?.name).toBe("Alice");
    expect(alt.build).toBeUndefined();
    expect(alt.parked.Bob?.build).toBe("Crossbows");
    const back = applyLogEvents(deserialize(serialize(alt)), parseLogText(at("21:00:00", "Bob (Mercenary) is now level 13")))!;
    expect(back.character).toMatchObject({ name: "Bob", level: 13 });
    expect(back.build).toBe("Crossbows");
    expect(back.parked.Alice?.character.name).toBe("Alice");
  });
  it("finds the right character after \"not me\"", () => {
    const wrong = setBuild(applyLogEvents(undefined, parseLogText(LOG))!, "Duelist");
    const q = applyLogEvents(notMyCharacter(wrong), parseLogText(`${LOG}\n${PARTY}`))!;
    expect(q.character?.name).toBe("Nadoros");
    expect(q.build).toBe("Duelist");
  });
  it("never lowers the level of the same character", () => {
    const p = applyLogEvents(createProfile("Bob", "Mercenary", 12), parseLogText("x [INFO Client 1] : Bob (Mercenary) is now level 5"))!;
    expect(p.character?.level).toBe(12);
  });
});

describe("storage", () => {
  const p = setBuild(createProfile("Bob", "Mercenary", 12, 5), "Duelist");
  it("round-trips", () => {
    const text = serialize(p);
    expect(JSON.parse(text).schemaVersion).toBe(5);
    expect(JSON.parse(text).gear).toBeUndefined();
    const back = deserialize(text)!;
    expect(back.build).toBe("Duelist");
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
  it("migrates a v4 file: gear and skills are dropped, the character, parked characters, build and log position stay", () => {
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
    expect(back.schemaVersion).toBe(5);
    expect(back.build).toBe("Duelist");
    expect(back.character).toMatchObject({ name: "Bob", level: 12, levelAt: 5 });
    expect(back.parked.Alice).toEqual({ character: { name: "Alice", className: "Witch", level: 30 }, build: "Minions" });
    expect(back.others).toEqual(["Friend"]);
    expect(back.candidate).toEqual({ name: "Zed", count: 1 });
    expect(back.logAt).toBe(99);
    const text = serialize(back);
    for (const gone of ["gear", "skills", "damageTags", "defenceTags"]) expect(JSON.parse(text)).not.toHaveProperty(gone);
    expect(JSON.parse(text).parked.Alice).not.toHaveProperty("gear");
  });
});

describe("profileSummary", () => {
  it("has the build and the character, and nothing about gear", () => {
    const text = profileSummary(setBuild(createProfile("Bob", "Mercenary", 12), "Crossbow ammo build"));
    expect(text).toBe("Build: Crossbow ammo build\nCharacter: Bob, level 12 Mercenary");
    expect(text).not.toMatch(/gear/i);
  });
  it("is empty with nothing known", () => {
    expect(profileSummary(emptyProfile())).toBe("");
  });
});

describe("build description", () => {
  it("sets, collapses whitespace, caps length and clears", () => {
    const p = setBuild(undefined, "  Armour/evasion   Duelist,\n physical melee ");
    expect(p.build).toBe("Armour/evasion Duelist, physical melee");
    expect(p.character).toBeUndefined();
    expect(setBuild(p, "x".repeat(500)).build).toHaveLength(200);
    expect(setBuild(p, "   ").build).toBeUndefined();
  });
  it("leads the summary even with no character", () => {
    expect(profileSummary(setBuild(undefined, "Duelist, melee"))).toBe("Build: Duelist, melee");
  });
  it("is adopted by the first character", () => {
    const adopted = applyLogEvents(setBuild(undefined, "Duelist"), parseLogText(LOG))!;
    expect(adopted.character?.name).toBe("Bob");
    expect(adopted.build).toBe("Duelist");
  });
  it("round-trips, and migrates older files: the build stays, the unreliable character goes", () => {
    const back = deserialize(serialize(setBuild(createProfile("Bob", "Mercenary", 3), "Duelist")))!;
    expect(back.build).toBe("Duelist");
    const v2 = JSON.stringify({ schemaVersion: 2, build: "Duelist", character: { name: "Friend", className: "Shaman", level: 60 }, damageTags: [], defenceTags: [], skills: [], gear: {} });
    const old = deserialize(v2)!;
    expect(old.schemaVersion).toBe(5);
    expect(old.character).toBeUndefined();
    expect(old.build).toBe("Duelist");
  });
  it("round-trips a profile with no character", () => {
    const back = deserialize(serialize(setBuild(undefined, "Duelist")))!;
    expect(back.character).toBeUndefined();
    expect(back.build).toBe("Duelist");
  });
  it("spots questions that state a build", () => {
    expect(looksLikeBuildStatement("I'm a Witchhunter using crossbows, is this ring good?")).toBe(true);
    expect(looksLikeBuildStatement("How does armour work?")).toBe(false);
    expect(looksLikeBuildStatement("What does the witch ascendancy do?")).toBe(false);
  });
});
