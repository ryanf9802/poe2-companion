import { describe, expect, it } from "vitest";
import { systemPromptFor } from "./prompt";
import { BUILD_TOOL, describeLookup, makeToolRunner, toolsFor } from "./tools";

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
    expect(systemPromptFor(true, true)).not.toContain("Path of Building). The <character>");
  });
});
