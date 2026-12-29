// The speech engine as the app uses it (decision 0034): downloaded on first use, started when the player talks, stopped after a few idle minutes.

import { install, type Parts } from "./install";
import { DownloadError } from "./message";
import { startServer, type TranscribeOptions, type WhisperServer } from "./server";

export type VoiceProgress = { stage: "downloading"; fraction: number } | { stage: "starting" };

export interface Transcriber {
  /** Download what is missing and start the engine. Safe to call again while it runs. */
  prepare(onProgress: (p: VoiceProgress) => void): Promise<void>;
  /** After `prepare`. */
  transcribe(wav: Uint8Array, prompt: string, options?: TranscribeOptions): Promise<string>;
  /** Kill the engine (the app is quitting). */
  stop(): void;
}

export const IDLE_MS = 5 * 60_000;

export function whisperTranscriber(
  dir: string,
  parts: Parts,
  deps: { install?: typeof install; start?: typeof startServer; idleMs?: number } = {},
): Transcriber {
  const { install: fetchParts = install, start = startServer, idleMs = IDLE_MS } = deps;
  let server: WhisperServer | undefined;
  let preparing: Promise<void> | undefined;
  let listeners: Array<(p: VoiceProgress) => void> = [];
  let last: VoiceProgress | undefined;
  let idle: NodeJS.Timeout | undefined;
  let running = 0;
  let stopped = false;
  const abort = new AbortController();

  const kill = (): void => {
    server?.stop();
    server = undefined;
  };
  const rest = (): void => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      if (!running) kill();
    }, idleMs);
    idle.unref?.();
  };
  const report = (p: VoiceProgress): void => {
    last = p;
    for (const l of listeners) l(p);
  };

  const prepare: Transcriber["prepare"] = async (onProgress) => {
    rest();
    if (server?.alive) return;
    listeners.push(onProgress);
    if (preparing && last) onProgress(last);
    preparing ??= (async () => {
      const { engineDir, modelFile } = await fetchParts(dir, parts, { signal: abort.signal, onProgress: (fraction) => report({ stage: "downloading", fraction }) }).catch((err: unknown) => {
        throw new DownloadError(err);
      });
      report({ stage: "starting" });
      const next = await start(engineDir, modelFile);
      if (stopped) next.stop();
      else server = next;
      rest();
    })().finally(() => {
      preparing = undefined;
      listeners = [];
      last = undefined;
    });
    await preparing;
  };

  return {
    prepare,
    async transcribe(wav, prompt, options) {
      // It may have been stopped for being idle, or have died, since `prepare`.
      await prepare(() => undefined);
      if (!server) throw new Error("the engine is not running");
      running++;
      try {
        return await server.transcribe(wav, prompt, options);
      } finally {
        running--;
        rest();
      }
    },
    stop() {
      stopped = true;
      abort.abort();
      if (idle) clearTimeout(idle);
      kill();
    },
  };
}
