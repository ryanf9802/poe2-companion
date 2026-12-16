import { describe, expect, it } from "vitest";
import { DEFAULT_SOCKET_ORBS, maxSockets, socketLine, socketLineForSkill, socketNote, socketOrbsFrom } from "./sockets";

describe("support sockets", () => {
  it("reads the orbs from the base items' descriptions, fewest sockets first, released only", () => {
    const base = (name: string, description: string, release_state = "released") => ({ name, release_state, properties: { description } });
    const orbs = socketOrbsFrom({
      a: base("Perfect Jeweller's Orb", "Sets a Skill Gem to have 5 Support Gem Sockets"),
      b: base("Lesser Jeweller's Orb", "Sets a Skill Gem to have 3 Support Gem Sockets"),
      c: base("Greater Jeweller's Orb", "Sets a Skill Gem to have 4 Support Gem Sockets"),
      d: base("Future Jeweller's Orb", "Sets a Skill Gem to have 6 Support Gem Sockets", "unreleased"),
      e: base("Chaos Orb", "Removes a modifier"),
    });
    expect(orbs).toEqual([...DEFAULT_SOCKET_ORBS]);
    expect(maxSockets(orbs)).toBe(5);
  });

  it("says the current number is not the most, and which orb raises it", () => {
    expect(socketLine(3)).toBe("Support sockets: 3 support sockets now (the most is 5). Greater Jeweller's Orb sets 4, Perfect Jeweller's Orb sets 5.");
    expect(socketLine(2)).toContain("Lesser Jeweller's Orb sets 3, Greater Jeweller's Orb sets 4");
    expect(socketLine(4)).toBe("Support sockets: 4 support sockets now (the most is 5). Perfect Jeweller's Orb sets 5.");
    expect(socketLine(5)).toBe("Support sockets: 5 support sockets now, the most a gem can have (5).");
  });

  it("explains how the orbs work, and for a skill with no gem attached says the player's number isn't known", () => {
    expect(socketNote()).toContain("starts with 2 support sockets");
    expect(socketNote()).toContain("sets the number");
    expect(socketNote()).toContain("never above 5");
    expect(socketLineForSkill()).toContain("the player's number for this gem isn't known");
    expect(socketLineForSkill()).toContain("Greater Jeweller's Orb: 4");
  });
});
