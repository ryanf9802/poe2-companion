import { describe, expect, it } from "vitest";
import { makeRedactor, userNamesFrom } from "./redact";

const KEY_A = "sk-ant-api03-FAKEKEYFAKEKEYFAKEKEY1234567890abcdef";
const KEY_O = "sk-proj-FAKEOPENAIKEYFAKEOPENAIKEY1234567890";
const redact = makeRedactor({
  secrets: ["exact-saved-secret-value-42"],
  blobs: [Buffer.from("v10\x01\x02\x03encrypted-key-bytes-here-0123456789", "latin1")],
  userNames: ["Jordan Smith", "JORDAN~1"],
  homes: ["C:\\Users\\Jordan Smith"],
});

describe("redaction", () => {
  it("removes keys by shape", () => {
    for (const k of [KEY_A, KEY_O]) expect(redact(`header ${k} tail`)).not.toContain(k.slice(8));
    expect(redact("Authorization: Bearer abcdef1234567890.xyz_-")).not.toContain("abcdef1234567890");
  });
  it("removes the exact saved keys wherever they are", () => {
    expect(redact("a exact-saved-secret-value-42 b")).toBe("a [key removed] b");
  });
  it("removes long values in fields named key, token or secret", () => {
    const text = JSON.stringify({ apiKey: "QWxhZGRpbjpvcGVuIHNlc2FtZQ12345678", nested: { access_token: "abcdefghijklmnopqrstuvwxyz0123456789" }, note: "short" });
    const out = redact(text);
    expect(out).not.toContain("QWxhZGRpbjpvcGVuIHNlc2FtZQ12345678");
    expect(out).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(out).toContain("short");
    expect(redact('x-api-key: abcdefghijklmnopqrstuvwxyz0123456789')).not.toContain("abcdefghijkl");
    expect(redact('password=abcdefghijklmnopqrstuvwxyz0123456789')).not.toContain("abcdefghijkl");
    // The same field inside a JSON string that was itself JSON-encoded.
    expect(redact(JSON.stringify(text))).not.toContain("QWxhZGRpbjpvcGVuIHNlc2FtZQ12345678");
  });
  it("removes the encrypted blobs in every text form", () => {
    const blob = Buffer.from("v10\x01\x02\x03encrypted-key-bytes-here-0123456789", "latin1");
    for (const form of [blob.toString("base64"), blob.toString("hex"), blob.toString("base64url"), blob.toString("base64").replace(/=+$/, "")]) expect(redact(`x ${form} y`)).toBe("x [key removed] y");
  });
  it("removes credentials from addresses", () => {
    expect(redact("https://me:hunter2@example.com/v1")).toBe("https://[credentials removed]@example.com/v1");
  });
  it("replaces the user name in paths in every form", () => {
    for (const p of [
      "C:\\Users\\Jordan Smith\\AppData\\Roaming\\poe2c",
      "C:\\\\Users\\\\Jordan Smith\\\\AppData",
      "C:/Users/Jordan Smith/AppData",
      "file:///C:/Users/Jordan%20Smith/x",
      "D:\\Backup\\Users\\JORDAN SMITH\\x",
      "C:\\Users\\JORDAN~1\\AppData\\Local\\Temp",
      "C:\\\\\\\\Users\\\\\\\\Jordan Smith\\\\\\\\x",
    ]) {
      const out = redact(p);
      expect(out.toLowerCase(), p).not.toContain("jordan");
    }
    expect(redact("C:\\Users\\Jordan Smith\\x")).toContain("x");
  });
  it("doesn't damage ordinary text", () => {
    const text = '{"event":"ask","question":"how does armour work with the key passive","ms":120}';
    expect(redact(text)).toBe(text);
  });
  it("removes a bare user name of some length, but not a common word", () => {
    const r = makeRedactor({ userNames: ["ryanf", "user"] });
    expect(r("hello ryanf and RyanF.")).toBe("hello <user> and <user>.");
    expect(r("the user asked")).toBe("the user asked");
    expect(r("C:\\Users\\user\\x")).toBe("C:\\Users\\<user>\\x");
  });
  it("finds user names in the places Windows shows them", () => {
    expect(userNamesFrom("ryanf", ["C:\\Users\\RYANF~1\\AppData\\Local\\Temp", "C:\\Users\\Public", undefined])).toEqual(["ryanf", "RYANF~1"]);
  });
});
