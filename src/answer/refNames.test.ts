import { describe, expect, it } from "vitest";
import { nameRefs, refStreamer } from "./refNames";

const two = [{ ref: "item1", name: "Bramble Needle" }, { ref: "item2", name: "Doom Saw" }];
const same = [{ ref: "item1", name: "Doom Saw" }, { ref: "item2", name: "Doom Saw" }, { ref: "item3", name: "Ring" }];

describe("naming refs in an answer", () => {
  it("replaces a ref, bold or not, in any case, keeping possessives", () => {
    expect(nameRefs("**Yes: item2 hits harder.**", two)).toBe("**Yes: Doom Saw hits harder.**");
    expect(nameRefs("**item2** has 109.4 DPS; ITEM1's roll is worse.", two)).toBe("**Doom Saw** has 109.4 DPS; Bramble Needle's roll is worse.");
  });

  it("collapses a name and its ref together", () => {
    expect(nameRefs("item2 (Doom Saw) wins; Doom Saw (item2) again; item1 (Bramble Needle)", two)).toBe("Doom Saw wins; Doom Saw again; Bramble Needle");
  });

  it("leaves markers and unknown refs alone", () => {
    expect(nameRefs("item5 is unknown.\n\n[[compare:item2,item1]]\n\n[[item:item2]]", two)).toBe("item5 is unknown.\n\n[[compare:item2,item1]]\n\n[[item:item2]]");
  });

  it("writes an echoed [item1: Name] as the name", () => {
    expect(nameRefs("Compare [item1: Bramble Needle] now.", two)).toBe("Compare Bramble Needle now.");
  });

  it("tells same-named items apart by order, with a capital at a sentence start", () => {
    expect(nameRefs("item2 is better than item1. The ring (item3) is fine.", same)).toBe("The second Doom Saw is better than the first Doom Saw. The Ring is fine.");
    expect(nameRefs("- item1 wins\nitem2 (Doom Saw) loses, item3's roll", same)).toBe("- The first Doom Saw wins\nThe second Doom Saw loses, Ring's roll");
  });

  it("does nothing with no items", () => {
    expect(nameRefs("item1", [])).toBe("item1");
  });
});

describe("naming refs while streaming", () => {
  const run = (chunks: string[], items = two): string => {
    const s = refStreamer(items);
    return chunks.map((c) => s.push(c)).join("") + s.flush();
  };

  it("never shows a raw ref, including one split across chunks, and matches the final text", () => {
    const text = "**Yes: item2 (Doom Saw) hits harder** than item1.";
    const seen: string[] = [];
    const s = refStreamer(two);
    let out = "";
    for (const c of text.match(/.{1,3}/g)!) {
      out += s.push(c);
      seen.push(out);
    }
    out += s.flush();
    expect(seen.every((x) => !/item\d/i.test(x))).toBe(true);
    expect(out).toBe(nameRefs(text, two));
  });

  it("handles a name and its ref in parentheses split anywhere", () => {
    expect(run(["Doom Saw (it", "em2) wins"])).toBe("Doom Saw wins");
    expect(run(["it", "em", "2 (Doom", " Saw) wins"])).toBe("Doom Saw wins");
  });

  it("lets an unknown ref through once the text ends", () => {
    expect(run(["see item", "5 now"])).toBe("see item5 now");
  });
});
