import { describe, expect, it } from "vitest";
import { staticTokenHtml, tokenHtml } from "./questionBox";

describe("a token as markup", () => {
  const hostile = { id: 'a"><img src=x onerror=alert(1)>', name: `<script>alert("x")</script> & 'Doom'`, rarity: 'Rare" onmouseover="x', at: 0 };

  it("never puts an item's name, id or rarity into the markup unescaped", () => {
    for (const html of [tokenHtml(hostile), staticTokenHtml(hostile)]) {
      expect(html).not.toMatch(/<(script|img)/);
      expect(html).not.toMatch(/="[^"]*"[^ >]*"/);
      expect(html).toContain("&lt;script&gt;");
      expect(html.match(/</g)!.length).toBe(4);
    }
  });

  it("is not editable inside the box, and has the rarity as its class and the full name as its tooltip", () => {
    const html = tokenHtml({ id: "k1", name: "Doom Crown", rarity: "Rare", at: 0 });
    expect(html).toContain('contenteditable="false"');
    expect(html).toContain('data-id="k1"');
    expect(html).toContain('class="tok rarity-Rare"');
    expect(html).toContain('title="Doom Crown"');
    expect(staticTokenHtml({ name: "Doom Crown", rarity: "Rare" })).not.toContain("contenteditable");
  });
});
