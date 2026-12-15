import { describe, expect, it } from "vitest";
import { fakeSkill, GEM_BLOODIED_BLADE, GEM_HERALD_OF_BLOOD, GEM_SUPPORT_EFFICIENCY_II, GEM_SUPPORT_ODD_CLASS, GEM_UNEXPECTED } from "../gem/fixtures";
import { parseGem } from "../gem/parse";
import { MAGIC_RING } from "../item/fixtures";
import {
  aimAt,
  addSupport,
  applyLogEvents,
  createProfile,
  deserialize,
  emptyProfile,
  findSkill,
  gemPeek,
  newRecordSession,
  parseLogText,
  profileSummary,
  recordCopy,
  recordingSummary,
  recordSupportName,
  removeSkill,
  removeSupport,
  saveSkill,
  serialize,
  setSlot,
  skillRows,
  undoRecord,
  type Profile,
  type RecordSession,
} from "./index";

const NOW = Date.UTC(2026, 12 - 1, 15, 12, 0, 0);
const DAY = 86_400_000;

/** Run presses in order, failing the test on a refusal. */
function press(profile: Profile, session: RecordSession, ...copies: string[]): { profile: Profile; session: RecordSession } {
  let p = profile;
  let s = session;
  for (const raw of copies) {
    const r = recordCopy(p, s, raw, NOW);
    if (!r.ok) throw new Error(r.message);
    p = r.profile;
    s = r.session;
  }
  return { profile: p, session: s };
}
const names = (p: Profile, skill: string): string[] => findSkill(p, skill)!.supports.map((s) => s.name);

