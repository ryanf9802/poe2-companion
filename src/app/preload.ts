import { contextBridge, ipcRenderer } from "electron";

export type PanelState =
  | { kind: "item"; report: unknown; facts: string; aiReady: boolean }
  | { kind: "empty"; message: string; aiReady: boolean }
  | { kind: "error"; message: string; aiReady: boolean };

const api = {
  onState: (cb: (state: PanelState) => void) => {
    ipcRenderer.on("state", (_e, state: PanelState) => cb(state));
  },
  onAnswer: (cb: (event: { type: "start" | "delta" | "done" | "error"; text?: string }) => void) => {
    ipcRenderer.on("answer", (_e, event) => cb(event));
  },
  ask: (question: string) => ipcRenderer.send("ask", question),
  hide: () => ipcRenderer.send("hide"),
  copy: (text: string) => ipcRenderer.send("copy", text),
  setKey: (key: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke("setKey", key),
};

export type PanelApi = typeof api;

contextBridge.exposeInMainWorld("panel", api);
