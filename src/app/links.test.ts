import { describe, expect, it } from "vitest";
import { KEY_PAGES, linkAllowed } from "./links";

describe("links", () => {
  it("allows the two key pages and nothing else off the list", () => {
    for (const url of Object.values(KEY_PAGES)) expect(linkAllowed(url, new Set())).toBe(true);
    expect(linkAllowed("https://console.anthropic.com/evil", new Set())).toBe(false);
    expect(linkAllowed("https://example.com/", new Set())).toBe(false);
  });
});
