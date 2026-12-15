import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("renders paragraphs, bold, italic and code, escaping HTML", () => {
    expect(renderMarkdown("**No.** It's *not* a `cost` <b>")).toBe(
      "<p><b>No.</b> It&#39;s <i>not</i> a <code>cost</code> &lt;b&gt;</p>",
    );
  });

  it("renders bullet and numbered lists, and headings", () => {
    expect(renderMarkdown("### Why\n- one\n- two\n\n1. first\n2. second")).toBe(
      "<h4>Why</h4><ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol>",
    );
  });

  it("renders tables", () => {
    expect(renderMarkdown("| Mod | Tier |\n|---|---|\n| Life | T2 |\n| Res | T5 |")).toBe(
      "<table><thead><tr><th>Mod</th><th>Tier</th></tr></thead><tbody><tr><td>Life</td><td>T2</td></tr><tr><td>Res</td><td>T5</td></tr></tbody></table>",
    );
  });

  it("copes with a half-streamed table", () => {
    expect(renderMarkdown("| Mod | Tier |")).toBe("<p>| Mod | Tier |</p>");
  });
});