describe("recording skills", () => {
  it("adds a skill, then the supports go to it, in the order pressed", () => {
    let r = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE);
    expect(r.profile.skills.map((s) => s.gem.gem.name)).toEqual(["Bloodied Blade"]);
    const a = recordSupportName(r.profile, r.session, "Efficiency II", NOW);
    expect(a.ok && a.label).toBe("a support for Bloodied Blade");
    r = press(r.profile, r.session, GEM_SUPPORT_ODD_CLASS);
    r = press(r.profile, r.session, GEM_BLOODIED_BLADE);
    expect(names(r.profile, "Bloodied Blade")).toEqual(["Bleed I"]);
  });
  it("a support with no skill recorded yet asks for the skill first", () => {
    const r = recordCopy(emptyProfile(), newRecordSession(), GEM_SUPPORT_EFFICIENCY_II, NOW);
    expect(r).toEqual({ ok: false, message: "Press on the skill first, then its supports." });
    expect(recordSupportName(emptyProfile(), newRecordSession(), "Bleed I", NOW)).toMatchObject({ ok: false, message: "Press on the skill first, then its supports." });
  });
  it("supports go to the skill recorded most recently", () => {
    let r = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE, GEM_HERALD_OF_BLOOD);
    const s = recordSupportName(r.profile, r.session, "Bleed I", NOW);
    if (!s.ok) throw new Error(s.message);
    expect(names(s.profile, "Herald of Blood")).toEqual(["Bleed I"]);
    expect(names(s.profile, "Bloodied Blade")).toEqual([]);
    r = { profile: s.profile, session: s.session };
    expect(r.session.target).toBe("herald of blood");
  });
  it("updating a skill keeps its supports and its place; recording supports again loses nothing while there is room", () => {
    const first = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II);
    const withMore = press(first.profile, first.session, GEM_SUPPORT_ODD_CLASS);
    const second = press(withMore.profile, newRecordSession(), GEM_HERALD_OF_BLOOD);
    expect(second.profile.skills.map((s) => s.gem.gem.name)).toEqual(["Bloodied Blade", "Herald of Blood"]);
    const updated = press(second.profile, newRecordSession(), GEM_BLOODIED_BLADE.replace("Level: 14", "Level: 16"));
    expect(updated.profile.skills[0]!.gem.gem.level).toBe(16);
    expect(names(updated.profile, "Bloodied Blade")).toEqual(["Efficiency II", "Bleed I"]);
    const again = recordSupportName(updated.profile, updated.session, "Rage II", NOW);
    if (!again.ok) throw new Error(again.message);
    expect(names(again.profile, "Bloodied Blade")).toEqual(["Efficiency II", "Bleed I", "Rage II"]);
    const next = recordSupportName(again.profile, again.session, "Bleed I", NOW);
    if (!next.ok) throw new Error(next.message);
    expect(names(next.profile, "Bloodied Blade")).toEqual(["Efficiency II", "Bleed I", "Rage II"]);
  });
  it("with full sockets, recording a skill again swaps every old support out; another tier takes its place at once", () => {
    const record = (from: { profile: Profile; session: ReturnType<typeof newRecordSession> }, list: string[]) => {
      let r = press(from.profile, from.session, GEM_HERALD_OF_BLOOD);
      for (const n of list) {
        const s = recordSupportName(r.profile, r.session, n, NOW);
        if (!s.ok) throw new Error(s.message);
        r = { profile: s.profile, session: s.session };
      }
      return r;
    };
    const old = record({ profile: emptyProfile(), session: newRecordSession() }, ["Bleed I", "Rage I", "Clarity I"]);
    expect(names(record({ profile: old.profile, session: newRecordSession() }, ["Precision I"]).profile, "Herald of Blood")).toEqual(["Rage I", "Clarity I", "Precision I"]);
    expect(names(record({ profile: old.profile, session: newRecordSession() }, ["Precision I", "Rage I", "Mysticism I"]).profile, "Herald of Blood")).toEqual(["Rage I", "Precision I", "Mysticism I"]);
    expect(names(record({ profile: old.profile, session: newRecordSession() }, ["Rage II"]).profile, "Herald of Blood")).toEqual(["Bleed I", "Rage II", "Clarity I"]);
  });
  it("a skill can be named by the player instead of pressed on", () => {
    const base = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE, GEM_HERALD_OF_BLOOD);
    const s = recordSupportName(base.profile, aimAt(newRecordSession(), base.profile, "Bloodied Blade"), "Bleed I", NOW);
    expect(s.ok && names(s.profile, "Bloodied Blade")).toEqual(["Bleed I"]);
    expect(aimAt(newRecordSession(), base.profile, "No Such Skill").target).toBeUndefined();
  });
  it("refuses a support that is already on the skill, but a new session may record it again", () => {
    const r = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II);
    const dup = recordCopy(r.profile, r.session, GEM_SUPPORT_EFFICIENCY_II, NOW);
    expect(dup).toEqual({ ok: false, message: "Efficiency II is already saved on Bloodied Blade." });
    const later = press(r.profile, newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II);
    expect(names(later.profile, "Bloodied Blade")).toEqual(["Efficiency II"]);
  });
  it("allows more supports than sockets, with a note", () => {
    let r = press(emptyProfile(), newRecordSession(), GEM_HERALD_OF_BLOOD);
    let note: string | undefined;
    for (const n of ["Bleed I", "Rage I", "Clarity I", "Precision I"]) {
      const s = recordSupportName(r.profile, r.session, n, NOW);
      if (!s.ok) throw new Error(s.message);
      note = s.note;
      r = { profile: s.profile, session: s.session };
    }
    expect(names(r.profile, "Herald of Blood")).toHaveLength(4);
    expect(note).toBe("Herald of Blood has 3 support sockets, and 4 supports are saved on it.");
  });
  it("tells gear and gems apart in one session, in any order", () => {
    const r = press(setSlot(emptyProfile(), "ring1", MAGIC_RING, NOW - DAY), newRecordSession(), MAGIC_RING, GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II);
    expect(r.session.filled).toEqual(["ring1"]);
    expect(recordingSummary(r.session)).toBe("Saved 1 item, 1 skill, 1 support");
    expect(recordingSummary(newRecordSession())).toBe("Nothing saved");
  });
  it("won't save a gem it can't place, and says what it saw", () => {
    const r = recordCopy(emptyProfile(), newRecordSession(), GEM_UNEXPECTED, NOW);
    expect(r).toMatchObject({ ok: false, unreadable: { itemClass: "Uncut Gems" } });
  });
});

