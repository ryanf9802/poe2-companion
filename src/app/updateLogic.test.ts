import { describe, expect, it } from "vitest";
import { installBlocker, isOffline, mayInstallNow, QUIET_MS, quietSince, updatedLine, type InstallInputs } from "./updateLogic";

const ok: InstallInputs = { downloaded: true, gameRunning: false, panelOpen: false, answering: false };

describe("installBlocker", () => {
  it("allows an install when nothing stands in the way", () => expect(installBlocker(ok)).toBeUndefined());
  it("waits for a download", () => expect(installBlocker({ ...ok, downloaded: false })).toBe("none-downloaded"));
  it("never installs while the game runs, focused or not", () => expect(installBlocker({ ...ok, gameRunning: true })).toBe("game"));
  it("waits for the panel to close", () => expect(installBlocker({ ...ok, panelOpen: true })).toBe("panel"));
  it("waits for an answer", () => expect(installBlocker({ ...ok, answering: true })).toBe("answer"));
});

describe("mayInstallNow", () => {
  it("needs the quiet state to hold for a minute", () => {
    let since = quietSince(undefined, ok, 1000);
    expect(since).toBe(1000);
    expect(mayInstallNow(since, ok, 1000 + QUIET_MS - 1)).toBe(false);
    since = quietSince(since, ok, 1000 + QUIET_MS);
    expect(since).toBe(1000);
    expect(mayInstallNow(since, ok, 1000 + QUIET_MS)).toBe(true);
  });
  it("starts the minute again after a break", () => {
    let since = quietSince(undefined, ok, 0);
    since = quietSince(since, { ...ok, gameRunning: true }, 50_000);
    expect(since).toBeUndefined();
    since = quietSince(since, ok, 55_000);
    expect(mayInstallNow(since, ok, 55_000 + QUIET_MS - 1)).toBe(false);
    expect(mayInstallNow(since, ok, 55_000 + QUIET_MS)).toBe(true);
  });
  it("is false at once if something blocks, even after a long quiet", () => {
    expect(mayInstallNow(0, { ...ok, panelOpen: true }, 10 * QUIET_MS)).toBe(false);
    expect(mayInstallNow(undefined, ok, 10 * QUIET_MS)).toBe(false);
  });
});

describe("updatedLine", () => {
  it("is shown after an update", () => expect(updatedLine("0.2.0", "0.2.1")).toBe("Updated to 0.2.1"));
  it("is not shown on a first install", () => expect(updatedLine(undefined, "0.2.1")).toBeUndefined());
  it("is not shown on an ordinary start", () => expect(updatedLine("0.2.1\n", "0.2.1")).toBeUndefined());
  it("ignores an empty marker", () => expect(updatedLine("  ", "0.2.1")).toBeUndefined());
});

describe("isOffline", () => {
  it("recognises a missing network", () => {
    expect(isOffline("net::ERR_INTERNET_DISCONNECTED")).toBe(true);
    expect(isOffline("getaddrinfo ENOTFOUND github.com")).toBe(true);
  });
  it("leaves other errors alone", () => expect(isOffline("Cannot parse latest.yml")).toBe(false));
});
