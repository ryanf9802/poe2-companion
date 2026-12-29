// Downloads the engine and the model into a folder, each checked against its pinned SHA-256 (decision 0034). No Electron: the bench uses it too.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readZip } from "../report/zip";
import type { Download, Pin } from "./pins";

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Is this file the pinned one? A file that is there but isn't is deleted, so it can never be run. */
export async function verifyFile(file: string, pin: Pin): Promise<boolean> {
  const info = await stat(file).catch(() => undefined);
  if (!info) return false;
  if (info.size === pin.size && (await sha256File(file)) === pin.sha256) return true;
  await rm(file, { force: true });
  return false;
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Bytes received, as they arrive. */
  onBytes?: (count: number) => void;
}

/** Download a pinned file to `file`. It appears under that name only once its size and hash are right; otherwise nothing is left behind. */
export async function downloadPinned(pin: Download, file: string, { fetchImpl = fetch, signal, onBytes }: FetchOptions = {}): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  const hash = createHash("sha256");
  let size = 0;
  try {
    const res = await fetchImpl(pin.url, { signal: signal ?? null });
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
    const out = createWriteStream(part);
    const failed = new Promise<never>((_, reject) => out.once("error", reject));
    failed.catch(() => undefined);
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > pin.size) throw new Error("Download is larger than expected");
        hash.update(chunk);
        onBytes?.(chunk.length);
        if (!out.write(chunk)) await Promise.race([new Promise((r) => out.once("drain", r)), failed]);
      }
    } finally {
      await Promise.race([new Promise<void>((r) => out.end(() => r())), failed]);
    }
    if (size !== pin.size || hash.digest("hex") !== pin.sha256) throw new Error("Download did not match its checksum");
    await rename(part, file);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

/** Take exactly the pinned files out of the (already verified) zip into `dir`, each checked before it is written. */
export async function extractPinned(zipFile: string, files: readonly Pin[], dir: string): Promise<void> {
  const { entries } = readZip(await readFile(zipFile));
  await mkdir(dir, { recursive: true });
  for (const pin of files) {
    const entry = entries.find((e) => path.posix.basename(e.name) === pin.name);
    if (!entry || entry.data.length !== pin.size || createHash("sha256").update(entry.data).digest("hex") !== pin.sha256) throw new Error(`${pin.name} is not the expected file`);
    await writeFile(path.join(dir, pin.name), entry.data);
  }
}

export interface Parts {
  engine: Download;
  engineFiles: readonly Pin[];
  model: Download;
}

export interface Installed {
  /** The folder holding the engine's files. */
  engineDir: string;
  modelFile: string;
}

/**
 * Make sure the engine and the model are in `dir` and are the pinned files; download what is missing or wrong. `onProgress` gets 0..1 over what is being
 * downloaded, and is not called at all when nothing is.
 */
export async function install(dir: string, { engine, engineFiles, model }: Parts, options: FetchOptions & { onProgress?: (fraction: number) => void } = {}): Promise<Installed> {
  const engineDir = path.join(dir, `engine-${engine.sha256.slice(0, 12)}`);
  const modelFile = path.join(dir, model.name);
  let engineOk = true;
  for (const pin of engineFiles) engineOk = (await verifyFile(path.join(engineDir, pin.name), pin)) && engineOk;
  const modelOk = await verifyFile(modelFile, model);
  const total = (engineOk ? 0 : engine.size) + (modelOk ? 0 : model.size);
  let got = 0;
  let reported = -1;
  const onBytes = (n: number): void => {
    got += n;
    const percent = Math.floor((got / total) * 100);
    if (percent !== reported) options.onProgress?.((reported = percent) / 100);
  };
  if (total) options.onProgress?.(0);
  if (!engineOk) {
    const zip = path.join(dir, engine.name);
    if (!(await verifyFile(zip, engine))) await downloadPinned(engine, zip, { ...options, onBytes });
    await extractPinned(zip, engineFiles, engineDir);
    await rm(zip, { force: true });
  }
  if (!modelOk) await downloadPinned(model, modelFile, { ...options, onBytes });
  return { engineDir, modelFile };
}
