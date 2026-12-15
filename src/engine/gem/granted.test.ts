import { describe, expect, it } from "vitest";
import { emptyProfile, newRecordSession, profileSummary, recordCopy, recordSupportName } from "../profile";
import { grantedByWeapons, grantedSkillsFrom, grantedSkillText, matchGrantedSkill } from "./granted";
import { parseGem } from "./parse";
import type { ScreenLine } from "./screenName";

const granted = grantedSkillsFrom([
  { name: "Sword Slash", kind: "skill", source: "weapon", description: "Strike with your Sword. Fires a shockwave if used in Ready Stance.", tags: ["Attack", "Sword", "Melee"] },
  { name: "Mace Strike", kind: "skill", source: "weapon", description: "Strike with your Mace.", tags: ["Attack", "Melee"] },
  { name: "Bow Shot", kind: "skill", source: "weapon", description: "Fire an arrow with your Bow.", tags: ["Attack"] },
  { name: "Crossbow Shot", kind: "skill", source: "weapon", description: "Fire your Crossbow.", tags: ["Attack"] },
  { name: "Quarterstaff Strike", kind: "skill", source: "weapon", description: "Strike with your Quarterstaff.", tags: ["Attack"] },
  { name: "Parry", kind: "skill", source: "weapon", description: "Ready your Buckler or Targe to parry the next Hit you would take.", tags: ["Active_blocking", "Attack"] },
  { name: "Demon Form", kind: "skill", source: "ascendancy", description: "Shapeshift into a demon.", tags: ["Buff"] },
  { name: "Bloodied Blade", kind: "skill", source: "gem", description: "Strike with your Sword.", tags: [] },
  { name: "Brutality II", kind: "support", source: "gem", description: "", tags: [] },
]);
const line = (text: string, x: number, y: number): ScreenLine => ({ text, x, y, w: 140, h: 20 });
const at = { x: 300, y: 400 };

describe("skills without a gem", () => {
  it("are the ones from weapons, ascendancies and items", () => {
    expect(granted.map((g) => g.name)).toEqual(["Sword Slash", "Mace Strike", "Bow Shot", "Crossbow Shot", "Quarterstaff Strike", "Parry", "Demon Form"]);
  });

  it("are suggested by the weapons worn", () => {
    const names = (...classes: string[]) => grantedByWeapons(granted, classes).map((g) => g.name);
    expect(names("Two Hand Swords", "Bucklers")).toEqual(["Sword Slash", "Parry"]);
    expect(names("Crossbows")).toEqual(["Crossbow Shot"]);
    expect(names("Bows", "Quivers")).toEqual(["Bow Shot"]);
    expect(names("Quarterstaves")).toEqual(["Quarterstaff Strike"]);
    expect(names("Helmets")).toEqual([]);
    expect(names()).toEqual([]);
  });

  it("are read from their tooltip, wherever it opened", () => {
    const tooltip = [line("SWORD SLASH", 500, 100), line("Strike with your Sword. Fires a", 500, 140), line("Mace Strike", 320, 390)];
    expect(matchGrantedSkill(tooltip, at, granted)?.name).toBe("Sword Slash");
  });

  it("without a tooltip, only right by the cursor: a name elsewhere in the panel isn't the one hovered", () => {
    expect(matchGrantedSkill([line("Sword Slash", 320, 420)], at, granted)?.name).toBe("Sword Slash");
    expect(matchGrantedSkill([line("Sword Slash", 320, 800), line("unreadable", 310, 400)], at, granted)).toBeUndefined();
  });

  it("are saved like a skill, and take supports with no limit we don't know", () => {
    const text = grantedSkillText(granted[0]!);
    expect(parseGem(text)).toMatchObject({ kind: "skill", name: "Sword Slash", tags: ["Attack", "Sword", "Melee"], supportSockets: 0 });
    expect(parseGem(grantedSkillText(granted[5]!))).toMatchObject({ kind: "skill", name: "Parry" });
    let r = recordCopy(emptyProfile(), newRecordSession(), text, 1000);
    for (const s of ["Brutality II", "Rapid Attacks I"]) {
      if (!r.ok) throw new Error(r.message);
      r = recordSupportName(r.profile, r.session, s, 1000);
    }
    if (!r.ok) throw new Error(r.message);
    expect(r.note).toBeUndefined();
    expect(r.profile.skills[0]!.supports.map((s) => s.name)).toEqual(["Brutality II", "Rapid Attacks I"]);
    const again = recordCopy(r.profile, newRecordSession(), text, 2000);
    const more = again.ok && recordSupportName(again.profile, again.session, "Bleed I", 2000);
    expect(more && more.ok && more.profile.skills[0]!.supports).toHaveLength(3);
    expect(profileSummary(r.profile, 2000)).toMatch(/Sword Slash: supports Brutality II, Rapid Attacks I, takes supports like any skill.*never say it has none/);
  });
});
