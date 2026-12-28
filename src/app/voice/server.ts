// whisper.cpp's HTTP server as a child process (decision 0034): the model stays loaded between questions. No Electron: the bench uses it too.

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { SERVER_EXE } from "./pins";

/** About half the logical processors, so the game keeps the rest. */
export const voiceThreads = (processors = os.availableParallelism()): number => Math.max(1, Math.floor(processors / 2));

/** Windows' status for a program that can't start because a DLL is missing (here: the Visual C++ runtime). */
const DLL_NOT_FOUND = 0xc0000135;

export class ServerError extends Error {
  constructor(
    message: string,
    readonly missingRuntime = false,
  ) {
    super(message);
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === "object" ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}

export interface WhisperServer {
  /** Text of a 16 kHz mono WAV. */
  transcribe(wav: Uint8Array, prompt: string): Promise<string>;
  readonly alive: boolean;
  stop(): void;
}

export async function startServer(engineDir: string, modelFile: string, options: { threads?: number; readyMs?: number } = {}): Promise<WhisperServer> {
  const port = await freePort();
  // Every route sits under an unguessable path: nothing else on the PC (a web page, say) can use the server.
  const secret = `/${randomBytes(16).toString("hex")}`;
  const base = `http://127.0.0.1:${port}${secret}`;
  const child: ChildProcess = spawn(
    path.join(engineDir, SERVER_EXE),
    ["-m", modelFile, "--host", "127.0.0.1", "--port", String(port), "--request-path", secret, "-t", String(options.threads ?? voiceThreads()), "--no-gpu", "-l", "en"],
    { cwd: engineDir, windowsHide: true, stdio: "ignore" },
  );
  let gone: ServerError | undefined;
  child.once("error", (err) => (gone = new ServerError(`the engine could not start: ${err.message}`)));
  child.once("exit", (code) => (gone ??= new ServerError(`the engine stopped (code ${code})`, code !== null && code >>> 0 === DLL_NOT_FOUND)));
  // Behind the game whenever both want the processor.
  if (child.pid !== undefined) {
    try {
      os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* it already ended */
    }
  }
  const stop = (): void => void child.kill();
  const deadline = Date.now() + (options.readyMs ?? 30_000);
  for (;;) {
    if (gone) throw gone;
    const res = await fetch(`${base}/`, { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
    await res?.arrayBuffer().catch(() => undefined);
    if (res?.ok) break;
    if (Date.now() > deadline) {
      stop();
      throw new ServerError("the engine did not get ready in time");
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  return {
    get alive() {
      return !gone && !child.killed;
    },
    stop,
    async transcribe(wav, prompt) {
      const form = new FormData();
      form.append("file", new Blob([wav as Uint8Array<ArrayBuffer>], { type: "audio/wav" }), "speech.wav");
      form.append("response_format", "json");
      form.append("temperature", "0.0");
      if (prompt) form.append("prompt", prompt);
      const res = await fetch(`${base}/inference`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new ServerError(`the engine refused the audio (HTTP ${res.status})`);
      const body = (await res.json()) as { text?: unknown };
      return typeof body.text === "string" ? body.text : "";
    },
  };
}