describe("undo", () => {
  it("undoes a skill and a support", () => {
    const base = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II);
    const next = recordSupportName(base.profile, newRecordSession(), "x", NOW); // no target: refused
    expect(next.ok).toBe(false);
    const fresh = press(base.profile, newRecordSession(), GEM_BLOODIED_BLADE);
    const s = recordSupportName(fresh.profile, fresh.session, "Bleed I", NOW);
    if (!s.ok) throw new Error(s.message);
    expect(names(s.profile, "Bloodied Blade")).toEqual(["Efficiency II", "Bleed I"]);
    const u = undoRecord(s.session)!;
    expect(names(u.profile, "Bloodied Blade")).toEqual(["Efficiency II"]);
    expect(u.session.supportCount).toBe(0);
    expect(u.session.supported).toEqual([]);
    expect(u.session.target).toBe("bloodied blade");
    const again = recordSupportName(u.profile, u.session, "Bleed I", NOW);
    expect(again.ok && names(again.profile, "Bloodied Blade")).toEqual(["Efficiency II", "Bleed I"]);
  });
  it("undoes a new skill: gone, and no target", () => {
    const r = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE);
    const u = undoRecord(r.session)!;
    expect(u.profile.skills).toEqual([]);
    expect(u.session.target).toBeUndefined();
    expect(u.session.skills).toEqual([]);
    expect(undoRecord(u.session)).toBeUndefined();
  });
});

describe("editing outside recording", () => {
  it("saves, adds and removes", () => {
    let p = saveSkill(emptyProfile(), GEM_BLOODIED_BLADE, NOW).profile;
    p = addSupport(p, "bloodied blade", "Efficiency II", NOW);
    p = addSupport(p, "Bloodied Blade", "Bleed I", NOW);
    p = addSupport(p, "Bloodied Blade", "efficiency ii", NOW + 5);
    expect(names(p, "Bloodied Blade")).toEqual(["efficiency ii", "Bleed I"]);
    p = removeSupport(p, "Bloodied Blade", "Bleed I");
    expect(names(p, "Bloodied Blade")).toEqual(["efficiency ii"]);
    expect(removeSkill(p, "Bloodied Blade").skills).toEqual([]);
    expect(() => addSupport(p, "Nope", "x", NOW)).toThrow();
    expect(() => saveSkill(p, GEM_SUPPORT_EFFICIENCY_II, NOW)).toThrow(/support gem/);
  });
  it("the gem card knows what is saved", () => {
    let p = saveSkill(createProfile("Bob", "Mercenary", 12), GEM_BLOODIED_BLADE, NOW).profile;
    p = addSupport(p, "Bloodied Blade", "Bleed I", NOW);
    const skill = gemPeek(parseGem(GEM_BLOODIED_BLADE), p, NOW);
    expect(skill).toMatchObject({ name: "Bloodied Blade", kind: "skill", level: "14 (13 gem +1 bonus)", sockets: 4, owned: { supports: ["Bleed I"], free: 3, stale: false, sameAsSaved: true } });
    const herald = gemPeek(parseGem(GEM_HERALD_OF_BLOOD), p, NOW);
    expect(herald.owned).toBeUndefined();
    const support = gemPeek(parseGem(GEM_SUPPORT_ODD_CLASS), p, NOW);
    expect(support.targets).toEqual([{ name: "Bloodied Blade", has: true }]);
    expect(gemPeek(parseGem(GEM_SUPPORT_EFFICIENCY_II), p, NOW).targets).toEqual([{ name: "Bloodied Blade", has: false }]);
  });
  it("lists skills in order with their state", () => {
    const r = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II);
    const rows = skillRows(r.profile, r.session, NOW);
    expect(rows).toEqual([{ name: "Bloodied Blade", level: 14, quality: 5, sockets: 4, supports: ["Efficiency II"], state: "new", target: true, stale: false, age: "just now" }]);
  });
});

