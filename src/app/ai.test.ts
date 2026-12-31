import { describe, expect, it, vi } from "vitest";

// The memory extraction (decision 0030) is a call of its own beside the answer. The provider factory is a spy: nothing reaches the network.
const calls = vi.hoisted(() => ({ createProvider: 0 }));

vi.mock("./settings", () => ({ getSettings: () => ({ model: "claude-haiku-5-5", webSearch: true }) }));
vi.mock("electron", () => ({ app: { getPath: () => ".", getAppPath: () => ".", setPath: () => undefined, isPackaged: false, on: () => undefined, requestSingleInstanceLock: () => true }, safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => "" } }));
vi.mock("../answer/providers", () => ({
  createProvider: () => {
    calls.createProvider++;
    return { chat: () => Promise.reject(new Error("no network in tests")) };
  },
  checkKey: async () => undefined,
}));

const { startMemoryExtraction } = await import("./ai");

describe("the memory extraction", () => {
  const backend = { playerMessages: ["I play a Monk"], items: () => [], now: () => 0, character: () => undefined, read: () => ({ version: 1, companion: {}, characters: {}, unassigned: {} }), write: () => undefined, changes: { saved: [], refused: [], forgotten: [], undo: [], tried: false, corrected: false } };

  it("is started only for a message that states something", async () => {
    expect(startMemoryExtraction({ backend: backend as never, question: "how does bleed work?", previous: [] })).toBeUndefined();
    expect(calls.createProvider).toBe(0);
    const pending = startMemoryExtraction({ backend: backend as never, question: "I play a Monk, how do I scale freeze?", previous: [] });
    expect(pending).toBeDefined();
    expect(calls.createProvider).toBe(1);
    await pending;
  });
});
