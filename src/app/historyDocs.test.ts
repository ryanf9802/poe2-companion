import { describe, expect, it } from "vitest";
import { createDoc, failed, type Doc } from "../engine/docs";
import { addTurn, filterThreads, normalizeThreads, type HistoryTurn, type Thread } from "./history";

const doc = (title = "Knight armour", id = "d1"): Doc => {
  const r = createDoc([], { title, kind: "list", columns: [{ name: "Name" }], check: "Seen", copyColumn: "Name", rows: [{ Name: "Rusted Cuirass" }, { Name: "Fur Plate" }] }, 5);
  if (failed(r)) throw new Error(r.error);
  return { ...r.doc, id };
};
const turn = (q: string, at: number): HistoryTurn => ({ q, a: "**Done.**\n\n[[doc:d1]]", at, components: { "doc:d1": { type: "doc", id: "d1" } } });

describe("threads that have documents", () => {
  it("saves the documents with the thread and keeps them across later turns", () => {
    const first = addTurn([], { id: "t1", docs: [doc()] }, turn("all the body armour", 10));
    expect(first[0]!.docs).toHaveLength(1);
    const later = addTurn(first, { id: "t1" }, { q: "thanks", a: "ok", at: 20 });
    expect(later[0]!.docs?.[0]!.title).toBe("Knight armour");
    const changed = addTurn(later, { id: "t1", docs: [] }, { q: "delete it", a: "ok", at: 30 });
    expect(changed[0]!.docs).toBeUndefined();
  });

  it("survives a trip through the file, with its marker's component", () => {
    const threads = addTurn([], { id: "t1", docs: [doc("A"), doc("B", "d2")] }, turn("q", 10));
    const loaded = normalizeThreads(JSON.parse(JSON.stringify({ version: 1, threads })));
    expect(loaded).toEqual(threads);
    expect(loaded[0]!.turns[0]!.components).toEqual({ "doc:d1": { type: "doc", id: "d1" } });
  });

  it("loads old files, with no documents, as before", () => {
    const old = { version: 1, threads: [{ id: "t1", created: 1, updated: 2, turns: [{ q: "q", a: "a", at: 2 }] }, { id: "t2", docs: "junk", turns: [{ q: "q2", a: "a", at: 3 }] }] };
    const loaded = normalizeThreads(old);
    expect(loaded.map((t) => t.docs)).toEqual([undefined, undefined]);
    expect(loaded[0]).not.toHaveProperty("docs");
  });

  it("finds threads by a document's title, and can show only those with documents", () => {
    const threads: Thread[] = [...addTurn([], { id: "t1", docs: [doc("Knight armour")] }, turn("one", 10)), ...addTurn([], { id: "t2" }, { q: "two", a: "armour", at: 5 }), ...addTurn([], { id: "t3" }, { q: "three", a: "x", at: 1 })];
    expect(filterThreads(threads, "").map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(filterThreads(threads, "", true).map((t) => t.id)).toEqual(["t1"]);
    expect(filterThreads(threads, "knight").map((t) => t.id)).toEqual(["t1"]);
    expect(filterThreads(threads, "armour", true).map((t) => t.id)).toEqual(["t1"]);
    expect(filterThreads(threads, "armour").map((t) => t.id)).toEqual(["t1", "t2"]);
  });
});