describe("storage and migration", () => {
  const built = (): Profile => {
    let p = createProfile("Bob", "Mercenary", 12);
    const r = press(p, newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II, GEM_HERALD_OF_BLOOD);
    p = addSupport(r.profile, "Herald of Blood", "Bleed I", NOW);
    return p;
  };
  it("stores the raw text and re-parses it on load", () => {
    const text = serialize(built());
    const stored = JSON.parse(text) as { schemaVersion: number; skills: Array<{ raw: string; gem?: unknown; supports: Array<{ name: string; raw?: string }> }> };
    expect(stored.schemaVersion).toBe(4);
    expect(stored.skills[0]!.gem).toBeUndefined();
    expect(stored.skills[0]!.raw).toContain("Bloodied Blade");
    expect(stored.skills[0]!.supports[0]).toMatchObject({ name: "Efficiency II", raw: expect.stringContaining("Efficiency II") });
    expect(stored.skills[1]!.supports[0]).toEqual({ name: "Bleed I", syncedAt: NOW, syncedLevel: 12 });
    const back = deserialize(text)!;
    expect(back.skills.map((s) => [s.gem.gem.name, s.gem.gem.supportSockets, s.supports.map((x) => x.name)])).toEqual([
      ["Bloodied Blade", 4, ["Efficiency II"]],
      ["Herald of Blood", 3, ["Bleed I"]],
    ]);
    expect(back.skills[0]!.supports[0]!.gem?.kind).toBe("support");
    expect(back.skills[1]!.supports[0]!.gem).toBeUndefined();
  });
  it("migrates the current schema (3): everything is kept, and the old names list reads as empty", () => {
    const v3 = JSON.stringify({
      schemaVersion: 3,
      build: "Duelist",
      character: { name: "Bob", className: "Mercenary", level: 12 },
      damageTags: ["physical"],
      defenceTags: ["armour"],
      skills: ["Lightning Arrow"],
      gear: { ring1: { raw: MAGIC_RING, syncedAt: NOW, syncedLevel: 10 } },
      parked: { Old: { character: { name: "Old", className: "Witch", level: 40 }, build: "Witch", gear: { ring1: { raw: MAGIC_RING, syncedAt: NOW } } } },
      others: ["Friend"],
      candidate: { name: "X", count: 1 },
      logAt: 5,
    });
    const p = deserialize(v3)!;
    expect(p.schemaVersion).toBe(4);
    expect(p).toMatchObject({ build: "Duelist", damageTags: ["physical"], defenceTags: ["armour"], others: ["Friend"], candidate: { name: "X", count: 1 }, logAt: 5, skills: [] });
    expect(p.character?.name).toBe("Bob");
    expect(p.gear.ring1?.syncedLevel).toBe(10);
    expect(p.parked.Old).toMatchObject({ build: "Witch", skills: [] });
    expect(p.parked.Old!.gear.ring1).toBeDefined();
  });
  it("skips a damaged skill but keeps the rest", () => {
    const d = JSON.parse(serialize(built()));
    d.skills[0].raw = 5;
    d.skills[1].supports[0] = { name: 3 };
    const p = deserialize(JSON.stringify(d))!;
    expect(p.skills.map((s) => s.gem.gem.name)).toEqual(["Herald of Blood"]);
    expect(p.skills[0]!.supports).toEqual([]);
  });
});

