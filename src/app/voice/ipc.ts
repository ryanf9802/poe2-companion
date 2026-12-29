// The main process's side of voice input (decision 0034): the panel's recording goes to the engine and comes back as text with the game's names spelt
// right. The audio is never written anywhere and neither it nor the words are logged.

import { ipcMain, type BrowserWindow } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GameDataIndex } from "../../engine/data/gamedata";
import type { GameTables } from "../../engine/data/tablesQuery";
import { MAX_SECONDS, RATE } from "../../engine/voice/audio";
import { nameCorrector, type NameCorrector } from "../../engine/voice/correct";
import { gameNames } from "../../engine/voice/names";
import { cleanTranscript, voicePrompt } from "../../engine/voice/prompt";
import { log } from "../log";
import { errorInfo } from "../report/errorInfo";
import { voiceMessage } from "./message";
import type { Transcriber } from "./transcriber";

export interface VoiceHost {
  /** Development only: where recordings are saved. */
  keepDir?: string | undefined;
  panel(): BrowserWindow | undefined;
  /** A spoken question was written down. */
  used(): void;
  transcriber: Transcriber;
  names(): { index: GameDataIndex | undefined; tables: GameTables | undefined };
  /** An item of the box, by id. */
  item(id: string): { name: string; base: string | undefined } | undefined;
}

export function registerVoice(host: VoiceHost): { stop(): void } {
  let corrector: { index: unknown; tables: unknown; fix: NameCorrector } | undefined;
  const fix = (): NameCorrector => {
    const { index, tables } = host.names();
    if (!corrector || corrector.index !== index || corrector.tables !== tables) corrector = { index, tables, fix: nameCorrector(gameNames(index, tables)) };
    return corrector.fix;
  };
  const fromPanel = (sender: Electron.WebContents): boolean => sender === host.panel()?.webContents;
  const prepare = (): Promise<void> => host.transcriber.prepare((p) => host.panel()?.webContents.send("voice:progress", p));
  const failed = (event: string, err: unknown): { ok: false; message: string } => {
    log(event, errorInfo(err));
    return { ok: false, message: voiceMessage(err) };
  };

  ipcMain.handle("voice:prepare", async (e) => {
    if (!fromPanel(e.sender)) return { ok: false };
    try {
      await prepare();
      return { ok: true };
    } catch (err) {
      return failed("voicePrepareFailed", err);
    }
  });
  const recording = (sender: Electron.WebContents, wav: unknown): wav is Uint8Array => fromPanel(sender) && wav instanceof Uint8Array && wav.length <= 44 + (MAX_SECONDS + 2) * RATE * 2;
  /** The words of a recording, with the hint from the box's items and the game's names spelt right: the preview and the final alike. */
  const write = async (wav: Uint8Array, ids: unknown, preview = false): Promise<string> => {
    const items = (Array.isArray(ids) ? ids : []).flatMap((id) => (typeof id === "string" ? (host.item(id) ?? []) : []));
    const heard = cleanTranscript(await host.transcriber.transcribe(wav, voicePrompt(items), { preview }));
    return heard && fix().correct(heard);
  };

  // Development only (POE2C_VOICE_KEEP): the one case in which audio is written to disk.
  ipcMain.on("voice:keep", (e, wav: unknown) => {
    const dir = host.keepDir;
    if (!dir || !recording(e.sender, wav)) return;
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.wav`);
    void mkdir(dir, { recursive: true })
      .then(() => writeFile(file, wav))
      .catch((err: unknown) => log("voiceKeepFailed", errorInfo(err)));
  });

  // While the player is still talking. Asked for only once the engine is ready; a failure is silent, since the final writing reports it.
  ipcMain.handle("voice:preview", async (e, wav: unknown, ids: unknown) => {
    if (!recording(e.sender, wav)) return { ok: false };
    try {
      return { ok: true, text: await write(wav, ids, true) };
    } catch {
      return { ok: false };
    }
  });
  ipcMain.handle("voice:transcribe", async (e, wav: unknown, ids: unknown) => {
    if (!recording(e.sender, wav)) return { ok: false, message: "Voice input didn't work." };
    const started = Date.now();
    try {
      await prepare();
      const text = await write(wav, ids);
      log("voiceHeard", { ms: Date.now() - started, seconds: Math.round(((wav.length - 44) / 2 / RATE) * 10) / 10, chars: text.length });
      if (text) host.used();
      return { ok: true, text };
    } catch (err) {
      return failed("voiceFailed", err);
    }
  });
  return { stop: () => host.transcriber.stop() };
}
