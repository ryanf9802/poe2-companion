import { describe, expect, it } from "vitest";
import { cleanWikitext, wikitextToSections } from "./clean";

// Excerpts of real poe2wiki.net wikitext (CC BY-NC-SA 3.0).
const EFFICIENCY_II = `{{Item
|rarity_id                               = normal
|name                                    = Efficiency II
|class_id                                = Support Skill Gem
|gem_tags                                = Support
|gem_description                         = Supports any skill, making it cost less to use. Cannot support skills which
reserve [[Spirit]].
|static_cost_multiplier                  = 100
|stat_text                               = Supported Skills have 40% less Cost
|release_version                         = 0.3.0
}}

'''Efficiency II''' is a [[support gem]].

__TOC__

==Skill functions and interactions==


{{Item acquisition}}

==Version history==
{{Version history table header}}
{{Version history table row|0.3.0|
* Introduced to the game.
}}
{{Version history table end}}

{{Navbox Skills}}
{{sister|poewiki=Inspiration Support}}`;

const GLORY = `{{Keyword infobox|Glory}}
'''Glory''' is a [[conditional]] resource required to use for certain [[skill]]s.

==Mechanics==
Skills cannot gain Glory while it is active, except for [[Banner]] skills. See {{il|Efficiency II}} and [[Weapon set|weapon sets]].<ref>https://example.com</ref>

==Related skills==
{{Skill table
|where = items.class_id IN ("Active Skill Gem")
}}

==References==
{{reflist}}

[[Category:Resources]]`;

describe("cleanWikitext", () => {
  it("expands links and drops formatting, refs and categories", () => {
    const text = cleanWikitext(GLORY);
    expect(text).toContain("Glory is a conditional resource required to use for certain skills.");
    expect(text).toContain("See Efficiency II and weapon sets.");
    expect(text).not.toMatch(/\[\[|\]\]|'''|<ref|Category|example\.com/);
  });

  it("drops query templates entirely", () => {
    expect(cleanWikitext(GLORY)).not.toMatch(/items\.class_id|Skill table|Keyword infobox/);
  });

  it("converts tables to rows of cells", () => {
    const text = cleanWikitext(`{| class="wikitable"\n! Type !! Value\n|-\n| [[Armour]] || {{yes}}\n|-\n| style="x" | Evasion || {{no}}\n|}`);
    expect(text).toContain("Type | Value");
    expect(text).toContain("Armour | Yes");
    expect(text).toContain("Evasion | No");
  });

  it("keeps version history rows with their version", () => {
    const text = cleanWikitext("{{Version history table row|0.4.0c|\n* Glory generation now has a 0.5 second cooldown per enemy.\n}}");
    expect(text).toContain("(0.4.0c) Glory generation now has a 0.5 second cooldown per enemy.");
  });
});

describe("wikitextToSections", () => {
  it("turns the item infobox into a summary with the gem's real effect", () => {
    const sections = wikitextToSections(EFFICIENCY_II);
    expect(sections[0]!.heading).toBe("Summary");
    expect(sections[0]!.text).toContain("Efficiency II (Support Skill Gem)");
    expect(sections[0]!.text).toContain("Supports any skill, making it cost less to use. Cannot support skills which reserve Spirit.");
    expect(sections[0]!.text).toContain("Effects: Supported Skills have 40% less Cost");
    expect(sections.find((s) => s.heading === "Overview")!.text).toContain("Efficiency II is a support gem.");
  });

  it("drops empty sections and reference sections", () => {
    const headings = wikitextToSections(GLORY).map((s) => s.heading);
    expect(headings).toEqual(["", "Mechanics"]);
  });

  it("labels nested headings with their parents", () => {
    const sections = wikitextToSections("Intro.\n\n==Mechanics==\nBody.\n\n===Formula===\nFormula text.");
    expect(sections.map((s) => s.heading)).toEqual(["", "Mechanics", "Mechanics > Formula"]);
  });

  it("splits long sections into chunks under the size limit", () => {
    const paragraph = "A sentence about armour and evasion. ".repeat(20).trim();
    const sections = wikitextToSections(`==Long==\n${Array(6).fill(paragraph).join("\n\n")}`);
    expect(sections.length).toBeGreaterThan(1);
    expect(sections.every((s) => s.text.length <= 1200 && s.heading === "Long")).toBe(true);
  });

  it("ignores redirects", () => {
    expect(wikitextToSections("#REDIRECT [[Stun]]")).toEqual([]);
  });
});
