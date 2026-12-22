import { describe, expect, it } from "vitest";
import { parseSheet, sheetOfThread } from "./sheet";

describe("numbers from the character sheet", () => {
  it("reads statements about resistances and life", () => {
    expect(parseSheet("my fire res is 25")).toEqual({ fire: 25 });
    expect(parseSheet("what about the increased skill speed and damage? my cold and fire resistance is around 25% my lightning is around 50")).toEqual({ cold: 25, fire: 25, lightning: 50 });
    expect(parseSheet("cold and fire around 25%, lightning around 50")).toEqual({ cold: 25, fire: 25, lightning: 50 });
    expect(parseSheet("I have 2400 life")).toEqual({ life: 2400 });
    expect(parseSheet("life is around 1,950, chaos res -30")).toEqual({ life: 1950, chaos: -30 });
    expect(parseSheet("all elemental resistances are 75")).toEqual({ fire: 75, cold: 75, lightning: 75 });
  });

  it("reads nothing from questions that state no number of the character", () => {
    expect(parseSheet("is this fire resistance ring good")).toBeUndefined();
    expect(parseSheet("how much life does a level 60 character have")).toBeUndefined();
    expect(parseSheet("is 25% fire resistance enough")).toBeUndefined();
    expect(parseSheet("what is the best helmet")).toBeUndefined();
    expect(parseSheet("my life regeneration is 12 per second")).toBeUndefined();
  });

  it("keeps the numbers for the thread, the newest statement of each winning", () => {
    expect(sheetOfThread(["any glaring fixes?", "my fire res is 25 and cold 25", "ok now fire is 40"])).toEqual({ fire: 40, cold: 25 });
    expect(sheetOfThread(["hello"])).toBeUndefined();
  });
});

describe("numbers given first", () => {
  it("reads '8% fire, 12% cold, 9% lightning' as the three numbers, and not a question about a number", async () => {
    const { parseSheet } = await import("./sheet");
    expect(parseSheet("8% fire, 12% cold, 9% lightning")).toEqual({ fire: 8, cold: 12, lightning: 9 });
    expect(parseSheet("is 25% fire resistance enough")).toBeUndefined();
    expect(parseSheet("I want 30% increased fire damage")).toBeUndefined();
  });
});
