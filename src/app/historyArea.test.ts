import { describe, expect, it } from "vitest";
import { addTurn, normalizeThreads, threadArea } from "./history";

describe("the area saved with a question", () => {
  it("is kept per turn, and the list shows the latest one", () => {
    let t = addTurn([], { id: "a" }, { q: "who's the boss here", a: "A", at: 1, area: "Mud Burrow" });
    t = addTurn(t, { id: "a" }, { q: "and here", a: "B", at: 2, area: "The Grelwood" });
    expect(t[0]!.turns.map((x) => x.area)).toEqual(["Mud Burrow", "The Grelwood"]);
    expect(threadArea(t[0]!)).toBe("The Grelwood");
  });

  it("survives saving and loading, and an older file without it still loads", () => {
    const saved = JSON.parse(JSON.stringify({ version: 1, threads: [{ id: "a", created: 1, updated: 2, turns: [{ q: "q", a: "a", at: 2, area: "Clearfell" }] }, { id: "b", created: 1, updated: 1, turns: [{ q: "old", a: "x", at: 1 }] }] })) as unknown;
    const [a, b] = normalizeThreads(saved);
    expect(threadArea(a!)).toBe("Clearfell");
    expect(threadArea(b!)).toBeUndefined();
    expect("area" in b!.turns[0]!).toBe(false);
  });

  it("ignores something that isn't text", () => {
    const [t] = normalizeThreads({ threads: [{ id: "a", turns: [{ q: "q", area: 5 }] }] });
    expect(threadArea(t!)).toBeUndefined();
  });
});
