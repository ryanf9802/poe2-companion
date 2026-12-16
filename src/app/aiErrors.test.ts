import { describe, expect, it } from "vitest";
import { friendlyAiError } from "./aiErrors";

const sdk = (status: number, type: string, message: string) => Object.assign(new Error(`${status} {"type":"error","error":{"type":"${type}","message":"${message}"}}`), { status, error: { type: "error", error: { type, message } } });

describe("friendlyAiError", () => {
  it("explains a rejected key, differently when checking a key", () => {
    expect(friendlyAiError(sdk(401, "authentication_error", "invalid x-api-key"))).toMatch(/Check it in Settings/);
    expect(friendlyAiError(sdk(401, "authentication_error", "invalid x-api-key"), true)).toMatch(/copied the whole key/);
  });
  it("explains no credit, from Anthropic and from OpenAI", () => {
    expect(friendlyAiError(sdk(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."))).toMatch(/no credit left/);
    expect(friendlyAiError(Object.assign(new Error("429 You exceeded your current quota"), { status: 429, code: "insufficient_quota" }))).toMatch(/no credit left/);
  });
  it("explains limits, outages and no network", () => {
    expect(friendlyAiError(sdk(429, "rate_limit_error", "slow down"))).toMatch(/too many requests/);
    expect(friendlyAiError(sdk(529, "overloaded_error", "Overloaded"))).toMatch(/having trouble/);
    expect(friendlyAiError(new Error("Connection error. fetch failed ENOTFOUND api.anthropic.com"))).toMatch(/internet/);
  });
  it("leaves other errors as they are", () => {
    expect(friendlyAiError(new Error("Game data is still loading."))).toBeUndefined();
  });
});
