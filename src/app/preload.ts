import { contextBridge, ipcRenderer } from "electron";
import type { ProfilePanelInfo, RecordingInfo } from "./profile";

import type { Thread } from "./history";

export interface PanelSettings {
  hotkey: string;
  showDetails: boolean;
  showCompanionIcon: boolean;
}

export interface AnswerEvent {
  /** "lookup": a wiki lookup is running (text says which). "final": the finished answer, replacing what was streamed. */
  type: "start" | "delta" | "done" | "error" | "sources" | "lookup" | "final";
  text?: string;
  sources?: { title: string; url: string }[];
  attribution?: string;
}

interface Common {
  aiReady: boolean;
  wikiReady: boolean;
  settings: PanelSettings;
  /** One line shown under the header when the app and the game are out of step; absent otherwise. */
  compatNotice?: string;
  /** The player's one-line build description; empty when not set. */
  build: string;
  /** How many gear slots are recorded. */
  /** Saved gear, e.g. "11 of 17", and the detected character. */
  gear: { saved: number; slots: number; who?: string };
}

export type PanelState =
  | (Common & { kind: "item"; report: unknown; facts: string; profile?: ProfilePanelInfo })
  | (Common & { kind: "empty" })
  | (Common & { kind: "error"; message: string })
  | (Common & { kind: "settings" })
  | (Common & { kind: "recording"; info: RecordingInfo });

type Result = { ok: boolean; message?: string };

const api = {
  onState: (cb: (state: PanelState) => void) => {
    ipcRenderer.on("state", (_e, state: PanelState) => cb(state));
  },
  onFocusInput: (cb: () => void) => {
    ipcRenderer.on("focusInput", () => cb());
  },
  onAnswer: (cb: (event: AnswerEvent) => void) => {
    ipcRenderer.on("answer", (_e, event) => cb(event));
  },
  ask: (question: string) => ipcRenderer.send("ask", question),
  hide: () => ipcRenderer.send("hide"),
  log: (event: string, data?: Record<string, unknown>) => ipcRenderer.send("log", event, data),
  focus: () => ipcRenderer.send("focus"),
  copy: (text: string) => ipcRenderer.send("copy", text),
  openLink: (url: string) => ipcRenderer.send("openLink", url),
  openSettings: () => ipcRenderer.send("openSettings"),
  pauseHotkey: (paused: boolean) => ipcRenderer.send("pauseHotkey", paused),
  resize: (height: number) => ipcRenderer.send("resize", height),
  setKey: (key: string): Promise<Result> => ipcRenderer.invoke("setKey", key),
  clearKey: (): Promise<Result> => ipcRenderer.invoke("clearKey"),
  historyThreads: (): Promise<Thread[]> => ipcRenderer.invoke("history:threads"),
  historyRecall: (): Promise<string[]> => ipcRenderer.invoke("history:recall"),
  historyCurrent: (): Promise<Thread | null> => ipcRenderer.invoke("history:current"),
  historyNewThread: () => ipcRenderer.send("history:newThread"),
  historyResume: (id: string): Promise<Thread | null> => ipcRenderer.invoke("history:resume", id),
  wear: (slot: string): Promise<Result & { profile: ProfilePanelInfo }> => ipcRenderer.invoke("wear", slot),
  setBuild: (text: string): Promise<{ ok: boolean; build: string }> => ipcRenderer.invoke("setBuild", text),
  recordStart: () => ipcRenderer.send("recordStart"),
  openGear: () => ipcRenderer.send("openGear"),
  notMe: () => ipcRenderer.send("notMe"),
  recordDone: () => ipcRenderer.send("recordDone"),
  recordUndo: (): Promise<RecordingInfo> => ipcRenderer.invoke("recordUndo"),
  saveSettings: (patch: Partial<PanelSettings>): Promise<Result & { settings: PanelSettings }> =>
    ipcRenderer.invoke("saveSettings", patch),
};

export type PanelApi = typeof api;

contextBridge.exposeInMainWorld("panel", api);
