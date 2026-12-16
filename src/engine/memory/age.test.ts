import { describe, expect, it } from "vitest";
import { ageText, mayHaveChanged, provenanceText, tierOf } from "./age";
import { DAY, HOUR, NOW } from "./testing";

const at = (ago: number, level?: number) => ({ learnedAt: NOW - ago, ...(level !== undefined ? { level } : {}) });

describe("tierOf", () => {
  it("is recent within 24 hours and 2 levels", () => {
    expect(tierOf(at(2 * HOUR, 40), NOW, 42)).toBe("recent");
    expect(tierOf(at(24 * HOUR, 40), NOW, 42)).toBe("recent");
  });
  it("is aging past either recent limit, up to 7 days and 5 levels", () => {
    expect(tierOf(at(24 * HOUR + 1, 40), NOW, 40)).toBe("aging");
    expect(tierOf(at(HOUR, 40), NOW, 43)).toBe("aging");
    expect(tierOf(at(7 * DAY, 40), NOW, 45)).toBe("aging");
  });
  it("is old past either aging limit", () => {
    expect(tierOf(at(7 * DAY + 1, 40), NOW, 40)).toBe("old");
    expect(tierOf(at(HOUR, 40), NOW, 46)).toBe("old");
  });
  it("uses time alone when a level is unknown", () => {
    expect(tierOf(at(HOUR), NOW, 99)).toBe("recent");
    expect(tierOf(at(HOUR, 10), NOW)).toBe("recent");
    expect(tierOf(at(3 * DAY), NOW)).toBe("aging");
    expect(tierOf(at(8 * DAY), NOW)).toBe("old");
  });
  it("never counts a lower level now as levels gained", () => {
    expect(tierOf(at(HOUR, 50), NOW, 30)).toBe("recent");
  });
  it("treats a clock that went backwards as aging, not recent", () => {
    expect(tierOf({ learnedAt: NOW + HOUR, level: 42 }, NOW, 42)).toBe("aging");
    expect(tierOf({ learnedAt: NOW + 400 * DAY }, NOW)).toBe("aging");
    expect(tierOf({ learnedAt: NOW + HOUR, level: 10 }, NOW, 50)).toBe("old");
  });
});

describe("text", () => {
  it("says how long ago", () => {
    expect(ageText(NOW - 10_000, NOW)).toBe("just now");
    expect(ageText(NOW - 5 * 60_000, NOW)).toBe("5 minutes ago");
    expect(ageText(NOW - HOUR, NOW)).toBe("1 hour ago");
    expect(ageText(NOW - 2 * HOUR, NOW)).toBe("2 hours ago");
    expect(ageText(NOW - 12 * DAY, NOW)).toBe("12 days ago");
    expect(ageText(NOW + DAY, NOW)).toBe("just now");
  });
  it("gives provenance with the level", () => {
    expect(provenanceText({ source: "shown", learnedAt: NOW - 2 * HOUR, level: 42 }, NOW)).toBe("shown 2 hours ago at level 42");
    expect(provenanceText({ source: "told", learnedAt: NOW - 2 * HOUR }, NOW)).toBe("told 2 hours ago");
  });
  it("notes durable entries after 30 days", () => {
    expect(mayHaveChanged({ learnedAt: NOW - 30 * DAY }, NOW)).toBe(false);
    expect(mayHaveChanged({ learnedAt: NOW - 30 * DAY - 1 }, NOW)).toBe(true);
  });
});
