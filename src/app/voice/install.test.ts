import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createZip } from "../report/zip";
import { install } from "./install";
import type { Download } from "./pins";

const hash = (b: Buffer): string => createHash("sha256").update(b).digest("hex");
const exe = Buffer.from("pretend engine");
const zip = createZip([{ name: "Release/whisper-server.exe", data: exe }, { name: "Release/other.exe", data: Buffer.from("not wanted") }]);
const weights = Buffer.from("pretend model");
const pin = (name: string, data: Buffer): Download => ({ name, url: `https://example.test/${name}`, size: data.length, sha256: hash(data) });
const parts = { engine: pin("engine.zip", zip), engineFiles: [pin("whisper-server.exe", exe)], model: pin("model.bin", weights) };
const serve = (files: Record<string, Buffer>) => vi.fn(async (url: string | URL | Request) => new Response(new Uint8Array(files[String(url).split("/").at(-1)!]!)));

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(os.tmpdir(), "voice-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("install", () => {
  it("downloads, checks, takes only the pinned files, and then downloads nothing", async () => {
    const fetchImpl = serve({ "engine.zip": zip, "model.bin": weights });
    const progress: number[] = [];
    const got = await install(dir, parts, { fetchImpl, onProgress: (f) => progress.push(f) });
    expect(readdirSync(got.engineDir)).toEqual(["whisper-server.exe"]);
    expect(readFileSync(got.modelFile)).toEqual(weights);
    expect(existsSync(path.join(dir, "engine.zip"))).toBe(false);
    expect(progress.at(-1)).toBe(1);
    const again = vi.fn();
    await install(dir, parts, { fetchImpl, onProgress: again });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(again).not.toHaveBeenCalled();
  });

  it("keeps nothing of a download that fails its check", async () => {
    const bad = Buffer.from("Pretend engine but not the one");
    await expect(install(dir, parts, { fetchImpl: serve({ "engine.zip": bad.subarray(0, 4), "model.bin": weights }) })).rejects.toThrow(/checksum/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("deletes a cached file that has changed, and fetches it again", async () => {
    const fetchImpl = serve({ "engine.zip": zip, "model.bin": weights });
    const got = await install(dir, parts, { fetchImpl });
    writeFileSync(path.join(got.engineDir, "whisper-server.exe"), "something else");
    await install(dir, parts, { fetchImpl });
    expect(readFileSync(path.join(got.engineDir, "whisper-server.exe"))).toEqual(exe);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("refuses a file in the zip that isn't the pinned one", async () => {
    const wrong = { ...parts, engineFiles: [pin("whisper-server.exe", Buffer.from("another engine"))] };
    await expect(install(dir, wrong, { fetchImpl: serve({ "engine.zip": zip, "model.bin": weights }) })).rejects.toThrow(/not the expected file/);
  });
});
