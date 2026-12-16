import { describe, expect, it } from "vitest";
import { updateBar, versionLine } from "./updateText";

describe("updateBar", () => {
  it("offers the restart while an update waits", () => expect(updateBar({ version: "0.2.0", status: "ready", ready: "0.2.1" })).toEqual({ text: "Update 0.2.1 ready", restart: true }));
  it("says once that the app updated", () => expect(updateBar({ version: "0.2.1", status: "current", updatedLine: "Updated to 0.2.1" })).toEqual({ text: "Updated to 0.2.1", restart: false }));
  it("is silent otherwise", () => expect(updateBar({ version: "0.2.1", status: "unknown" })).toBeUndefined());
});

describe("versionLine", () => {
  it("says up to date", () => expect(versionLine({ version: "0.2.1", status: "current" })).toBe("Version 0.2.1 · up to date"));
  it("shows only the version when the check didn't work", () => expect(versionLine({ version: "0.2.1", status: "unknown" })).toBe("Version 0.2.1"));
  it("shows a waiting update", () => expect(versionLine({ version: "0.2.0", status: "ready", ready: "0.2.1" })).toBe("Version 0.2.0 · update 0.2.1 ready to install"));
});