describe("skills belong to a character", () => {
  const LOG = (lines: string[], start = 0): ReturnType<typeof parseLogText> =>
    parseLogText(lines.map((l, i) => `2026/12/14 20:${String(start + i).padStart(2, "0")}:00 1 abc [INFO Client 1] : ${l}`).join("\n"));
  it("are parked with the gear and come back with them", () => {
    const bob = press(createProfile("Bob", "Mercenary", 30), newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II).profile;
    const onNew = applyLogEvents(bob, LOG(["Ann (Witch) is now level 2", "Ann (Witch) is now level 3"]))!;
    expect(onNew.character?.name).toBe("Ann");
    expect(onNew.skills).toEqual([]);
    expect(onNew.parked.Bob!.skills).toHaveLength(1);
    const ann = press(onNew, newRecordSession(), GEM_HERALD_OF_BLOOD).profile;
    const back = applyLogEvents(ann, LOG(["Bob (Mercenary) is now level 31"], 10))!;
    expect(back.character?.name).toBe("Bob");
    expect(back.skills.map((s) => s.gem.gem.name)).toEqual(["Bloodied Blade"]);
    expect(names(back, "Bloodied Blade")).toEqual(["Efficiency II"]);
    expect(back.parked.Ann!.skills.map((s) => s.gem.gem.name)).toEqual(["Herald of Blood"]);
  });
  it("survive log lines about other players, and a character that is later found to be someone else's", () => {
    const bob = press(createProfile("Bob", "Mercenary", 30), newRecordSession(), GEM_BLOODIED_BLADE).profile;
    const after = applyLogEvents(bob, LOG(["Friend has joined the area.", "Friend (Shaman) is now level 59", "Friend (Shaman) is now level 60", "Bob (Mercenary) is now level 31"]))!;
    expect(after.skills).toHaveLength(1);
    const gone = applyLogEvents(after, LOG(["Bob has left the area."], 20))!;
    expect(gone.character).toBeUndefined();
    expect(gone.skills).toHaveLength(1);
  });
  it("go to the first character found when recorded before any was known", () => {
    const p = press(emptyProfile(), newRecordSession(), GEM_BLOODIED_BLADE).profile;
    const adopted = applyLogEvents(p, LOG(["Bob (Mercenary) is now level 11", "Bob (Mercenary) is now level 12"]))!;
    expect(adopted.skills).toHaveLength(1);
  });
});

describe("what the AI is told", () => {
  const profile = (): Profile => {
    const r = press(createProfile("Bob", "Mercenary", 12), newRecordSession(), GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II, GEM_SUPPORT_ODD_CLASS, GEM_HERALD_OF_BLOOD);
    return r.profile;
  };
  it("lists skills compactly: level, quality, cost, supports, free sockets", () => {
    const text = profileSummary(profile(), NOW);
    expect(text).toContain("Skills the player recorded");
    expect(text).toContain("- Bloodied Blade (level 14 (13 gem +1 bonus), quality 5%, cost 38 Mana): supports Efficiency II, Bleed I, 2 free support sockets");
    expect(text).toContain("- Herald of Blood (level 13, quality 5%, reserves 30 Spirit): supports none, 3 free support sockets");
    expect(text).not.toContain("Whirl forward");
    expect(text).not.toContain("STALE");
    expect(text).toContain("Equipped gear: none recorded.");
  });
  it("shows an age only when a skill is stale", () => {
    const text = profileSummary(profile(), NOW + 9 * DAY);
    expect(text).toContain("POSSIBLY STALE, saved 9 d ago");
  });
  it("stays small for nine skills with five supports", () => {
    let p = createProfile("Bob", "Mercenary", 12);
    for (let i = 0; i < 9; i++) {
      p = saveSkill(p, fakeSkill(`Skill Number ${i}`), NOW).profile;
      for (const n of ["Efficiency II", "Bleed I", "Rage II", "Clarity I", "Precision II"]) p = addSupport(p, `Skill Number ${i}`, n, NOW);
    }
    const text = profileSummary(p, NOW);
    expect(text.split("\n").filter((l) => l.startsWith("- Skill")).length).toBe(9);
    expect(text.length).toBeLessThan(2200);
  });
  it("is empty for an empty profile", () => {
    expect(profileSummary(emptyProfile(), NOW)).toBe("");
  });
});
