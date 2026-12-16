import { describe, expect, it } from "vitest";
import { areaById, minimalAreaLookup, setAreaLookup } from "./areas";
import { agoText, isPlaceQuestion, placeBlock, placeHint, placeLine, placeView } from "./describe";
import { lineTime, parsePlaceLine, parsePlaceText } from "./parse";
import { PlaceTracker } from "./tracker";

/** A line as the file has it: the time, two more numbers, then the part the game wrote. */
const L = (time: string, rest: string): string => `2026/12/15 ${time} 1234567 abc ${rest}`;
const gen = (time: string, level: number, id: string): string => L(time, `[DEBUG Client 59020] Generating level ${level} area "${id}" with seed 12345`);
const scene = (time: string, name: string): string => L(time, `[INFO Client 59020] [SCENE] Set Source [${name}]`);
const loaded = (time: string, name: string): string => L(time, `[INFO Client 59020] [LOADING SCREEN] (${name}) Duration = 1.76036 seconds`);
const slain = (time: string, name: string): string => L(time, `[INFO Client 59020] : ${name} has been slain.`);
const START = L("01:00:00", "[INFO Client 59020] [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64");
const at = (h: number, m: number, s = 0): number => new Date(2026, 11, 15, h, m, s).getTime();

/** The sample from the real log (seeds removed). */
const REAL = [
  L("01:56:47", "[INFO Client 59020] [SCENE] Set Source [All That Remains]"),
  L("01:57:50", "[INFO Client 59020] [LOADING SCREEN] (All That Remains) Duration = 63.5559 seconds"),
  gen("01:59:11", 61, "G6_1"),
  scene("01:59:12", "(null)"),
  scene("01:59:12", "Corrupted Expanse"),
  loaded("01:59:13", "Corrupted Expanse"),
  gen("01:59:35", 64, "G6_town"),
].join("\n");

describe("parsing", () => {
  it("reads the id and level, the name that follows, and the loading screen", () => {
    expect(parsePlaceLine(gen("01:59:11", 61, "G6_1"))).toEqual({ type: "area", id: "G6_1", level: 61, at: at(1, 59, 11) });
    expect(parsePlaceLine(scene("01:59:12", "Corrupted Expanse"))).toEqual({ type: "scene", name: "Corrupted Expanse", at: at(1, 59, 12) });
    expect(parsePlaceLine(loaded("01:59:13", "Corrupted Expanse"))).toEqual({ type: "loaded", name: "Corrupted Expanse", at: at(1, 59, 13) });
    expect(parsePlaceLine(slain("02:00:00", "Nadoros"))).toEqual({ type: "death", name: "Nadoros", at: at(2, 0, 0) });
    expect(parsePlaceLine(START)).toEqual({ type: "session", at: at(1, 0, 0) });
  });

  it("skips the scene being torn down, lines it doesn't use and a level that can't be real", () => {
    expect(parsePlaceLine(scene("01:59:12", "(null)"))).toBeUndefined();
    expect(parsePlaceLine(L("01:59:12", "[INFO Client 1] Connecting to instance server at 1.2.3.4"))).toBeUndefined();
    expect(parsePlaceLine(gen("01:59:11", 0, "G6_1"))).toBeUndefined();
    expect(parsePlaceLine("Generating level 61 area")).toBeUndefined();
    expect(parsePlaceLine(L("01:59:11", "[INFO Client 1] : Nadoros (Master at Arms) is now level 12"))).toBeUndefined();
  });

  it("reads a line without a time, and CRLF text", () => {
    expect(parsePlaceLine('[DEBUG Client 1] Generating level 5 area "G1_3" with seed 1')).toEqual({ type: "area", id: "G1_3", level: 5 });
    expect(lineTime("no time here")).toBeUndefined();
    expect(parsePlaceText(`${gen("01:59:11", 61, "G6_1")}\r\n${scene("01:59:12", "Corrupted Expanse")}\r\n`)).toHaveLength(2);
  });
});

