import { afterEach, describe, expect, it, vi } from "vitest";

// Quitting destroys the icon window while its timer can still be due: the tick must not touch it ("Object has been destroyed").
const made: FakeWindow[] = [];
class FakeWindow {
  destroyed = false;
  webContents = { send: vi.fn() };
  constructor() {
    made.push(this);
  }
  private use(): void {
    if (this.destroyed) throw new TypeError("Object has been destroyed");
  }
  isDestroyed = () => this.destroyed;
  setAlwaysOnTop = () => this.use();
  loadFile = async () => undefined;
  once = vi.fn();
  setOpacity = vi.fn(() => this.use());
  setIgnoreMouseEvents = vi.fn(() => this.use());
  setBounds = vi.fn(() => this.use());
}
vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  ipcMain: { on: vi.fn() },
  screen: { on: vi.fn(), getAllDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }], getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
}));
vi.mock("./paths", () => ({ paths: { appDir: "." } }));
vi.mock("./testPlatform", () => ({ registerTestCommand: vi.fn(), setSimulatedCursor: vi.fn() }));
vi.mock("./settings", () => ({ getSettings: () => ({ showCompanionIcon: true }), saveSettings: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  made.length = 0;
});

async function started(inUse: () => boolean) {
  vi.useFakeTimers();
  const icon = await import("./companionIcon");
  icon.startCompanionIcon({
    platform: { simulated: false, present: vi.fn() } as never,
    panel: () => undefined,
    inputs: () => ({ answer: "none" as never, panelOpen: false }),
    inUse,
    toggle: vi.fn(),
    panelMoved: vi.fn(),
  });
  return icon;
}

describe("the icon's timer at quit", () => {
  it("a tick after the window is destroyed touches nothing and throws nothing", async () => {
    let inUse = true;
    await started(() => inUse);
    const w = made[0]!;
    vi.advanceTimersByTime(400);
    expect(w.setOpacity).toHaveBeenCalledWith(1);
    w.destroyed = true;
    inUse = false;
    expect(() => vi.advanceTimersByTime(2000)).not.toThrow();
  });

  it("stopping the icon (done at will-quit) cancels the timer", async () => {
    const icon = await started(() => true);
    icon.stopCompanionIcon();
    expect(vi.getTimerCount()).toBe(0);
  });
});
