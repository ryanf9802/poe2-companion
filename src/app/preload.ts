import { contextBridge, ipcRenderer } from "electron";
import type { GemPeek } from "../engine/gem/peek";

import type { ComponentData } from "../engine/components";
import type { Thread } from "./history";
import type { ItemInfo, Seg } from "./question";
import type { UpdateView } from "./updateLogic";
import type { VoiceProgress } from "./voice/transcriber";
import type { PobStatus } from "./pob";

export interface PanelSettings {
  hotkey: string;
  showDetails: boolean;
  showCompanionIcon: boolean;
  /** A portable Path of Building's folder. */
  pobFolder?: string;
  /** Search the web for meta questions. */
  webSearch: boolean;
  /** Experimental: estimate gear prices from the trade site (off by default). */
  tradeLookups: boolean;
  /** The model that answers (an id from the app's model list). */
  model: string;
}

/** A model the player can pick in Settings. */
export interface ModelChoice {
  id: string;
  label: string;
  provider: "anthropic" | "openai";
  /** Setup preselects it for its provider. */
  providerDefault?: boolean;
}

export interface AnswerEvent {
  /** "lookup": a wiki lookup is running (text says which). "final": the finished answer, replacing what was streamed. */
  type: "start" | "delta" | "done" | "error" | "sources" | "lookup" | "final";
  /** The page's number for the question this event belongs to (sent with `ask`). */
  qid?: number;
  text?: string;
  sources?: { title: string; url: string }[];
  attribution?: string;
  /** With "final": data for the components the answer placed, by marker key. */
  components?: Record<string, ComponentData>;
}

/** What Enter on an empty box shows for the item: its card, from the engine alone. */
export interface Peek {
  blocks: ComponentData[];
  gameVersion: string;
  /** A gem in the box shows this small card instead of the item blocks. */
  gem?: GemPeek;
}

interface Common {
  /** The chosen model's provider has a key. */
  aiReady: boolean;
  /** No provider has a key: the panel shows setup instead of the question box. */
  needsSetup: boolean;
  models: ModelChoice[];
  settings: PanelSettings;
  /** One line shown under the header when the app and the game are out of step; absent otherwise. */
  compatNotice?: string;
  /** The player's one-line build description; empty when not set. */
  build: string;
  /** A build from Path of Building, or a pasted code, is being sent with questions. */
  pobInUse: boolean;
  /** The app's version and its update state (#94). */
  update: UpdateView;
  /** App test only: record from a pretend microphone, never a real one. */
  fakeMic?: boolean;
  /** Development only: recordings are being saved for the bench. */
  keepVoice?: boolean;
}

export type PanelState =
  /** `fresh`: the hotkey opened the panel on a new thread: whatever the page held of the last one is let go. */
  | (Common & { kind: "ask"; fresh?: boolean })
  | (Common & { kind: "setup" })
  | (Common & { kind: "settings" })
  | (Common & { kind: "report" });

type Result = { ok: boolean; message?: string };
/** The AI settings after a change to them or to a key. */
export interface AiState {
  settings: PanelSettings;
  aiReady: boolean;
  needsSetup: boolean;
}

