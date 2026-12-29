import { describe, expect, it, vi } from "vitest";
import { armAtKeydown } from "./arm";

describe("armAtKeydown", () => {
  it("never touches the microphone of a player who hasn't used voice, tap or hold", async () => {
    const send = vi.fn();
    armAtKeydown(false, 1, Promise.resolve("tap"), send);
    armAtKeydown(false, 2, Promise.resolve("hold"), send);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
  });

  it("opens it at once for one who has, and lets go after a tap", async () => {
    const send = vi.fn();
    armAtKeydown(true, 5, Promise.resolve("tap"), send);
    expect(send.mock.calls).toEqual([["arm", 5]]);
    await Promise.resolve();
    expect(send.mock.calls).toEqual([["arm", 5], ["discard"]]);
  });

  it("keeps it open for a hold", async () => {
    const send = vi.fn();
    armAtKeydown(true, 5, Promise.resolve("hold"), send);
    await Promise.resolve();
    expect(send.mock.calls).toEqual([["arm", 5]]);
  });
});