describe("the tracker", () => {
  const run = (...lines: string[]): PlaceTracker => {
    const t = new PlaceTracker();
    t.feedText(`${lines.join("\n")}\n`);
    return t;
  };

  it("follows the real sample: id and level from the generating line, the name a second later, town to zone to town", () => {
    const t = new PlaceTracker();
    t.feedText(`${REAL}\n`);
    expect(t.visits.map((v) => [v.id, v.level, v.name])).toEqual([
      ["G6_1", 61, "Corrupted Expanse"],
      ["G6_town", 64, undefined],
    ]);
    expect(t.current).toMatchObject({ id: "G6_town", level: 64, at: at(1, 59, 35) });
  });

  it("takes the next name for the move and ignores the act map opened later", () => {
    const t = run(START, gen("02:00:00", 61, "G6_1"), scene("02:00:00", "(null)"), scene("02:00:01", "Corrupted Expanse"), scene("02:05:00", "Act 5"), scene("02:05:30", "Act 6"));
    expect(t.current?.name).toBe("Corrupted Expanse");
    expect(t.visits).toHaveLength(1);
  });

  it("does not give a name that arrives long after the move to the area", () => {
    expect(run(START, gen("02:00:00", 61, "G6_1"), scene("02:30:00", "Act 5")).current?.name).toBeUndefined();
  });

  it("falls back to the loading screen when the scene line is missing", () => {
    expect(run(START, gen("02:00:00", 61, "G6_1"), loaded("02:00:02", "Corrupted Expanse")).current?.name).toBe("Corrupted Expanse");
  });

  it("a game starting clears everything, so an earlier session's area is never current", () => {
    const t = run(START, gen("02:00:00", 61, "G6_1"), scene("02:00:01", "Corrupted Expanse"), slain("02:01:00", "Nadoros"));
    expect(t.current?.id).toBe("G6_1");
    t.feedText(`${L("03:00:00", "[INFO Client 77] [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64")}\n`);
    expect(t.current).toBeUndefined();
    expect(t.visits).toEqual([]);
    expect(t.sessionAt).toBe(at(3, 0, 0));
  });

  it("quitting the game clears the area, and lines typed in chat are not the game's", () => {
    const closing = L("02:04:19", "[INFO Client 59020] Closing game gracefully");
    expect(run(START, gen("02:00:00", 61, "G6_1"), closing).current).toBeUndefined();
    const t = run(
      START,
      gen("02:00:00", 61, "G6_1"),
      L("02:01:00", '[INFO Client 59020] #Friend: Generating level 1 area "G1_1" with seed 1'),
      L("02:01:01", "[INFO Client 59020] $Friend: [SCENE] Set Source [Nowhere]"),
      L("02:01:02", "[INFO Client 59020] #Friend: Closing game gracefully"),
      L("02:01:03", "[INFO Client 59020] @From Friend: [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64"),
    );
    expect(t.visits).toHaveLength(1);
    expect(t.current).toMatchObject({ id: "G6_1", level: 61 });
    expect(t.current?.name).toBeUndefined();
  });

  it("only the last session in a log counts", () => {
    const t = run(START, gen("02:00:00", 61, "G6_1"), START, gen("04:00:00", 1, "G1_1"), scene("04:00:01", "The Riverbank"));
    expect(t.visits.map((v) => v.id)).toEqual(["G1_1"]);
  });

  it("is nowhere at character select until the next area", () => {
    const t = run(START, gen("02:00:00", 61, "G6_1"), gen("02:10:00", 1, "CharacterSelect"));
    expect(t.current?.id).toBe("CharacterSelect");
    expect(placeView(t.visits)).toBeUndefined();
    t.feedText(`${gen("02:11:00", 61, "G6_1")}\n`);
    expect(placeView(t.visits)?.id).toBe("G6_1");
  });

  it("counts deaths in the area where they happen, by name", () => {
    const t = run(START, gen("02:00:00", 61, "G6_1"), scene("02:00:01", "Corrupted Expanse"), slain("02:01:00", "Nadoros"), slain("02:02:00", "Friend"), slain("02:03:00", "Nadoros"), gen("02:04:00", 64, "G6_town"), slain("02:05:00", "Nadoros"));
    expect(t.visits[0]!.deaths).toEqual({ Nadoros: 2, Friend: 1 });
    expect(t.visits[1]!.deaths).toEqual({ Nadoros: 1 });
  });

  it("keeps a bounded list", () => {
    const t = new PlaceTracker();
    for (let i = 0; i < 200; i++) t.feedText(`${gen("02:00:00", 1 + (i % 90), `G1_${i}`)}\n`);
    expect(t.visits.length).toBeLessThanOrEqual(60);
    expect(t.current?.id).toBe("G1_199");
  });
});

