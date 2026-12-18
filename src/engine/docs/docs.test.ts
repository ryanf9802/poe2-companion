import { describe, expect, it } from "vitest";
import { applyPlayerEdit, copyText, createDoc, deleteDoc, describeDoc, docsLabel, failed, normalizeDocs, stateForModel, updateDoc, type Fail } from "./docs";
import { computeDoc, formatValue } from "./formula";
import { MAX_DOCS, MAX_ROWS, type Doc } from "./types";

const ok = <T>(r: T | Fail): T => {
  if (failed(r)) throw new Error(r.error);
  return r;
};

const list = (rows = 3): Doc =>
  ok(
    createDoc(
      [],
      { title: "Armour to look at", kind: "list", columns: [{ name: "Name" }, { name: "Level", type: "number" }, { name: "Notes" }], check: "Seen", copyColumn: "Name", rows: Array.from({ length: rows }, (_, i) => ({ Name: `Base ${i + 1}`, Level: i * 10 })) },
      100,
    ),
  ).doc;

describe("creating a document", () => {
  it("makes a list with a checkbox column first, row ids and a Copy column", () => {
    const d = list();
    expect(d).toMatchObject({ id: "d1", kind: "list", copyColumn: "Name", nextRow: 4 });
    expect(d.columns.map((c) => `${c.name}:${c.type}`)).toEqual(["Seen:check", "Name:text", "Level:number", "Notes:text"]);
    expect(d.rows.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
    expect(d.rows[1]!.cells).toEqual([false, "Base 2", 10, null]);
    expect(copyText(d, d.rows[2]!)).toBe("Base 3");
  });

  it("numbers documents without reusing an id, and holds only a few", () => {
    let docs: Doc[] = [];
    for (let i = 1; i <= MAX_DOCS; i++) docs = ok(createDoc(docs, { title: `D${i}`, kind: "sheet", columns: [{ name: "A" }] }, i)).docs;
    expect(docs.map((d) => d.id)).toEqual(["d1", "d2", "d3", "d4", "d5"]);
    expect(failed(createDoc(docs, { title: "More", kind: "sheet", columns: [{ name: "A" }] }, 9))).toBe(true);
    const gone = ok(deleteDoc(docs, "d2")).docs;
    expect(ok(createDoc(gone, { title: "Again", kind: "sheet", columns: [{ name: "A" }] }, 9)).doc.id).toBe("d6");
  });

  it("refuses what it can't make, with a reason the model can act on", () => {
    const bad = (spec: Partial<Parameters<typeof createDoc>[1]>): string => {
      const r = createDoc([], { title: "T", kind: "sheet", columns: [{ name: "A" }, { name: "B", type: "number" }], ...spec }, 1);
      return failed(r) ? r.error : "";
    };
    expect(bad({ title: "  " })).toMatch(/title/);
    expect(bad({ columns: [] })).toMatch(/at least one column/);
    expect(bad({ columns: [{ name: "A" }, { name: "a" }] })).toMatch(/Two columns/);
    expect(bad({ rows: [{ Nope: 1 }] })).toMatch(/No column "Nope". Columns: A, B/);
    expect(bad({ rows: [{ B: "many" }] })).toMatch(/not a number/);
    expect(bad({ rows: "x" })).toMatch(/list of objects/);
    expect(bad({ copyColumn: "Z" })).toMatch(/not one of the columns/);
    expect(bad({ columns: [{ name: "A" }, { name: "B", type: "number", formula: "=Zed*2" }] })).toMatch(/no column called "Zed"/);
    expect(bad({ rows: [{ B: "=1+" }] })).toMatch(/#PARSE!/);
    expect(bad({ built: Array.from({ length: MAX_ROWS + 1 }, () => ({ A: "x" })) })).toMatch(/at most 400 rows/);
  });
});

describe("updating a document", () => {
  it("adds, changes, removes and sorts rows, and says what it did", () => {
    const d = list();
    let r = ok(updateDoc([d], "d1", { add_rows: [{ Name: "Base 4", Level: 5 }] }, 200));
    expect(r.summary).toMatch(/added 1 row/);
    expect(r.doc.rows.at(-1)).toMatchObject({ id: "r4", cells: [false, "Base 4", 5, null] });
    r = ok(updateDoc(r.docs, "d1", { set: [{ row: "r2", column: "Notes", value: "nice helm" }, { row: "Base 3", column: "Level", value: "25" }] }, 201));
    expect(r.doc.rows[1]!.cells[3]).toBe("nice helm");
    expect(r.doc.rows[2]!.cells[2]).toBe(25);
    r = ok(updateDoc(r.docs, "d1", { sort: { column: "Level", descending: true } }, 202));
    expect(r.doc.rows.map((x) => x.id)).toEqual(["r3", "r2", "r4", "r1"]);
    r = ok(updateDoc(r.docs, "d1", { remove_rows: ["r1", "Base 2"], title: "Renamed" }, 203));
    expect(r.doc).toMatchObject({ title: "Renamed", nextRow: 5 });
    expect(r.doc.rows.map((x) => x.id)).toEqual(["r3", "r4"]);
    expect(r.doc.updated).toBe(203);
  });

  it("removes the rows the player ticked", () => {
    const ticked = applyPlayerEdit(applyPlayerEdit([list(5)], "d1", { row: "r2", column: "Seen", value: true }, 1), "d1", { row: "r4", column: "seen", value: true }, 2);
    const r = ok(updateDoc(ticked, "d1", { remove_checked: true }, 3));
    expect(r.summary).toMatch(/removed 2 ticked rows/);
    expect(r.doc.rows.map((x) => x.id)).toEqual(["r1", "r3", "r5"]);
  });

  it("adds a column with a formula that fills every row, redefines one, and removes one", () => {
    let r = ok(updateDoc([list()], "d1", { add_columns: [{ name: "Double", formula: "=Level*2", footer: "=SUM(Double)" }] }, 5));
    expect(computeDoc(r.doc).values.map((row) => row[4])).toEqual([0, 20, 40]);
    expect(computeDoc(r.doc).footer[4]).toBe(60);
    r = ok(updateDoc(r.docs, "d1", { add_columns: [{ name: "Double", formula: "=Level*3" }] }, 6));
    expect(r.doc.columns).toHaveLength(5);
    expect(computeDoc(r.doc).values.map((row) => row[4])).toEqual([0, 30, 60]);
    r = ok(updateDoc(r.docs, "d1", { remove_columns: ["Double", "Notes"] }, 7));
    expect(r.doc.columns.map((c) => c.name)).toEqual(["Seen", "Name", "Level"]);
    expect(r.doc.rows[0]!.cells).toHaveLength(3);
    // The column Copy reads can go: no Copy buttons then.
    r = ok(updateDoc(r.docs, "d1", { remove_columns: ["Name"] }, 8));
    expect(r.doc.copyColumn).toBeUndefined();
  });

  it("skips fill rows whose main text is already there", () => {
    const r = ok(updateDoc([list()], "d1", { built: [{ Name: "Base 2", Level: 99 }, { Name: "Brand new", Level: 1 }] }, 5));
    expect(r.summary).toMatch(/added 1 row from the game data \(1 already there\)/);
    expect(r.doc.rows).toHaveLength(4);
    expect(r.doc.rows[1]!.cells[2]).toBe(10);
  });

  it("turns away what it can't do and changes nothing", () => {
    const docs = [list()];
    const bad = (patch: Parameters<typeof updateDoc>[2], id = "d1"): string => {
      const r = updateDoc(docs, id, patch, 1);
      return failed(r) ? r.error : "";
    };
    expect(bad({ title: "x" }, "d9")).toMatch(/No document d9. The documents here: d1 "Armour to look at"/);
    expect(bad({})).toMatch(/Nothing to change/);
    expect(bad({ remove_rows: ["r99"] })).toMatch(/No row "r99"/);
    expect(bad({ set: [{ row: "r1", column: "Nope", value: 1 }] })).toMatch(/no column "Nope"/);
    expect(bad({ set: [{ row: "r1", column: "Level", value: "lots" }] })).toMatch(/not a number/);
    expect(bad({ set: [{ row: "r1", column: "Level", value: "=Nope" }] })).toMatch(/no column called "Nope"/);
    expect(bad({ remove_columns: ["Nope"] })).toMatch(/No column "Nope"/);
    expect(bad({ add_rows: [{ Name: "x" }], sort: "Nope" })).toMatch(/sort: no column/);
    expect(docs[0]!.rows).toHaveLength(3);
  });

  it("sorts blanks last, numbers as numbers and text by number-aware order", () => {
    const d = ok(createDoc([], { title: "T", kind: "sheet", columns: [{ name: "N" }, { name: "V", type: "number" }], rows: [{ N: "b10", V: 5 }, { N: "b2" }, { N: "b9", V: 10 }] }, 1)).doc;
    expect(ok(updateDoc([d], "d1", { sort: "V" }, 2)).doc.rows.map((r) => r.cells[0])).toEqual(["b10", "b9", "b2"]);
    expect(ok(updateDoc([d], "d1", { sort: "N" }, 2)).doc.rows.map((r) => r.cells[0])).toEqual(["b2", "b9", "b10"]);
  });

  it("deletes a document", () => {
    expect(ok(deleteDoc([list()], "d1")).docs).toEqual([]);
    expect(failed(deleteDoc([list()], "d2"))).toBe(true);
  });
});

describe("what the player does", () => {
  it("ticks and clears a checkbox, and ignores anything else", () => {
    const docs = [list()];
    const ticked = applyPlayerEdit(docs, "d1", { row: "r2", column: "Seen", value: true }, 9);
    expect(ticked[0]!.rows[1]!.cells[0]).toBe(true);
    expect(ticked[0]!.updated).toBe(9);
    expect(docs[0]!.rows[1]!.cells[0]).toBe(false);
    expect(applyPlayerEdit(ticked, "d1", { row: "r2", column: "Seen", value: false }, 10)[0]!.rows[1]!.cells[0]).toBe(false);
    for (const edit of [{ row: "r99", column: "Seen", value: true }, { row: "r1", column: "Name", value: true }, { row: "r1", column: "Nope", value: true }]) {
      expect(applyPlayerEdit(ticked, "d1", edit, 11)).toEqual(ticked);
    }
    expect(applyPlayerEdit(ticked, "d7", { row: "r1", column: "Seen", value: true }, 12)).toEqual(ticked);
  });

  it("counts ticks in a formula, so the sheet follows the player", () => {
    const d = ok(updateDoc([list(4)], "d1", { add_columns: [{ name: "Left", formula: "=COUNT(Level)-COUNTIF(Seen, TRUE)", footer: "=COUNTIF(Seen, TRUE)" }] }, 1)).docs;
    const ticked = applyPlayerEdit(applyPlayerEdit(d, "d1", { row: "r1", column: "Seen", value: true }, 2), "d1", { row: "r3", column: "Seen", value: true }, 3);
    expect(computeDoc(ticked[0]!).footer[4]).toBe(2);
    expect(formatValue(computeDoc(ticked[0]!).values[0]![4])).toBe("2");
  });
});

describe("what the model reads", () => {
  it("describes columns, ticks and rows, with formulas beside their values", () => {
    const d = ok(updateDoc(applyPlayerEdit([list()], "d1", { row: "r2", column: "Seen", value: true }, 1), "d1", { add_columns: [{ name: "Dbl", formula: "=Level*2" }], set: [{ row: "r3", column: "Dbl", value: "=1+1" }] }, 2)).doc;
    const text = describeDoc(d);
    expect(text).toContain('d1 "Armour to look at" (list, 3 rows, 1 ticked in "Seen", Copy copies "Name")');
    expect(text).toContain("Columns: Seen [check] | Name | Level [number] | Notes | Dbl [number] (each row: =Level*2)");
    expect(text).toContain("r2 [x] Base 2 | 10 |  | 20");
    expect(text).toContain("r3 [ ] Base 3 | 20 |  | 2 (=1+1)");
  });

  it("pages and filters long documents, and says how to see the rest", () => {
    const d = applyPlayerEdit([list(100)], "d1", { row: "r7", column: "Seen", value: true }, 1)[0]!;
    const page = describeDoc(d, { limit: 10 });
    expect(page.split("\n").filter((l) => /^r\d+ /.test(l))).toHaveLength(10);
    expect(page).toMatch(/10 of 100 rows shown; 90 more: read again with offset 10/);
    expect(describeDoc(d, { only: "checked" })).toContain("r7 [x] Base 7");
    expect(describeDoc(d, { only: "unchecked", limit: 200 }).match(/^r\d+ /gm)).toHaveLength(99);
    expect(describeDoc(d, { limit: 100, maxChars: 500 })).toMatch(/cut for length/);
  });

  it("gives follow-ups a compact state: all of a short list, only the ticked rows of a long one", () => {
    const short = stateForModel([list(5)]);
    expect(short).toContain("Base 5");
    const long = applyPlayerEdit([list(150)], "d1", { row: "r44", column: "Seen", value: true }, 1);
    const text = stateForModel(long);
    expect(text).toContain("150 rows, 1 ticked");
    expect(text).toContain("r44 [x] Base 44");
    expect(text).not.toContain("Base 45");
    expect(text).toMatch(/the other rows aren't listed here/);
    expect(text.length).toBeLessThan(1500);
    expect(stateForModel([])).toBe("");
    expect(stateForModel(Array.from({ length: 5 }, (_, i) => ({ ...list(150), id: `d${i + 1}` }))).length).toBeLessThan(4200);
  });
});

describe("saving and loading", () => {
  it("round-trips through JSON", () => {
    const d = ok(updateDoc([list(4)], "d1", { add_columns: [{ name: "Dbl", formula: "=Level*2", footer: "=SUM(Dbl)" }] }, 5)).docs;
    expect(normalizeDocs(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it("loads nothing from nothing, and drops what is malformed", () => {
    expect(normalizeDocs(undefined)).toEqual([]);
    expect(normalizeDocs("x")).toEqual([]);
    expect(normalizeDocs([null, 3, {}, { id: "d1" }, { id: "x1", columns: [{ name: "A" }], rows: [] }, { id: "d2", columns: [], rows: [] }])).toEqual([]);
    const got = normalizeDocs([{ id: "d1", columns: [{ name: "A", type: "weird" }, { name: "" }, 5, { name: "C", type: "check" }], rows: [{ cells: ["x", true, "extra"] }, { id: "r1", cells: "no" }, { id: "r1", cells: [1] }, { id: "r1", cells: [2, 3] }], copyColumn: "nope", nextRow: "many" }]);
    expect(got).toHaveLength(1);
    expect(got[0]!.columns).toEqual([{ name: "A", type: "text" }, { name: "C", type: "check" }]);
    expect(got[0]!.rows.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
    expect(got[0]!.rows[0]!.cells).toEqual(["x", true]);
    expect(got[0]!.copyColumn).toBeUndefined();
    expect(got[0]!.nextRow).toBe(4);
    expect(got[0]!.title).toBe("Document");
  });

  it("labels a thread's documents for History", () => {
    expect(docsLabel([])).toBe("");
    expect(docsLabel([list()])).toBe("Armour to look at");
    expect(docsLabel([list(), { ...list(), id: "d2" }])).toBe("Armour to look at +1");
  });
});
