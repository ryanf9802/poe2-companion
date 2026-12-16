import { contextBridge, ipcRenderer } from "electron";
import type { GemPeek } from "../engine/gem/peek";

import type { ComponentData } from "../engine/components";
import type { Thread } from "./history";

export interface PanelSettings {
  hotkey: string;
  showDetails: boolean;
  showCompanionIcon: boolean;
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
}

export interface AnswerEvent {
  /** "lookup": a wiki lookup is running (text says which). "final": the finished answer, replacing what was streamed. */
  type: "start" | "delta" | "done" | "error" | "sources" | "lookup" | "final";
  text?: string;
  sources?: { title: string; url: string }[];
  attribution?: string;
  /** With "start": the item this question was about, when it differs from the one the thread's earlier questions were about. */
  item?: string;
  /** With "final": data for the components the answer placed, by marker key. */
  components?: Record<string, ComponentData>;
}

/** The hovered item, as the question box shows it. */
export interface Chip {
  name: string;
  rarity: string;
}

/** What Enter on an empty box shows for the item: its card, from the engine alone. */
export interface Peek {
  blocks: ComponentData[];
  gameVersion: string;
  /** A gem in the box shows this small card instead of the item blocks. */
  gem?: GemPeek;
}

interface Common {
  aiReady: boolean;
  models: ModelChoice[];
  wikiReady: boolean;
  settings: PanelSettings;
  /** One line shown under the header when the app and the game are out of step; absent otherwise. */
  compatNotice?: string;
  /** The player's one-line build description; empty when not set. */
  build: string;
}

export type PanelState =
  | (Common & { kind: "ask" })
  | (Common & { kind: "settings" })
  | (Common & { kind: "report" });

type Result = { ok: boolean; message?: string };

const api = {
  onState: (cb: (state: PanelState) => void) => {
    ipcRenderer.on("state", (_e, state: PanelState) => cb(state));
  },
  onFocusInput: (cb: () => void) => {
    ipcRenderer.on("focusInput", () => cb());
  },
  /** The item arrived after the box opened, or (no chip, with a message) the copied item couldn't be read and the attached one stays. */
  onChip: (cb: (chip: Chip | undefined, notice?: string) => void) => {
    ipcRenderer.on("chip", (_e, chip: Chip | undefined, notice?: string) => cb(chip, notice));
  },
  /** The panel opens: animate out of the icon, from this point in panel coordinates. */
  onReveal: (cb: (origin: { x: number; y: number }, anchor: "top" | "bottom") => void) => {
    ipcRenderer.on("reveal", (_e, origin, anchor) => cb(origin, anchor));
  },
  onConceal: (cb: () => void) => {
    ipcRenderer.on("conceal", () => cb());
  },
  onAnswer: (cb: (event: AnswerEvent) => void) => {
    ipcRenderer.on("answer", (_e, event) => cb(event));
  },
  ask: (question: string) => ipcRenderer.send("ask", question),
  /** Price check of the item in the box: a Market card from the engine, no model. */
  priceCheck: () => ipcRenderer.send("priceCheck"),
  removeItem: () => ipcRenderer.send("removeItem"),
  /** The player typed in the box: a late item then doesn't attach. */
  typing: () => ipcRenderer.send("typing"),
  peek: (): Promise<Peek | null> => ipcRenderer.invoke("peek"),
  hide: () => ipcRenderer.send("hide"),
  log: (event: string, data?: Record<string, unknown>) => ipcRenderer.send("log", event, data),
  focus: () => ipcRenderer.send("focus"),
  copy: (text: string) => ipcRenderer.send("copy", text),
  openLink: (url: string) => ipcRenderer.send("openLink", url),
  openSettings: () => ipcRenderer.send("openSettings"),
  pauseHotkey: (paused: boolean) => ipcRenderer.send("pauseHotkey", paused),
  resize: (height: number) => ipcRenderer.send("resize", height),
  setKey: (key: string, provider: string): Promise<Result> => ipcRenderer.invoke("setKey", key, provider),
  clearKey: (provider: string): Promise<Result> => ipcRenderer.invoke("clearKey", provider),
  costSummary: (): Promise<string> => ipcRenderer.invoke("costSummary"),
  historyThreads: (): Promise<Thread[]> => ipcRenderer.invoke("history:threads"),
  historyRecall: (): Promise<string[]> => ipcRenderer.invoke("history:recall"),
  /** Ends the conversation. Resolves with the chip that stays: the item copied during this opening, if any. */
  newThread: (): Promise<Chip | undefined> => ipcRenderer.invoke("thread:new"),
  historyResume: (id: string): Promise<Thread | null> => ipcRenderer.invoke("history:resume", id),
  setBuild: (text: string): Promise<{ ok: boolean; build: string }> => ipcRenderer.invoke("setBuild", text),
  /** Save a problem report. `about`: the answer the report is about, by its question and (for an error) the message shown. */
  reportSave: (note: string, about?: { question?: string; error?: string }): Promise<ReportResult> => ipcRenderer.invoke("report:save", { note, about }),
  reportCopy: (): Promise<boolean> => ipcRenderer.invoke("report:copy"),
  reportShow: () => ipcRenderer.send("report:show"),
  saveSettings: (patch: Partial<PanelSettings>): Promise<Result & { settings: PanelSettings; aiReady: boolean }> =>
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