describe("the area table", () => {
  it("knows an id's shape and nothing else, and is replaced by a real table", () => {
    expect(minimalAreaLookup("G6_1")).toEqual({ id: "G6_1", act: 6 });
    expect(minimalAreaLookup("G6_town")).toEqual({ id: "G6_town", act: 6, town: true });
    expect(minimalAreaLookup("G1_13_2")).toMatchObject({ act: 1 });
    expect(minimalAreaLookup("HideoutShipgraveyard")).toEqual({ id: "HideoutShipgraveyard", hideout: true });
    expect(minimalAreaLookup("G2_WorldMap")).toBeUndefined();
    expect(minimalAreaLookup("ZZ_unknown")).toBeUndefined();
    setAreaLookup((id) => (id === "G6_1" ? { id, name: "Corrupted Expanse", act: 6, level: 61, waypoint: true, bosses: [], connections: ["All That Remains", "Asala's Dream"] } : undefined));
    try {
      expect(areaById("G6_1")?.waypoint).toBe(true);
      expect(areaById("G6_town")).toMatchObject({ town: true }); // what the table lacks still comes from the stand-in
    } finally {
      setAreaLookup();
    }
    expect(areaById("G6_1")).toEqual({ id: "G6_1", act: 6 });
  });
});

describe("the line the model gets", () => {
  const now = at(2, 4, 0);
  const visits = (...lines: string[]) => {
    const t = new PlaceTracker();
    t.feedText(`${lines.join("\n")}\n`);
    return t.visits;
  };

  it("names the area, act, level and how long ago, then where they were before", () => {
    const v = placeView(visits(START, gen("01:50:00", 64, "G6_town"), scene("01:50:01", "All That Remains"), gen("02:00:00", 61, "G6_1"), scene("02:00:01", "Corrupted Expanse")))!;
    expect(placeLine(v, now)).toBe("The player is in Corrupted Expanse (Act 6, area level 61), entered 4 min ago. Before that: All That Remains (town).");
  });

  it("lists up to three earlier areas without repeats, and never the character select", () => {
    const v = placeView(visits(START, gen("01:00:10", 1, "G1_1"), scene("01:00:11", "The Riverbank"), gen("01:10:00", 15, "G1_town"), scene("01:10:01", "Clearfell Encampment"), gen("01:20:00", 2, "G1_2"), scene("01:20:01", "Clearfell"), gen("01:30:00", 1, "CharacterSelect"), gen("01:31:00", 3, "G1_3"), scene("01:31:01", "Mud Burrow"), gen("01:40:00", 3, "G1_3")))!;
    expect(v.before.map((b) => b.name)).toEqual(["Clearfell", "Clearfell Encampment", "The Riverbank"]);
    expect(placeLine(v, now)).toContain("Before that: Clearfell, and earlier Clearfell Encampment (town), The Riverbank.");
  });

  it("with an unknown id it uses the log's name and level, and says so when there is no name", () => {
    expect(placeLine(placeView(visits(START, gen("02:03:00", 68, "ZZ_unknown"), scene("02:03:01", "Sunken Hollow")))!, now)).toBe("The player is in Sunken Hollow (area level 68), entered 1 min ago.");
    expect(placeLine(placeView(visits(START, gen("02:03:30", 68, "ZZ_unknown")))!, now)).toBe("The player is in an unnamed area, id ZZ_unknown (area level 68), entered less than a minute ago.");
  });

  it("counts only the player's own deaths, in any visit of that area", () => {
    const vs = visits(START, gen("02:00:00", 61, "G6_1"), slain("02:01:00", "Nadoros"), slain("02:01:30", "Friend"), gen("02:02:00", 64, "G6_town"), gen("02:03:00", 61, "G6_1"), slain("02:03:30", "Nadoros"));
    expect(placeLine(placeView(vs, { playerName: "Nadoros" })!, now)).toContain("The player has died 2 times here this session.");
    expect(placeLine(placeView(vs, { playerName: "Friend" })!, now)).toContain("died once");
    expect(placeLine(placeView(vs)!, now)).not.toContain("died");
  });

  it("uses what a real area table adds: waypoint, bosses, exits, also from a town", () => {
    const lookup = (id: string) => (id === "G1_2" ? { id, name: "Clearfell", act: 1, waypoint: true, bosses: ["Beira of the Rotten Pack"], connections: ["Clearfell Encampment", "Mud Burrow", "The Grelwood"] } : id === "G1_town" ? { id, name: "Clearfell Encampment", act: 1, town: true, connections: ["a", "b"] } : undefined);
    const line = placeLine(placeView(visits(START, gen("02:00:00", 2, "G1_2")), { lookup })!, now);
    expect(line).toBe("The player is in Clearfell (Act 1, area level 2), entered 4 min ago. There is a waypoint here. Bosses here: Beira of the Rotten Pack. Connects to: Clearfell Encampment, Mud Burrow, The Grelwood.");
    expect(placeLine(placeView(visits(START, gen("02:00:00", 15, "G1_town")), { lookup })!, now)).toContain("Connects to: ");
  });

  it("wraps it with how to use it, and says nothing about opening with the location", () => {
    const text = placeBlock("The player is in X.");
    expect(text).toMatch(/^<place>\nThe player is in X\.\n.*ignore it for everything else.*Never open an answer with where the player is.*\n<\/place>$/);
  });

  it("says how long ago, even for a clock that went backwards", () => {
    expect(agoText(-5000)).toBe("less than a minute ago");
    expect(agoText(4 * 60_000)).toBe("4 min ago");
    expect(agoText(65 * 60_000)).toBe("1 h 5 min ago");
    expect(agoText(3 * 3600_000)).toBe("3 h ago");
    expect(agoText(50 * 3600_000)).toBe("2 d ago");
  });
});

