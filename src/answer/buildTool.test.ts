import { describe, expect, it } from "vitest";
import { buildMessages, systemPromptFor } from "./prompt";
import { BUILD_TOOL, buildLookups, describeLookup, makeToolRunner, toolsFor } from "./tools";

describe("the build tool", () => {
  it("is offered when asked for, with a short description", () => {
    expect(toolsFor(true, true, true).map((t) => t.name)).toContain("build");
    expect(toolsFor(true, true).map((t) => t.name)).not.toContain("build");
    expect(BUILD_TOOL.description.length).toBeLessThan(900);
    expect(describeLookup("build", { section: "skills" })).toBe("Checking your build (skills)");
  });

  it("says how to add a build when there is none", async () => {
    const run = makeToolRunner({ wiki: undefined as never, rates: undefined as never });
    expect(await run({ id: "1", name: "build", input: { section: "stats" } })).toContain('Settings in poe2c, "Path of Building"');
  });

  it("comes with the rules about looking things up, only then", () => {
    expect(systemPromptFor(true, true, false, true)).toContain("Never say you can't see");
    expect(systemPromptFor(true, true, false, true)).toContain("change area in game, import again in PoB and save");
    expect(systemPromptFor(true, true)).not.toContain("Path of Building). The <character>");
  });
});

describe("notes of earlier build lookups", () => {
  it("are one short line each, without repeats or failures", () => {
    expect(buildLookups([{ name: "build", input: { section: "items", filter: "weapon" } }, { name: "build", input: { section: "passives" } }, { name: "build", input: { section: "passives" } }, { name: "search_wiki", input: {} }, { name: "build", input: { section: "raw" }, error: "x" }])).toEqual(['items "weapon"', "passives"]);
  });

  it("go under the earlier question they were made for", () => {
    const messages = buildMessages({ question: "and now?", history: [{ role: "user", content: "q1", lookups: ["passives"] }, { role: "assistant", content: "a1" }], buildMatches: "- Weapon: x" });
    expect(messages[0]).toMatchObject({ text: "q1\n(Looked up in the build for this question: passives.)" });
    expect(messages.at(-1)).toMatchObject({ text: expect.stringContaining("<build_matches>\n- Weapon: x\n</build_matches>") });
  });
});
