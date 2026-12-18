import { describe, expect, it } from "vitest";
import { computeDoc, errorOf, formatValue, formulaProblem, columnIndex, columnLetters } from "./formula";
import type { Doc } from "./types";

const doc = (columns: Doc["columns"], rows: Array<Doc["rows"][number]["cells"]>): Doc => ({
  id: "d1",
  title: "T",
  kind: "sheet",
  columns,
  rows: rows.map((cells, i) => ({ id: `r${i + 1}`, cells })),
  nextRow: rows.length + 1,
  updated: 0,
});

const sheet = doc(
  [
    { name: "Item", type: "text" },
    { name: "Qty", type: "number" },
    { name: "Price", type: "number" },
    { name: "Total", type: "number", formula: "=Qty*Price", footer: "=SUM(Total)" },
    { name: "Seen", type: "check" },
  ],
  [
    ["Orb", 3, 2.5, null, true],
    ["Rune", 4, 10, null, false],
    ["Gem", 2, 7, null, true],
  ],
);

/** The value of one formula placed in a cell of the sheet's first row, as the cell shows it. */
const show = (formula: string, d: Doc = sheet): string => {
  const probe: Doc = { ...d, columns: [...d.columns, { name: "Probe", type: "text" }], rows: d.rows.map((r, i) => ({ ...r, cells: [...r.cells, i === 0 ? formula : null] })) };
  return formatValue(computeDoc(probe).values[0]![probe.columns.length - 1]);
};