const api = {
  onState: (cb: (state: PanelState) => void) => {
    ipcRenderer.on("state", (_e, state: PanelState) => cb(state));
  },
  onFocusInput: (cb: () => void) => {
    ipcRenderer.on("focusInput", () => cb());
  },
  /** An item was copied: it goes into the box as a token. Or (no item, with a message) the copied item couldn't be read and nothing is added. */
  onItem: (cb: (item: ItemInfo | undefined, notice?: string) => void) => {
    ipcRenderer.on("item", (_e, item: ItemInfo | undefined, notice?: string) => cb(item, notice));
  },
  /** The panel opens: animate out of the icon, from this point in panel coordinates. */
  onReveal: (cb: (origin: { x: number; y: number }, anchor: "top" | "bottom") => void) => {
    ipcRenderer.on("reveal", (_e, origin, anchor) => cb(origin, anchor));
  },
  onConceal: (cb: () => void) => {
    ipcRenderer.on("conceal", () => cb());
  },
  /**
   * The hotkey went down ("arm", with when: the microphone opens), is being held ("start"), was let go ("stop"), or it was only a tap ("discard").
   */
  onVoice: (cb: (command: "arm" | "discard" | "start" | "stop", at?: number) => void) => {
    ipcRenderer.on("voice", (_e, command: "arm" | "discard" | "start" | "stop", at?: number) => cb(command, at));
  },
  onVoiceProgress: (cb: (progress: VoiceProgress) => void) => {
    ipcRenderer.on("voice:progress", (_e, progress: VoiceProgress) => cb(progress));
  },
  /** Get the speech engine ready (downloading it the first time). */
  voicePrepare: (): Promise<Result> => ipcRenderer.invoke("voice:prepare"),
  /** A 16 kHz mono WAV as text. `ids`: the items in the box, for their names. */
  voiceTranscribe: (wav: Uint8Array, ids: string[]): Promise<Result & { text?: string }> => ipcRenderer.invoke("voice:transcribe", wav, ids),
  /** The recording so far as text, for the preview while the player talks. */
  voicePreview: (wav: Uint8Array, ids: string[]): Promise<{ ok: boolean; text?: string }> => ipcRenderer.invoke("voice:preview", wav, ids),
  /** Development only (see `keepVoice`): save a recording. */
  voiceKeep: (wav: Uint8Array) => ipcRenderer.send("voice:keep", wav),
  onAnswer: (cb: (event: AnswerEvent) => void) => {
    ipcRenderer.on("answer", (_e, event) => cb(event));
  },
  /** Send the box's content: text and items by id. */
  ask: (segs: Seg[], qid: number) => ipcRenderer.send("ask", segs, qid),
  /** The box holds an unsent draft, or no longer does: with one, the hotkey reopens this thread instead of starting a new one. */
  boxDraft: (has: boolean) => ipcRenderer.send("boxDraft", has),
  /** The player typed in the box: a late item then doesn't go in. */
  typing: () => ipcRenderer.send("typing"),
  /** The card of the item added last among `ids` (else of the conversation's latest). */
  peek: (ids: string[]): Promise<Peek | null> => ipcRenderer.invoke("peek", ids),
  hide: () => ipcRenderer.send("hide"),
  log: (event: string, data?: Record<string, unknown>) => ipcRenderer.send("log", event, data),
  focus: () => ipcRenderer.send("focus"),
  copy: (text: string) => ipcRenderer.send("copy", text),
  openLink: (url: string) => ipcRenderer.send("openLink", url),
  openSettings: () => ipcRenderer.send("openSettings"),
  pauseHotkey: (paused: boolean) => ipcRenderer.send("pauseHotkey", paused),
  resize: (height: number) => ipcRenderer.send("resize", height),
  /** The cursor is over the visible panel (true) or not: the window ignores the mouse, and so lets the game have it, everywhere else. */
  capture: (on: boolean) => ipcRenderer.send("capture", on),
  setKey: (key: string, provider: string): Promise<Result & AiState> => ipcRenderer.invoke("setKey", key, provider),
  clearKey: (provider: string): Promise<Result & AiState> => ipcRenderer.invoke("clearKey", provider),
  costSummary: (): Promise<string> => ipcRenderer.invoke("costSummary"),
  historyThreads: (): Promise<Thread[]> => ipcRenderer.invoke("history:threads"),
  /** Up and Down between threads: the one on screen (null: a new one) and the saved ones' ids, most recently updated first. */
  historyNav: (): Promise<{ current: string | null; ids: string[] }> => ipcRenderer.invoke("history:nav"),
  /** Ends the conversation. Resolves with the ids of the items copied during this opening: those still in the box stay. */
  newThread: (): Promise<string[]> => ipcRenderer.invoke("thread:new"),
  historyResume: (id: string): Promise<Thread | null> => ipcRenderer.invoke("history:resume", id),
  setBuild: (text: string): Promise<{ ok: boolean; build: string }> => ipcRenderer.invoke("setBuild", text),
  /** Which Path of Building build is used, after looking again. */
  pobStatus: (): Promise<PobStatus> => ipcRenderer.invoke("pob:status"),
  /** While the Path of Building section is on screen, main sends its state again as it changes. */
  pobWatch: (on: boolean) => ipcRenderer.send("pob:watch", on),
  onPobUpdate: (cb: (status: PobStatus) => void) => {
    ipcRenderer.on("pob:update", (_e, status: PobStatus) => cb(status));
  },
  onPobInUse: (cb: (inUse: boolean) => void) => {
    ipcRenderer.on("pob:inUse", (_e, inUse: boolean) => cb(inUse));
  },
  /** Keep to one build, or "" to go back to choosing automatically. */
  pobChoose: (key: string): Promise<PobStatus> => ipcRenderer.invoke("pob:choose", key),
  pobInstall: () => ipcRenderer.send("pob:install"),
  pobRunInstaller: () => ipcRenderer.send("pob:runInstaller"),
  pobOpen: () => ipcRenderer.send("pob:open"),
  /** Keep a pasted PoB code; an empty one removes it. */
  pobCode: (code: string): Promise<PobStatus & { problem?: string }> => ipcRenderer.invoke("pob:code", code),
  /** An update is ready: restart into it now. */
  installUpdate: () => ipcRenderer.send("installUpdate"),
  /** Main asks for the unsent text just before an update restarts the app. */
  onDraftRequest: (cb: () => void) => {
    ipcRenderer.on("draft", () => cb());
  },
  sendDraft: (text: string) => ipcRenderer.send("draft", text),
  /** After an update's restart: the conversation and unsent text to bring back, once. */
  restoredSession: (): Promise<{ threadId?: string; text: string } | null> => ipcRenderer.invoke("session:restore"),
  /** Save a problem report. `about`: the answer the report is about, by its question and (for an error) the message shown. */
  reportSave: (note: string, about?: { question?: string; error?: string }): Promise<ReportResult> => ipcRenderer.invoke("report:save", { note, about }),
  reportCopy: (): Promise<boolean> => ipcRenderer.invoke("report:copy"),
  reportShow: () => ipcRenderer.send("report:show"),
  saveSettings: (patch: Partial<PanelSettings>): Promise<Result & AiState> =>
    ipcRenderer.invoke("saveSettings", patch),
};

/** What the Report view got back: the report is saved (and copied to the clipboard), or why not. */
export interface ReportResult {
  ok: boolean;
  message?: string;
  name?: string;
  where?: string;
  copied?: boolean;
}

export type PanelApi = typeof api;

contextBridge.exposeInMainWorld("panel", api);
