import { describe, expect, it } from "vitest";
import { ScriptedProvider } from "./providers/scripted";
import { directionsNudge, inventedDirections } from "./directions";
import { isWorldLocationQuestion, lookupKindOf, lookupNote } from "./lookupKind";
import { runLoop } from "./loop";

describe("directions in an answer", () => {
  it("flags compass points and screen corners no source has", () => {
    expect(inventedDirections("**It's on the Atlas, northeast of the starting point.**", "Reliquary keys are used through the Atlas.")).toEqual(["northeast"]);
    expect(inventedDirections("It is in the top-left corner.", "the panel opens in a window")).toEqual(["top-left corner"]);
    expect(inventedDirections("Head south, then West.", "nothing")).toEqual(["south", "west"]);
  });
  it("lets through a direction a source gives, however it is spelled", () => {
    expect(inventedDirections("It is north-east of town.", "The vault lies Northeast of the town.")).toEqual([]);
    expect(inventedDirections("It is in the Eastern Road.", "Area: Eastern Road")).toEqual([]);
  });
  it("leaves answers with no direction alone", () => {
    expect(inventedDirections("**You reach it from the Atlas.**", "")).toEqual([]);
  });
  it("asks once, and keeps an answer whose directions a tool result gave", async () => {
    const provider = new ScriptedProvider([{ text: "**It's northeast of the start.**", stop: "answered" }, { text: "**It is reached from the Atlas.**", stop: "answered" }] as never);
    const out = await runLoop({ provider, system: "s", messages: [{ role: "user", text: "where is the vault?" }], tools: [], run: async () => "", maxTokens: 100, checkDirections: true });
    expect(out.warnings.some((w) => /directions no source gives \(northeast\)/.test(w))).toBe(true);
    expect(provider.requests[1]!.messages.at(-1)).toMatchObject({ text: directionsNudge(["northeast"]) });
    expect(out.text).toBe("**It is reached from the Atlas.**");
    const kept = new ScriptedProvider([{ text: "**It's northeast of the start.**", stop: "answered" }] as never);
    const same = await runLoop({ provider: kept, system: "s", messages: [{ role: "user", text: "the wiki says the vault is northeast of the start; where is it?" }], tools: [], run: async () => "", maxTokens: 100, checkDirections: true });
    expect(same.rounds).toBe(1);
  });
});

describe("a question about where something is in the world", () => {
  it("is a lookup kind with a note that bans invented directions", () => {
    expect(isWorldLocationQuestion("where is the reliquary vault")).toBe(true);
    expect(isWorldLocationQuestion("where's the reliquary vault?")).toBe(true);
    // Where to get an item or currency is for the item tools and the wiki, not this note.
    expect(isWorldLocationQuestion("where can I find a waypoint in act 2?")).toBe(false);
    expect(isWorldLocationQuestion("what is the reliquary vault")).toBe(false);
    expect(lookupKindOf("where is the reliquary vault", [])).toBe("place");
    expect(lookupKindOf("where do I see my stun threshold", [])).toBe("screen");
    expect(lookupNote("place")).toMatch(/Never give compass directions/);
  });
});
