import { describe, expect, it } from "vitest";
import { crc32, createZip, readZip, safeName } from "./zip";

describe("zip", () => {
  it("has the standard checksum", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });
  it("round-trips files, including empty, non-ASCII and incompressible ones", () => {
    const random = Buffer.from(Array.from({ length: 500 }, (_, i) => (i * 7919 + 13) % 256));
    const zip = createZip([
      { name: "summary.txt", data: Buffer.from("hello ".repeat(1000)) },
      { name: "logs/a.log", data: Buffer.alloc(0) },
      { name: "ünïcode/名前.txt", data: Buffer.from("x") },
      { name: "random.bin", data: random },
    ]);
    const r = readZip(zip);
    expect(r.problems).toEqual([]);
    expect(r.entries.map((e) => e.name)).toEqual(["summary.txt", "logs/a.log", "ünïcode/名前.txt", "random.bin"]);
    expect(r.entries[0]!.data.toString()).toBe("hello ".repeat(1000));
    expect(r.entries[3]!.data.equals(random)).toBe(true);
  });
  it("cleans names that try to leave the folder", () => {
    expect(safeName("../../etc/passwd")).toBe("etc/passwd");
    expect(safeName("C:\\Windows\\x.txt")).toBe("Windows/x.txt");
    expect(safeName("/abs/path")).toBe("abs/path");
    expect(safeName("..")).toBeUndefined();
    const r = readZip(createZip([{ name: "..\\..\\evil.txt", data: Buffer.from("x") }]));
    expect(r.entries[0]!.name).toBe("evil.txt");
  });
  it("reads what it can from a cut-off file", () => {
    const zip = createZip([
      { name: "a.txt", data: Buffer.from("first ".repeat(100)) },
      { name: "b.txt", data: Buffer.from("second ".repeat(100)) },
    ]);
    const r = readZip(zip.subarray(0, zip.length - 60));
    expect(r.entries.map((e) => e.name)).toContain("a.txt");
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("copes with garbage and with an empty file", () => {
    expect(readZip(Buffer.from("not a zip at all")).entries).toEqual([]);
    expect(readZip(Buffer.alloc(0)).problems.length).toBe(1);
  });
  it("refuses a zip bomb and a bad checksum", () => {
    const bomb = createZip([{ name: "big.txt", data: Buffer.alloc(3_000_000) }]);
    const r = readZip(bomb, { maxEntries: 10, maxEntryBytes: 1_000_000, maxTotalBytes: 2_000_000 });
    expect(r.entries).toEqual([]);
    expect(r.problems[0]).toMatch(/too large/);
    const zip = createZip([{ name: "a.txt", data: Buffer.from("abcdefgh") }]);
    zip[zip.indexOf("abcdefgh")] = 0x7a; // stored, since it doesn't shrink
    expect(readZip(zip).problems.join()).toMatch(/checksum/);
  });
  it("limits the number of files", () => {
    const many = createZip(Array.from({ length: 30 }, (_, i) => ({ name: `f${i}`, data: Buffer.from("x") })));
    const r = readZip(many, { maxEntries: 5, maxEntryBytes: 1000, maxTotalBytes: 100000 });
    expect(r.entries.length).toBe(5);
  });
});
