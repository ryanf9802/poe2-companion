import { describe, expect, it } from "vitest";
import {
  addTurn,
  arrowTakenByRecall,
  capThreads,
  contextTurns,
  filterThreads,
  itemDiffers,
  latestItem,
  moveHighlight,
  normalizeThreads,
  freshRecall,
  recallNewer,
  recallOlder,
  recentQuestions,
  relativeTime,
  type Thread,
} from "./history";

describe("moveHighlight", () => {
  it("moves one row and stops at the ends", () => {
    expect(moveHighlight(0, "ArrowDown", 3)).toBe(1);
    expect(moveHighlight(2, "ArrowDown", 3)).toBe(2);
    expect(moveHighlight(0, "ArrowUp", 3)).toBe(0);
    expect(moveHighlight(2, "ArrowUp", 3)).toBe(1);
    expect(moveHighlight(1, "End", 3)).toBe(2);
    expect(moveHighlight(1, "Home", 3)).toBe(0);
  });
  it("copes with an empty list", () => {
    expect(moveHighlight(0, "ArrowDown", 0)).toBe(0);
  });
});

const turn = (q: string, at: number, a = `answer to ${q}`) => ({ q, a, at });

describe("threads", () => {
  it("creates a thread on first turn and appends on later ones", () => {
    let t = addTurn([], { id: "a", item: "Sword", facts: "F" }, turn("one", 1));
    t = addTurn(t, { id: "a" }, turn("two", 2));
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ id: "a", item: "Sword", facts: "F", created: 1, updated: 2 });
    expect(t[0]!.turns.map((x) => x.q)).toEqual(["one", "two"]);
  });

  it("moves the updated thread to the front (resume then ask)", () => {
    let t = addTurn([], { id: "a" }, turn("a1", 1));
    t = addTurn(t, { id: "b" }, turn("b1", 2));
    t = addTurn(t, { id: "a" }, turn("a2", 3));
    expect(t.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("caps threads, dropping the least recently updated", () => {
    let t: Thread[] = [];
    for (let i = 0; i < 5; i++) t = addTurn(t, { id: `t${i}` }, turn("q", i), { maxThreads: 3 });
    expect(t.map((x) => x.id)).toEqual(["t4", "t3", "t2"]);
    expect(capThreads(t, 1).map((x) => x.id)).toEqual(["t4"]);
  });

  it("trims the oldest turns of a long thread", () => {
    let t: Thread[] = [];
    for (let i = 0; i < 6; i++) t = addTurn(t, { id: "a" }, turn(`q${i}`, i), { maxTurns: 4 });
    expect(t[0]!.turns.map((x) => x.q)).toEqual(["q2", "q3", "q4", "q5"]);
    expect(t[0]!.created).toBe(0);
  });

  it("does not mutate its input", () => {
    const before = addTurn([], { id: "a" }, turn("q", 1));
    const snapshot = JSON.stringify(before);
    addTurn(before, { id: "a" }, turn("q2", 2));
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

describe("contextTurns", () => {
  it("returns alternating messages for the latest turns", () => {
    let t: Thread[] = [];
    for (let i = 0; i < 12; i++) t = addTurn(t, { id: "a" }, turn(`q${i}`, i));
    const ctx = contextTurns(t[0]);
    expect(ctx).toHaveLength(20);
    expect(ctx[0]).toEqual({ role: "user", content: "q2" });
    expect(ctx[19]).toEqual({ role: "assistant", content: "answer to q11" });
    expect(contextTurns(undefined)).toEqual([]);
  });
});

describe("an item that changes mid-thread", () => {
  /** Sword first, a helmet from the second question, the sword again at the fourth. */
  const mixed = (): Thread => {
    let t = addTurn([], { id: "a", item: "Sword", facts: "SWORD" }, turn("q0", 0));
    t = addTurn(t, { id: "a" }, { ...turn("q1", 1), item: "Helmet", facts: "HELM" });
    t = addTurn(t, { id: "a" }, turn("q2", 2));
    t = addTurn(t, { id: "a" }, { ...turn("q3", 3), item: "Sword", facts: "SWORD" });
    return t[0]!;
  };

  it("knows which item the latest question was about", () => {
    expect(latestItem(mixed())).toEqual({ item: "Sword", facts: "SWORD" });
    expect(latestItem({ ...mixed(), turns: mixed().turns.slice(0, 3) })).toEqual({ item: "Helmet", facts: "HELM" });
    expect(latestItem(undefined)).toEqual({});
  });

  it("calls an item different only if there is one and it isn't the one before", () => {
    const t = mixed();
    expect(itemDiffers(t, "SWORD")).toBe(false);
    expect(itemDiffers(t, "HELM")).toBe(true);
    expect(itemDiffers(t, undefined)).toBe(false);
    expect(itemDiffers(undefined, "HELM")).toBe(false);
    expect(itemDiffers({ ...t, turns: [] }, "HELM")).toBe(false);
  });

  it("gives each question the facts of its item where it changed, and the first the item it started with", () => {
    const ctx = contextTurns(mixed());
    const users = ctx.filter((m) => m.role === "user");
    expect(users.map((m) => m.facts)).toEqual(["SWORD", "HELM", undefined, "SWORD"]);
    expect(ctx.filter((m) => m.role === "assistant").every((m) => !("facts" in m))).toBe(true);
  });

  it("still says what the first question of a shortened window was about", () => {
    const users = contextTurns(mixed(), 2).filter((m) => m.role === "user");
    expect(users.map((m) => [m.content, m.facts])).toEqual([["q2", "HELM"], ["q3", "SWORD"]]);
  });

  it("is saved and loaded with the turn, and a name without facts is dropped", () => {
    const back = normalizeThreads(JSON.parse(JSON.stringify({ threads: [mixed(), { id: "b", turns: [{ q: "x", a: "y", at: 1, item: "Lonely" }] }] })));
    expect(back[0]!.turns[1]).toMatchObject({ item: "Helmet", facts: "HELM" });
    expect(back[0]!.turns[0]).not.toHaveProperty("facts");
    expect(back[1]!.turns[0]).not.toHaveProperty("item");
  });
});

describe("recentQuestions", () => {
  it("is newest first across threads, without duplicates", () => {
    let t = addTurn([], { id: "a" }, turn("old", 1));
    t = addTurn(t, { id: "b" }, turn("mid", 2));
    t = addTurn(t, { id: "a" }, turn("new", 3));
    t = addTurn(t, { id: "b" }, turn("old", 4));
    expect(recentQuestions(t)).toEqual(["old", "new", "mid"]);
    expect(recentQuestions(t, 2)).toEqual(["old", "new"]);
  });
});

describe("filterThreads", () => {
  const threads = addTurn(addTurn([], { id: "a", item: "Gale Blade" }, turn("Is this good?", 1, "Fine for mapping.")), { id: "b" }, turn("How does armour work?", 2, "Reduces physical damage."));
  it("matches questions, answers and item names, case-insensitively, all words", () => {
    expect(filterThreads(threads, "armour").map((t) => t.id)).toEqual(["b"]);
    expect(filterThreads(threads, "MAPPING").map((t) => t.id)).toEqual(["a"]);
    expect(filterThreads(threads, "gale good").map((t) => t.id)).toEqual(["a"]);
    expect(filterThreads(threads, "gale armour")).toEqual([]);
  });
  it("returns everything for a blank query", () => {
    expect(filterThreads(threads, "  ")).toHaveLength(2);
  });
});

describe("recall cursor", () => {
  const qs = ["newest", "middle", "oldest"];
  it("walks back, stops at the oldest, and returns to the preserved draft", () => {
    let r = freshRecall();
    let res = recallOlder(r, qs, "my draft");
    expect(res.value).toBe("newest");
    res = recallOlder(res.recall, qs, "newest");
    expect(res.value).toBe("middle");
    res = recallOlder(res.recall, qs, "middle");
    res = recallOlder(res.recall, qs, "oldest");
    expect(res.value).toBe("oldest");
    res = recallNewer(res.recall, qs);
    expect(res.value).toBe("middle");
    res = recallNewer(res.recall, qs);
    res = recallNewer(res.recall, qs);
    expect(res.value).toBe("my draft");
    expect(res.recall.index).toBe(-1);
    r = res.recall;
    expect(recallNewer(r, qs).value).toBeUndefined();
  });
  it("does nothing with no history", () => {
    expect(recallOlder(freshRecall(), [], "x").value).toBeUndefined();
  });
});

describe("arrowTakenByRecall", () => {
  it("takes arrows in single-line text", () => {
    expect(arrowTakenByRecall("ArrowUp", "hello", 3, 3)).toBe(true);
    expect(arrowTakenByRecall("ArrowDown", "hello", 3, 3)).toBe(true);
  });
  it("only on the first/last line when multi-line", () => {
    const v = "a\nb\nc";
    expect(arrowTakenByRecall("ArrowUp", v, 0, 0)).toBe(true);
    expect(arrowTakenByRecall("ArrowUp", v, 3, 3)).toBe(false);
    expect(arrowTakenByRecall("ArrowDown", v, 4, 4)).toBe(true);
    expect(arrowTakenByRecall("ArrowDown", v, 1, 1)).toBe(false);
  });
  it("leaves selections alone", () => {
    expect(arrowTakenByRecall("ArrowUp", "hello", 1, 3)).toBe(false);
  });
});

describe("relativeTime", () => {
  it("formats coarse ages", () => {
    const now = 1_000_000_000_000;
    expect(relativeTime(now - 5_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5m ago");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe("2d ago");
  });
});

describe("normalizeThreads", () => {
  it("loads an old file without components", () => {
    const old = { version: 1, threads: [{ id: "a", created: 1, updated: 2, turns: [{ q: "q", a: "**No.**", at: 2 }] }] };
    expect(normalizeThreads(old)).toEqual(old.threads);
  });

  it("keeps components saved with a turn", () => {
    const card = { type: "item", name: "Morbid Saw", rarity: "Rare", sub: "", main: [], mods: [], top: 0 };
    const saved = { threads: [{ id: "a", created: 1, updated: 2, turns: [{ q: "q", a: "[[item:hovered]]", at: 2, components: { "item:hovered": card, bad: "x" } }] }] };
    expect(normalizeThreads(saved)[0]!.turns[0]!.components).toEqual({ "item:hovered": card });
  });

  it("keeps a Market card, so history can show it again", () => {
    const card = { type: "market", slot: "Helmet", category: "Helmet", rows: [], loosen: [], notes: [], gameVersion: "1" };
    const saved = { threads: [{ id: "a", created: 1, updated: 2, turns: [{ q: "q", a: "[[market:m1]]", at: 2, components: { "market:m1": card } }] }] };
    expect(normalizeThreads(saved)[0]!.turns[0]!.components).toEqual({ "market:m1": card });
  });

  it("keeps a saved answer's Game data source, which has no link, and drops any other source without a safe link", () => {
    const sources = [{ title: "Game data 1.0.0.4", url: "" }, { title: "Waypoint", url: "https://www.poe2wiki.net/wiki/Waypoint" }, { title: "Other", url: "" }, { title: "Bad", url: "http://x.example" }];
    const saved = { threads: [{ id: "a", created: 1, updated: 2, turns: [{ q: "q", a: "a", at: 2, sources }] }] };
    expect(normalizeThreads(saved)[0]!.turns[0]!.sources).toEqual(sources.slice(0, 2));
  });

  it("drops malformed entries instead of failing", () => {
    expect(normalizeThreads(null)).toEqual([]);
    expect(normalizeThreads({ threads: [1, { id: 5 }, { id: "ok", turns: [null, { q: "x" }] }] })).toMatchObject([{ id: "ok", turns: [{ q: "x", a: "" }] }]);
  });
});
