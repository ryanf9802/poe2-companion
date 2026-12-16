import { describe, expect, it } from "vitest";
import { Limiter, parseLimits, parseRetryAfter } from "./limits";

const headers = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null });

describe("parseLimits", () => {
  it("reads every rule and the server's own count", () => {
    const h = headers({
      "x-rate-limit-rules": "Ip,Account",
      "x-rate-limit-ip": "5:5:10,15:90:60",
      "x-rate-limit-ip-state": "1:5:0,3:90:0",
      "x-rate-limit-account": "3:10:30",
      "x-rate-limit-account-state": "1:10:0",
    });
    const l = parseLimits(h);
    expect(l.rules).toEqual([{ max: 5, period: 5, restricted: 10 }, { max: 15, period: 90, restricted: 60 }, { max: 3, period: 10, restricted: 30 }]);
    expect(l.state).toHaveLength(3);
  });
  it("ignores a response with no limits", () => expect(parseLimits(headers({}))).toEqual({ rules: [], state: [] }));
});

describe("parseRetryAfter", () => {
  it("reads seconds and dates", () => {
    expect(parseRetryAfter("30", 0)).toBe(30);
    expect(parseRetryAfter(new Date(5000).toUTCString(), 0)).toBe(5);
    expect(parseRetryAfter(null, 0)).toBeUndefined();
  });
});

describe("Limiter", () => {
  const learn = (l: Limiter) => l.learn("search", headers({ "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "5:10:60", "x-rate-limit-ip-state": "1:10:0" }));

  it("stays one request below the limit", () => {
    let t = 0;
    const l = new Limiter(() => t);
    learn(l);
    for (let i = 0; i < 3; i++) {
      expect(l.wait("search")).toBe(0);
      l.record("search");
      t += 100;
    }
    // A limit of 5 per 10 s allows 4: the first of ours leaves the window after 10 s.
    l.record("search");
    expect(l.wait("search")).toBeGreaterThan(0);
  });

  it("allows again once the window has passed", () => {
    let t = 0;
    const l = new Limiter(() => t);
    learn(l);
    for (let i = 0; i < 4; i++) l.record("search");
    expect(l.wait("search")).toBeGreaterThan(0);
    t = 10_001;
    expect(l.wait("search")).toBe(0);
  });

  it("counts hits the server saw that this app didn't send", () => {
    const l = new Limiter(() => 0);
    l.learn("search", headers({ "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "5:10:60", "x-rate-limit-ip-state": "4:10:0" }));
    expect(l.wait("search")).toBeGreaterThan(0);
  });

  it("honours a restriction the server reports and a 429", () => {
    let t = 0;
    const l = new Limiter(() => t);
    l.learn("fetch", headers({ "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "5:10:60", "x-rate-limit-ip-state": "6:10:60" }));
    expect(l.wait("fetch")).toBe(60_000);
    l.block("search", 42);
    expect(l.wait("search")).toBe(42_000);
    t = 42_000;
    expect(l.wait("search")).toBe(0);
  });

  it("keeps the kinds apart", () => {
    const l = new Limiter(() => 0);
    l.block("search", 10);
    expect(l.wait("fetch")).toBe(0);
  });
});

describe("Limiter with hits only a longer window shows", () => {
  it("doesn't let them fill the shorter windows (the live headers of the first search)", () => {
    let t = 1_000_000;
    const l = new Limiter(() => t);
    l.record("search");
    l.learn("search", headers({
      "x-rate-limit-rules": "Ip",
      "x-rate-limit-ip": "5:10:60,15:60:300,30:300:1800,600:21600:3600",
      "x-rate-limit-ip-state": "1:10:0,2:60:0,2:300:0,17:21600:0",
    }));
    // The second search may go at once: 1 of 5 in 10 s, 2 of 15 in 60 s, 2 of 30 in 300 s, 17 of 600 in 6 h.
    expect(l.wait("search")).toBe(0);
    expect(l.serverWait("search")).toBe(0);
    for (let i = 0; i < 2; i++) {
      l.record("search");
      t += 100;
      expect(l.wait("search")).toBe(0);
    }
  });
  it("still counts what the shorter window itself shows", () => {
    const t = 0;
    const l = new Limiter(() => t);
    l.learn("search", headers({ "x-rate-limit-rules": "Ip", "x-rate-limit-ip": "5:10:60", "x-rate-limit-ip-state": "4:10:0" }));
    expect(l.wait("search")).toBeGreaterThan(0);
  });
});