describe("the first search", () => {
  const view = { id: "G6_1", name: "Corrupted Expanse", level: 61, before: [], deaths: 0 };

  it("adds the area's name for questions about the place or the way ahead", () => {
    for (const q of ["where do I go next", "Where should I go now?", "who's the boss here", "who is the boss of this area?", "is there a hidden room here", "what's next", "what level is this area", "how do I get out of here", "i'm stuck, can't find the exit", "where is the waypoint", "what drops here", "which way is the exit", "what do I do now", "what pois are here", "what's here", "any side objectives?", "did I miss anything here"]) {
      expect(placeHint(q, view), q).toEqual(["Corrupted Expanse"]);
    }
  });

  it("leaves unrelated questions alone", () => {
    for (const q of ["what does Spirit do", "is this sword better than mine", "what's next upgrade for this ring", "where can I buy exalted orbs", "how do I get more spirit", "what is the best support for lightning arrow", "how much is a divine worth", "does evasion help when I parry", "what's my dps", "which skill should I level next", "where do I find a good ring for my build"]) {
      expect(placeHint(q, view), q).toEqual([]);
      expect(isPlaceQuestion(q), q).toBe(false);
    }
  });

  it("does nothing when the question names something itself, or the area has no name", () => {
    expect(placeHint("where do I go after the Grelwood", view)).toEqual([]);
    expect(placeHint("who is the boss of Vastiri Outskirts", view)).toEqual([]);
    expect(placeHint("who's the boss here", { ...view, name: undefined })).toEqual([]);
    expect(placeHint("who's the boss here", undefined)).toEqual([]);
  });
});
