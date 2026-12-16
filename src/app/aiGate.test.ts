import { beforeEach, describe, expect, it, vi } from "vitest";

// While the player has AI off, no path may reach an AI provider, with a key saved. The provider factory and the key check are spies.
const state = vi.hoisted(() => ({ settings: { aiOff: false, model: "claude-haiku-5-5", webSearch: true } as Record<string, unknown> }));
const calls = vi.hoisted(() => ({ createProvider: 0, checkKey: 0, chat: 0 }));

vi.mock("./settings", () => ({ getSettings: () => state.settings }));
vi.mock("electron", () => ({ app: { getPath: () => ".", getAppPath: () => ".", setPath: () => undefined, isPackaged: false, on: () => undefined, requestSingleInstanceLock: () => true }, safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => "" } }));
vi.mock("../answer/providers", () => ({
  createProvider: () => {
    calls.createProvider++;
    return { chat: () => (calls.chat++, Promise.reject(new Error("no network in tests"))) };
  },
  checkKey: async () => void calls.checkKey++,
}));

const { AiOffError, aiIsOff, providerFor, requireAi } = await import("./aiGate");
const { ask, currentModel, startMemoryExtraction } = await import("./ai");
const { setApiKey } = await import("./keys");

beforeEach(() => {
  state.settings = { aiOff: false, model: "claude-haiku-5-5", webSearch: true };
  calls.createProvider = calls.checkKey = calls.chat = 0;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-saved";
});

describe("AI off", () => {
  it("is off only when the setting says so, and older settings (no aiOff) mean on", () => {
    state.settings = { model: "claude-haiku-5-5" };
    expect(aiIsOff()).toBe(false);
    state.settings = { aiOff: true, model: "claude-haiku-5-5" };
    expect(aiIsOff()).toBe(true);
  });

  it("keeps the chosen model while off", () => {
    state.settings = { aiOff: true, model: "claude-haiku-5-5" };
    expect(currentModel().id).toBe("claude-haiku-5-5");
  });

  it("makes no provider while off, with a key saved", () => {
    state.settings = { ...state.settings, aiOff: true };
    expect(() => providerFor(currentModel(), {})).toThrow(AiOffError);
    expect(() => requireAi("Memory")).toThrow(/Memory is off/);
    expect(calls.createProvider).toBe(0);
  });

  it("answers no question while off: not even a provider is made", async () => {
    state.settings = { ...state.settings, aiOff: true };
    await expect(ask({ history: [], question: "q", onLookup: () => undefined } as never)).rejects.toBeInstanceOf(AiOffError);
    expect(calls.createProvider).toBe(0);
    expect(calls.chat).toBe(0);
  });

  it("checks no key while off", async () => {
    state.settings = { ...state.settings, aiOff: true };
    await expect(setApiKey("anthropic", "sk-ant-new")).rejects.toBeInstanceOf(AiOffError);
    expect(calls.checkKey).toBe(0);
  });

  it("works as before when on", async () => {
    expect(providerFor(currentModel(), {})).toBeTruthy();
    expect(calls.createProvider).toBe(1);
    await expect(setApiKey("anthropic", "sk-ant-new")).rejects.toThrow(/Secure storage/);
    expect(calls.checkKey).toBe(1);
  });
});

describe("AI off and the memory extraction", () => {
  const backend = { playerMessages: ["I play a Monk"], items: () => [], now: () => 0, character: () => undefined, read: () => ({ version: 1, companion: {}, characters: {}, unassigned: {} }), write: () => undefined, changes: { saved: [], refused: [], forgotten: [], undo: [], tried: false, corrected: false } };
  const start = () => startMemoryExtraction({ backend: backend as never, question: "I play a Monk, how do I scale freeze?", previous: [] });

  it("isn't started while AI is off: no provider is made and nothing is sent, with a key saved", async () => {
    state.settings = { aiOff: true, model: "claude-haiku-5-5" };
    expect(start()).toBeUndefined();
    expect(calls.createProvider).toBe(0);
    expect(calls.chat).toBe(0);
  });

  it("is started with AI on, through the one gate, and only for a message that states something", async () => {
    expect(startMemoryExtraction({ backend: backend as never, question: "how does bleed work?", previous: [] })).toBeUndefined();
    expect(calls.createProvider).toBe(0);
    const pending = start();
    expect(pending).toBeDefined();
    expect(calls.createProvider).toBe(1);
    await pending;
  });
});
