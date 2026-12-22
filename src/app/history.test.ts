import { describe, expect, it } from "vitest";
import {
  addTurn,
  addedLast,
  bringIn,
  capThreads,
  contextTurns,
  filterThreads,
  itemsOf,
  moveHighlight,
  noItems,
  normalizeThreads,
  stepThread,
  threadPosition,
  relativeTime,
  threadLabel,
  type Thread,
  type ThreadItem,
} from "./history";
import type { PromptItem } from "../answer/prompt";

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
const sword: ThreadItem = { ref: "item1", name: "Sword", rarity: "Rare", text: "SWORD TEXT" };
const helm: ThreadItem = { ref: "item2", name: "Helmet", rarity: "Magic", text: "HELM TEXT" };
/** What main does with a thread's item: its facts. */
const resolve = (i: ThreadItem, at: number): PromptItem => ({ ref: i.ref, name: i.name, at, facts: `FACTS ${i.name}`, compact: `COMPACT ${i.name}` });

describe("threads", () => {
  it("creates a thread on first turn and appends on later ones", () => {
    let t = addTurn([], { id: "a", items: [sword] }, turn("one", 1));
    t = addTurn(t, { id: "a" }, turn("two", 2));
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ id: "a", items: [sword], created: 1, updated: 2 });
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
    const ctx = contextTurns(t[0], resolve);
    expect(ctx).toHaveLength(20);
    expect(ctx[0]).toEqual({ role: "user", content: "q2" });
    expect(ctx[19]).toEqual({ role: "assistant", content: "answer to q11" });
    expect(contextTurns(undefined, resolve)).toEqual([]);
  });

  /** Two items in the first question, the helmet again in the third. */
  const mixed = (): Thread => {
    const two = [sword, helm];
    let t = addTurn([], { id: "a", items: two }, { ...turn("is [Sword] better than [Helmet]", 0), segs: [{ t: "is " }, { item: "item1" }, { t: " better than " }, { item: "item2" }], items: [{ ref: "item1", at: 5 }, { ref: "item2", at: 6 }] });
    t = addTurn(t, { id: "a" }, turn("and the dps?", 1));
    t = addTurn(t, { id: "a" }, { ...turn("[Helmet] again", 2), segs: [{ item: "item2" }, { t: " again" }], items: [{ ref: "item2", at: 9 }] });
    return t[0]!;
  };

  it("sends a question with its items in place as refs, and the items it holds", () => {
    const users = contextTurns(mixed(), resolve).filter((m) => m.role === "user");
    expect(users.map((m) => m.content)).toEqual(["is [item1: Sword] better than [item2: Helmet]", "and the dps?", "[item2: Helmet] again"]);
    expect(users[0]!.items?.map((i) => [i.ref, i.at])).toEqual([["item1", 5], ["item2", 6]]);
    expect(users[1]!).not.toHaveProperty("items");
    expect(users[2]!.items?.map((i) => [i.ref, i.at])).toEqual([["item2", 9]]);
  });

  it("knows the items of the latest question that had any, and the one added last", () => {
    expect(itemsOf(mixed()).latest).toEqual([{ ref: "item2", at: 9 }]);
    const first = { ...mixed(), turns: mixed().turns.slice(0, 2) };
    expect(itemsOf(first).latest.map((i) => i.ref)).toEqual(["item1", "item2"]);
    expect(addedLast(itemsOf(first).latest)).toBe("item2");
    expect(addedLast([{ ref: "item1", at: 9 }, { ref: "item2", at: 3 }])).toBe("item1");
    expect(itemsOf(undefined)).toEqual(noItems());
  });
});

describe("refs in a thread", () => {
  const found = (name: string, text: string, at: number) => ({ name, rarity: "Rare", text, at });
  it("numbers items in the order they entered the thread", () => {
    const r = bringIn(noItems(), [found("A", "a", 1), found("B", "b", 2)]);
    expect(r.refs).toEqual(["item1", "item2"]);
    expect(r.state.items.map((i) => i.ref)).toEqual(["item1", "item2"]);
  });

  it("gives the same copied text its ref again, and a new item the next number", () => {
    const first = bringIn(noItems(), [found("A", "a", 1), found("B", "b", 2)]).state;
    const second = bringIn(first, [found("C", "c", 3), found("A", "a", 4)]);
    expect(second.refs).toEqual(["item3", "item1"]);
    expect(second.state.latest).toEqual([{ ref: "item3", at: 3 }, { ref: "item1", at: 4 }]);
  });

  it("never reuses a ref", () => {
    const state = { items: [{ ref: "item4", name: "D", rarity: "", text: "d" }], latest: [] };
    expect(bringIn(state, [found("E", "e", 1)]).refs).toEqual(["item5"]);
  });

  it("keeps the latest items when a question holds none", () => {
    const first = bringIn(noItems(), [found("A", "a", 1)]).state;
    expect(bringIn(first, []).state.latest).toEqual(first.latest);
  });
});

