import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadError, voiceMessage } from "./message";
import { ENGINE, ENGINE_FILES, MODEL } from "./pins";
import { previewAudioContext, ServerError, voiceThreads, type WhisperServer } from "./server";
import { IDLE_MS, whisperTranscriber } from "./transcriber";

const parts = { engine: ENGINE, engineFiles: ENGINE_FILES, model: MODEL };

function fakes() {
  const servers: Array<WhisperServer & { stopped: boolean }> = [];
  const install = vi.fn(async (_dir: string, _parts: unknown, options?: { onProgress?: (f: number) => void }) => {
    options?.onProgress?.(0.5);
    return { engineDir: "e", modelFile: "m" };
  });
  const start = vi.fn(async () => {
    const server = {
      stopped: false,
      get alive() {
        return !this.stopped;
      },
      stop() {
        this.stopped = true;
      },
      transcribe: async () => "words",
    };
    servers.push(server);
    return server;
  });
  return { servers, install, start };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("whisperTranscriber", () => {
  it("installs and starts once for callers at the same time, and tells them how far it is", async () => {
    const f = fakes();
    const t = whisperTranscriber("d", parts, f);
    const seen: string[] = [];
    await Promise.all([t.prepare((p) => seen.push(p.stage)), t.prepare((p) => seen.push(p.stage))]);
    expect([f.install.mock.calls.length, f.start.mock.calls.length]).toEqual([1, 1]);
    expect(seen).toContain("downloading");
    expect(await t.transcribe(new Uint8Array(1), "")).toBe("words");
    expect(f.start).toHaveBeenCalledTimes(1);
  });

  it("stops the engine after five idle minutes and starts it again when needed", async () => {
    const f = fakes();
    const t = whisperTranscriber("d", parts, f);
    await t.transcribe(new Uint8Array(1), "");
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1000);
    expect(f.servers[0]!.stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.servers[0]!.stopped).toBe(true);
    await t.transcribe(new Uint8Array(1), "");
    expect(f.servers).toHaveLength(2);
    t.stop();
    expect(f.servers[1]!.stopped).toBe(true);
  });

  it("can be tried again after a failed download", async () => {
    const f = fakes();
    f.install.mockRejectedValueOnce(new Error("fetch failed"));
    const t = whisperTranscriber("d", parts, f);
    const failed = await t.prepare(() => undefined).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(DownloadError);
    expect(f.start).not.toHaveBeenCalled();
    await t.prepare(() => undefined);
    expect(f.servers).toHaveLength(1);
  });
});

describe("voice messages and limits", () => {
  it("says what went wrong in plain words", () => {
    expect(voiceMessage(new DownloadError(new Error("HTTP 404")))).toMatch(/download/);
    expect(voiceMessage(new DownloadError(new Error("ENOSPC: no space left")))).toMatch(/disk space/);
    expect(voiceMessage(new ServerError("x", true))).toMatch(/Visual C\+\+/);
    expect(voiceMessage(new Error("HTTP 500"))).toBe("Voice input didn't work. Typing still does.");
  });
  it("has a preview read only about as much of the window as was said", () => {
    const bytes = (seconds: number) => 44 + seconds * 32_000;
    expect([previewAudioContext(bytes(2)), previewAudioContext(bytes(10)), previewAudioContext(bytes(31))]).toEqual([384, 628, 1500]);
  });
  it("uses about half the processors", () => {
    expect([voiceThreads(16), voiceThreads(7), voiceThreads(1)]).toEqual([8, 3, 1]);
  });
});
