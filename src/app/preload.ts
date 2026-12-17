import { contextBridge, ipcRenderer } from "electron";
import type { GemPeek } from "../engine/gem/peek";

import type { ComponentData } from "../engine/components";
import type { HistoryTurn, Thread, ThreadItem } from "./history";
import type { ItemInfo, Seg } from "./question";
import type { UpdateView } from "./updateLogic";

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
  /** "Off (no AI)" is chosen: the model above is kept for when AI is turned on again. */
  aiOff?: boolean;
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
  /** The page's number for the question this event belongs to (sent with `ask`). */
  qid?: number;
  text?: string;
  sources?: { title: string; url: string }[];
  attribution?: string;
  /** With "final": data for the components the answer placed, by marker key. */
  components?: Record<string, ComponentData>;
}

/** A price check begun: its id and the item. Its result follows as "price" events. */
export interface PriceCheckStarted {
  pid: string;
  info: ItemInfo;
}

/** A price check's progress and result, for its own view (never part of a thread). */
export interface PriceEvent {
  pid: string;
  type: "lookup" | "final" | "error";
  text?: string;
  components?: Record<string, ComponentData>;
}

/** A thread started from a price check: its first turn, the items it holds, and the item for the box. */
export interface PriceThread {
  turn: HistoryTurn;
  items: ThreadItem[];
  info: ItemInfo | null;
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
  /** The app's version and its update state (#94). */
  update: UpdateView;
}

export type PanelState =
  /** `fresh`: the hotkey opened the panel on a new thread: whatever the page held of the last one is let go. */
  | (Common & { kind: "ask"; fresh?: boolean })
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
  onAnswer: (cb: (event: AnswerEvent) => void) => {
    ipcRenderer.on("answer", (_e, event) => cb(event));
  },
  /** Send the box's content: text and items by id. */
  ask: (segs: Seg[], qid: number) => ipcRenderer.send("ask", segs, qid),
  /** Price check of the item added last among `ids` (the box's items), else of the conversation's latest question: a Market card from the engine, no model, no thread. */
  priceCheck: (ids: string[]): Promise<PriceCheckStarted | undefined> => ipcRenderer.invoke("priceCheck", ids),
  onPrice: (cb: (event: PriceEvent) => void) => {
    ipcRenderer.on("price", (_e, event) => cb(event));
  },
  /** The price view is on screen (true) or has gone: the panel stays up for the game's Market while it is. */
  pricePin: (on: boolean) => ipcRenderer.send("pricePin", on),
  /** "Ask about this": a new thread whose first turn is that price check. */
  priceAskAbout: (pid: string): Promise<PriceThread | null> => ipcRenderer.invoke("price:askAbout", pid),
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
  setKey: (key: string, provider: string): Promise<Result> => ipcRenderer.invoke("setKey", key, provider),
  clearKey: (provider: string): Promise<Result> => ipcRenderer.invoke("clearKey", provider),
  costSummary: (): Promise<string> => ipcRenderer.invoke("costSummary"),
  historyThreads: (): Promise<Thread[]> => ipcRenderer.invoke("history:threads"),
  /** Up and Down between threads: the one on screen (null: a new one) and the saved ones' ids, most recently updated first. */
  historyNav: (): Promise<{ current: string | null; ids: string[] }> => ipcRenderer.invoke("history:nav"),
  /** Ends the conversation. Resolves with the ids of the items copied during this opening: those still in the box stay. */
  newThread: (): Promise<string[]> => ipcRenderer.invoke("thread:new"),
  historyResume: (id: string): Promise<Thread | null> => ipcRenderer.invoke("history:resume", id),
  setBuild: (text: string): Promise<{ ok: boolean; build: string }> => ipcRenderer.invoke("setBuild", text),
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
  reportSave: (note: string, about?: { question?: string; error?: string; priceCheck?: string }): Promise<ReportResult> => ipcRenderer.invoke("report:save", { note, about }),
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
