import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ID, resolveModel } from "../answer/models";
import type { ProviderId } from "../answer/types";
import { needsSetup, usableModelId } from "./setup";

const keys =
  (...have: ProviderId[]) =>
  (p: ProviderId): boolean =>
    have.includes(p);

describe("setup gating", () => {
  it("asks for setup only when no provider has a key", () => {
    expect(needsSetup(keys())).toBe(true);
    expect(needsSetup(keys("anthropic"))).toBe(false);
    expect(needsSetup(keys("openai"))).toBe(false);
  });

  it("keeps the chosen model when its provider has a key, or when there is no key at all", () => {
    expect(usableModelId("claude-sonnet-5-5", keys("anthropic", "openai"))).toBe("claude-sonnet-5-5");
    expect(usableModelId("gpt-5-mini", keys("openai"))).toBe("gpt-5-mini");
    expect(usableModelId("claude-sonnet-5-5", keys())).toBe("claude-sonnet-5-5");
  });

  it("moves to a provider that has a key", () => {
    expect(resolveModel(usableModelId(DEFAULT_MODEL_ID, keys("openai"))).provider).toBe("openai");
    expect(usableModelId("gpt-5", keys("anthropic"))).toBe(DEFAULT_MODEL_ID);
  });
});
