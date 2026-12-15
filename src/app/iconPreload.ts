import { contextBridge, ipcRenderer } from "electron";

/** What the companion icon's page can do: report presses on it, and hear what state to show. */
export interface IconApi {
  down(): void;
  move(): void;
  up(): void;
  cancel(): void;
  ready(): void;
  onState(cb: (s: { state: string; open: boolean; label: string }) => void): void;
}

const api: IconApi = {
  down: () => ipcRenderer.send("icon:down"),
  move: () => ipcRenderer.send("icon:move"),
  up: () => ipcRenderer.send("icon:up"),
  cancel: () => ipcRenderer.send("icon:cancel"),
  ready: () => ipcRenderer.send("icon:ready"),
  onState: (cb) => void ipcRenderer.on("iconState", (_e, s) => cb(s)),
};

contextBridge.exposeInMainWorld("iconApi", api);