describe("threads from before several items", () => {
  /** One item at a time: the thread's item, and a question that changed it to a helmet, then back to the sword. */
  const old = {
    threads: [
      {
        id: "a",
        item: "Sword",
        facts: "SWORD",
        created: 1,
        updated: 4,
        turns: [
          { q: "q0", a: "a0", at: 1 },
          { q: "q1", a: "a1", at: 2, item: "Helmet", facts: "HELM" },
          { q: "q2", a: "a2", at: 3 },
          { q: "q3", a: "a3", at: 4, item: "Sword", facts: "SWORD" },
        ],
      },
    ],
  };

  it("loads with the items it had, the first question holding the thread's item", () => {
    const t = normalizeThreads(old)[0]!;
    expect(t.items).toEqual([
      { ref: "item1", name: "Sword", rarity: "", facts: "SWORD" },
      { ref: "item2", name: "Helmet", rarity: "", facts: "HELM" },
    ]);
    expect(t.turns.map((x) => x.items?.map((i) => i.ref))).toEqual([["item1"], ["item2"], undefined, ["item1"]]);
    expect(threadLabel(t)).toBe("Sword +1");
  });

  it("resumes: the latest item is the one the last change made, and the old facts reach the model", () => {
    const t = normalizeThreads(old)[0]!;
    expect(itemsOf(t).latest.map((i) => i.ref)).toEqual(["item1"]);
    const sent = contextTurns(t, (i, at) => ({ ref: i.ref, name: i.name, at, facts: i.facts ?? "", compact: i.facts ?? "" })).filter((m) => m.role === "user");
    expect(sent.map((m) => m.items?.map((i) => i.facts))).toEqual([["SWORD"], ["HELM"], undefined, ["SWORD"]]);
    expect(sent[0]!.content).toBe("q0");
  });

  it("a thread with no item at all has none", () => {
    const t = normalizeThreads({ threads: [{ id: "b", turns: [{ q: "x", a: "y", at: 1 }] }] })[0]!;
    expect(t.items).toEqual([]);
    expect(t.turns[0]).not.toHaveProperty("items");
  });

  it("a name without facts is dropped", () => {
    const t = normalizeThreads({ threads: [{ id: "b", item: "Lonely", turns: [{ q: "x", a: "y", at: 1 }] }] })[0]!;
    expect(t.items).toEqual([]);
  });
});

describe("a thread with several items is saved and loaded as it is", () => {
  it("keeps items, their text, and each question's items and segments", () => {
    const t = addTurn([], { id: "a", items: [sword, helm] }, { ...turn("is [Sword] ok", 1), segs: [{ t: "is " }, { item: "item1" }, { t: " ok" }], items: [{ ref: "item1", at: 7 }] });
    const back = normalizeThreads(JSON.parse(JSON.stringify({ threads: t })));
    expect(back).toEqual(t);
  });

  it("drops a question's item that the thread doesn't list, and malformed segments", () => {
    const saved = { threads: [{ id: "a", items: [sword], turns: [{ q: "x", a: "", at: 1, items: [{ ref: "item9", at: 1 }, { ref: "item1", at: 2 }], segs: [{ t: "x" }, 5, { item: "item1" }] }] }] };
    const t = normalizeThreads(saved)[0]!.turns[0]!;
    expect(t.items).toEqual([{ ref: "item1", at: 2 }]);
    expect(t.segs).toEqual([{ t: "x" }, { item: "item1" }]);
  });

  it("stays small: a question stores its items by ref, the text once per thread", () => {
    let t: Thread[] = [];
    for (let i = 0; i < 10; i++) t = addTurn(t, { id: "a", items: [{ ...sword, text: "x".repeat(1000) }] }, { ...turn("q", i), segs: [{ item: "item1" }], items: [{ ref: "item1", at: i }] });
    expect(JSON.stringify(t).length).toBeLessThan(1000 + 10 * 400);
  });
});

describe("filterThreads", () => {
  const threads = addTurn(addTurn([], { id: "a", items: [{ ref: "item1", name: "Gale Blade", rarity: "Rare" }] }, turn("Is this good?", 1, "Fine for mapping.")), { id: "b" }, turn("How does armour work?", 2, "Reduces physical damage."));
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

describe("Up and Down between threads", () => {
  const ids = ["newest", "middle", "oldest"];
  it("goes back with Up, one thread at a time, and stops at the oldest", () => {
    expect(stepThread(ids, undefined, "ArrowUp")).toEqual({ to: "newest" });
    expect(stepThread(ids, "newest", "ArrowUp")).toEqual({ to: "middle" });
    expect(stepThread(ids, "middle", "ArrowUp")).toEqual({ to: "oldest" });
    expect(stepThread(ids, "oldest", "ArrowUp")).toBeUndefined();
  });
  it("comes forward with Down and ends on the fresh thread, where Down does nothing", () => {
    expect(stepThread(ids, "oldest", "ArrowDown")).toEqual({ to: "middle" });
    expect(stepThread(ids, "newest", "ArrowDown")).toEqual({ to: "fresh" });
    expect(stepThread(ids, undefined, "ArrowDown")).toBeUndefined();
  });
  it("treats a thread that isn't saved yet as the fresh one, and does nothing with no history", () => {
    expect(stepThread(ids, "unsaved", "ArrowUp")).toEqual({ to: "newest" });
    expect(stepThread([], undefined, "ArrowUp")).toBeUndefined();
  });
  it("says where a thread stands", () => {
    expect(threadPosition(ids, "middle")).toBe(1);
    expect(threadPosition(ids, undefined)).toBe(-1);
  });
});

describe("a turn the model reads differently from the player", () => {
  it("is told its context, and the screen keeps the answer", () => {
    const withContext: Thread[] = addTurn([], { id: "a" }, { ...turn("Price check: x", 1, "**List it for 3.**"), context: "Price check facts" });
    const msgs = contextTurns(withContext[0], () => ({ ref: "item1", name: "x", at: 0, facts: "", compact: "" }));
    expect(msgs.at(-1)).toEqual({ role: "assistant", content: "Price check facts" });
    expect(withContext[0]!.turns[0]!.a).toBe("**List it for 3.**");
    expect(normalizeThreads({ threads: [JSON.parse(JSON.stringify(withContext[0]))] })[0]!.turns[0]!.context).toBe("Price check facts");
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
    expect(normalizeThreads(old)).toEqual(old.threads.map((t) => ({ ...t, items: [] })));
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