describe("formulas", () => {
  it("does arithmetic with the usual precedence, parentheses and a minus sign", () => {
    expect(show("=1+2*3")).toBe("7");
    expect(show("=(1+2)*3")).toBe("9");
    expect(show("=-2*-3")).toBe("6");
    expect(show("=10/4")).toBe("2.5");
    expect(show("=0.1+0.2")).toBe("0.3");
    expect(show("= 2 * ( 3 + 4 ) - 1")).toBe("13");
  });

  it("uses the same row's cell for a column name, and a whole column inside a function", () => {
    const c = computeDoc(sheet);
    expect(c.values.map((r) => r[3])).toEqual([7.5, 40, 14]);
    expect(c.footer[3]).toBe(61.5);
    expect(show("=SUM(Qty)")).toBe("9");
    expect(show("=AVG(Price)")).toBe("6.5");
    expect(show("=MIN(Price)")).toBe("2.5");
    expect(show("=MAX(Price, 12)")).toBe("12");
    expect(show("=COUNT(Qty)")).toBe("3");
    expect(show("=Qty+Price")).toBe("5.5");
  });

  it("reads cells and ranges by letter and number, and columns whose names have spaces in brackets", () => {
    expect(show("=B1+C2")).toBe("13");
    expect(show("=SUM(B1:C2)")).toBe("19.5");
    expect(show("=SUM(b1:b3)")).toBe("9");
    const spaced = doc([{ name: "Armour Class", type: "number" }, { name: "P", type: "text" }], [[5, "=[Armour Class]*2"]]);
    expect(formatValue(computeDoc(spaced).values[0]![1])).toBe("10");
  });

  it("counts ticked rows, and rows that pass a test", () => {
    expect(show("=COUNTIF(Seen, TRUE)")).toBe("2");
    expect(show("=COUNTIF(Seen, FALSE)")).toBe("1");
    expect(show('=COUNTIF(Qty, ">=3")')).toBe("2");
    expect(show('=COUNTIF(Item, "orb")')).toBe("1");
    expect(show('=COUNTIF(Item, "<>Orb")')).toBe("2");
    expect(show("=COUNTIF(Qty, 4)")).toBe("1");
  });

  it("rounds, and chooses with IF", () => {
    expect(show("=ROUND(2.345, 2)")).toBe("2.35");
    expect(show("=ROUND(-2.5)")).toBe("-3");
    expect(show("=ROUND(1234.5, -2)")).toBe("1200");
    expect(show("=IF(Qty>2, 1, 0)")).toBe("1");
    expect(show('=IF(Item="Orb", "yes", "no")')).toBe("yes");
    expect(show("=IF(Seen, 5)")).toBe("5");
    expect(show("=IF(Qty>9, 5)")).toBe("FALSE");
  });

  it("lets a cell's own formula beat its column's, and a column formula fill rows added later", () => {
    const d = { ...sheet, rows: [...sheet.rows.slice(0, 2), { id: "r3", cells: ["Gem", 2, 7, "=99", true] }, { id: "r4", cells: ["New", 1, 1, null, false] }] };
    expect(computeDoc(d).values.map((r) => r[3])).toEqual([7.5, 40, 99, 1]);
  });

  it("shows an error in the cell, never throws", () => {
    expect(show("=1/0")).toBe("#DIV/0!");
    expect(show("=Nope+1")).toBe("#NAME?");
    expect(show("=FOO(1)")).toBe("#NAME?");
    expect(show("=1+")).toBe("#PARSE!");
    expect(show("=(1+2")).toBe("#PARSE!");
    expect(show("=1 2")).toBe("#PARSE!");
    expect(show("=1 $ 2")).toBe("#PARSE!");
    expect(show('="abc')).toBe("#PARSE!");
    expect(show("=Item+1")).toBe("#VALUE!");
    expect(show("=Z99")).toBe("#REF!");
    expect(show("=SUM(A1:Z99)")).toBe("#REF!");
    expect(show("=B1:B2")).toBe("#VALUE!");
    expect(show("=AVG(Item)")).toBe("#DIV/0!");
    expect(show("=ROUND()")).toBe("#VALUE!");
    expect(show("=IF(Item, 1, 2)")).toBe("#VALUE!");
    expect(show("=SUM()")).toBe("#VALUE!");
  });

  it("carries an error to the cells that use it, and says why", () => {
    const d = doc([{ name: "A", type: "number" }, { name: "B", type: "number" }], [["=1/0", "=A+1"], [2, "=SUM(A)"]]);
    const c = computeDoc(d);
    expect(errorOf(c.values[0]![1])?.code).toBe("#DIV/0!");
    expect(errorOf(c.values[1]![1])?.code).toBe("#DIV/0!");
    expect(errorOf(c.values[0]![0])?.why).toMatch(/zero/);
  });

  it("finds cycles, and a column formula that uses its own column", () => {
    const d = doc([{ name: "A", type: "number" }, { name: "B", type: "number" }], [["=B1", "=A1"]]);
    expect(computeDoc(d).values[0]!.map((v) => errorOf(v)?.code)).toEqual(["#CYCLE!", "#CYCLE!"]);
    const self = doc([{ name: "A", type: "number", formula: "=A+1" }], [[null]]);
    expect(errorOf(computeDoc(self).values[0]![0])?.code).toBe("#CYCLE!");
    const total = doc([{ name: "A", type: "number" }], [[1], ["=SUM(A)"]]);
    expect(errorOf(computeDoc(total).values[1]![0])?.code).toBe("#CYCLE!");
  });

  it("runs nothing but its own grammar: code in a formula is a name, a parse error or nothing", () => {
    for (const f of ['=constructor.constructor("return 1")()', "=process.exit()", "=globalThis", '=eval("1+1")', "=`1`", "=__proto__", "=toString", "=this", '=Function("return 7")()']) {
      expect(show(f)).toMatch(/^#(PARSE|NAME)/);
    }
  });

  it("survives absurd input", () => {
    expect(show(`=${"(".repeat(5000)}1${")".repeat(5000)}`)).toMatch(/^#/);
    expect(show(`=${"1+".repeat(5000)}1`)).toBe("#PARSE!");
    expect(show(`=${"-".repeat(3000)}1`)).toMatch(/^#/);
    expect(show("=1".padEnd(600, "0"))).toBe("#PARSE!");
    expect(show("=")).toBe("#PARSE!");
    expect(show("=SUM(" + "SUM(".repeat(60) + "1" + ")".repeat(61))).toMatch(/^#/);
  });

  it("turns a bad formula away with a reason before it is stored", () => {
    expect(formulaProblem(sheet, "=Qty*Price")).toBeUndefined();
    expect(formulaProblem(sheet, "=SUM(Qty)+B1")).toBeUndefined();
    expect(formulaProblem(sheet, "=Qty*Cost")).toMatch(/no column called "Cost".*\(columns: Item, Qty/);
    expect(formulaProblem(sheet, "=1+")).toMatch(/#PARSE!/);
    expect(formulaProblem(sheet, "=EVAL(1)")).toMatch(/no function called EVAL/);
  });

  it("names columns and formats numbers", () => {
    expect([0, 1, 25, 26, 27].map(columnLetters)).toEqual(["A", "B", "Z", "AA", "AB"]);
    expect(["a", "B", "z", "AA"].map(columnIndex)).toEqual([0, 1, 25, 26]);
    expect(formatValue(1 / 3)).toBe("0.333333");
    expect(formatValue(1e21)).toBe("1e+21");
    expect(formatValue(null)).toBe("");
    expect(formatValue(true)).toBe("TRUE");
  });
});
