import { describe, expect, it } from "vitest";
import { applyPlayerEdit, createDoc, failed, updateDoc, type Doc } from "../../engine/docs";
import { chipHtml, docHtml, docStubHtml, docSummary, docText, FILTER_FROM } from "./docView";

const ok = <T>(r: T | { error: string }): T => {
  if (failed(r)) throw new Error(r.error);
  return r;
};
const list = (n = 3, extra = {}): Doc => ok(createDoc([], { title: "Armour <1>", kind: "list", columns: [{ name: "Name" }, { name: "Level", type: "number" }], check: "Seen", copyColumn: "Name", rows: Array.from({ length: n }, (_, i) => ({ Name: `Base "${i + 1}"`, Level: i })), ...extra }, 1)).doc;

describe("a document as the panel draws it", () => {
  it("draws a checkbox and a Copy button per row, with the header in a table of its own", () => {
    const html = docHtml(list());
    expect(html.match(/<input type="checkbox"/g)).toHaveLength(3);
    expect(html.match(/class="mcopy"/g)).toHaveLength(3);
    expect(html).toContain('data-copy="Base &quot;1&quot;"');
    expect(html).toContain('data-doc="d1" data-row="r2" data-col="Seen"');
    expect(html).toContain("<thead>");
    expect(html).toContain("Armour &lt;1&gt;");
    expect(html).not.toContain("Armour <1>");
    expect(html).toContain("0 of 3 seen");
    expect(html).not.toContain("doc-filter");
  });

  it("shows ticked rows as ticked and counts them", () => {
    const d = applyPlayerEdit([list()], "d1", { row: "r2", column: "Seen", value: true }, 2)[0]!;
    const html = docHtml(d);
    expect(html.match(/ checked/g)).toHaveLength(1);
    expect(html).toContain('class="done"');
    expect(docSummary(d)).toBe("1 of 3 seen");
  });

  it("gives a long list a filter box and rows to filter on", () => {
    const html = docHtml(list(FILTER_FROM));
    expect(html).toContain('class="doc-filter"');
    expect(html).toContain('data-find="base &quot;3&quot; 2"');
  });

  it("draws a sheet with row numbers, column letters, computed cells, errors and a footer", () => {
    const d = ok(createDoc([], { title: "S", kind: "sheet", columns: [{ name: "Qty", type: "number" }, { name: "Cost", type: "number", formula: "=Qty*2", footer: "=SUM(Cost)" }, { name: "Bad", formula: "=1/0" }], rows: [{ Qty: 3 }, { Qty: 4 }] }, 1)).doc;
    const html = docHtml(d);
    expect(html).toContain("<small>A</small> Qty");
    expect(html).toContain('<td class="rn">2</td>');
    expect(html).toContain('class="nm">6</td>');
    expect(html).toContain('<tfoot>');
    expect(html).toContain('class="nm">14</td>');
    expect(html).toContain('class="nm err" title="divided by zero">#DIV/0!');
    expect(html).not.toContain("mcopy");
    expect(html).not.toContain('type="checkbox"');
  });

  it("copies the whole thing as text, ticks as x and formulas as values", () => {
    const d = ok(updateDoc(applyPlayerEdit([list(2)], "d1", { row: "r1", column: "Seen", value: true }, 2), "d1", { add_columns: [{ name: "Dbl", formula: "=Level*2", footer: "=SUM(Dbl)" }] }, 3)).doc;
    expect(docText(d)).toBe('Seen\tName\tLevel\tDbl\nx\tBase "1"\t0\t0\n\tBase "2"\t1\t2\n\t\t\t2');
  });

  it("draws grouped rows under header lines with the count, without the group as a column, and short numeric headers", () => {
    const d = ok(createDoc([], { title: "G", kind: "list", columns: [{ name: "Name" }, { name: "Level", type: "number" }, { name: "Armour", type: "number" }, { name: "Type" }], check: "Seen", copyColumn: "Name", groupColumn: "Type", rows: [{ Name: "A", Type: "Strength" }, { Name: "B", Type: "Strength" }, { Name: "C", Type: "Dexterity" }] }, 1)).doc;
    const html = docHtml(d);
    expect(html.match(/class="grp"/g)).toHaveLength(2);
    expect(html).toContain('<td colspan="5">Strength <small>2</small></td>');
    expect(html).not.toContain(">Type</th>");
    expect(html).toContain(">Lv</th>");
    expect(html).toContain(">Arm</th>");
    expect(html).toContain('title="Armour"');
    expect(html).toContain('data-find="a strength"');
    expect(docText(d).split("\n")[0]).toBe("Seen\tName\tLevel\tArmour\tType");
  });

  it("shows a chip in the thread: title, progress and Open, and nothing of the table", () => {
    const d = applyPlayerEdit([list(5)], "d1", { row: "r1", column: "Seen", value: true }, 2)[0]!;
    const html = chipHtml(d);
    expect(html).toContain('class="docchip"');
    expect(html).toContain('data-doc="d1"');
    expect(html).toContain("Armour &lt;1&gt;");
    expect(html).toContain("1 of 5 seen");
    expect(html).toContain(">Open</button>");
    expect(html).not.toContain("<table");
    const sheet = ok(createDoc([], { title: "S", kind: "sheet", columns: [{ name: "A" }], rows: [{ A: "x" }, { A: "y" }, { A: "z" }] }, 1)).doc;
    expect(chipHtml(sheet)).toContain("3 rows");
  });

  it("stands a line where an older answer held the document", () => {
    expect(docStubHtml(list())).toContain("shown under the latest answer");
  });
});
