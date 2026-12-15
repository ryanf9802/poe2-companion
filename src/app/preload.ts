import { contextBridge, ipcRenderer } from "electron";

export interface PanelSettings {
  hotkey: string;
  showDetails: boolean;
}

export interface AnswerEvent {
  type: "start" | "delta" | "done" | "error" | "sources";
  text?: string;
  sources?: { title: string; url: string; lastEdited: string }[];
  attribution?: string;
}

interface Common {
  aiReady: boolean;
  wikiReady: boolean;
  settings: PanelSettings;
}

export type PanelState =
  | (Common & { kind: "item"; report: unknown; facts: string })
  | (Common & { kind: "empty"; message: string })
  | (Common & { kind: "error"; message: string })
  | (Common & { kind: "settings" });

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
  focus: () => ipcRenderer.send("focus"),
  copy: (text: string) => ipcRenderer.send("copy", text),
  openLink: (url: string) => ipcRenderer.send("openLink", url),
  openSettings: () => ipcRenderer.send("openSettings"),
  pauseHotkey: (paused: boolean) => ipcRenderer.send("pauseHotkey", paused),
  resize: (height: number) => ipcRenderer.send("resize", height),
  setKey: (key: string): Promise<Result> => ipcRenderer.invoke("setKey", key),
  clearKey: (): Promise<Result> => ipcRenderer.invoke("clearKey"),
  saveSettings: (patch: Partial<PanelSettings>): Promise<Result & { settings: PanelSettings }> =>
    ipcRenderer.invoke("saveSettings", patch),
};

export type PanelApi = typeof api;

contextBridge.exposeInMainWorld("panel", api);
