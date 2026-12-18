import { contextBridge, ipcRenderer } from "electron";
import type { Doc } from "../engine/docs/types";

export interface SideState {
  docs: Doc[];
  /** The id of the document shown. */
  selected: string;
}

/** What the document panel's page can do (decision 0030). It never sets or reads its own size: it says what height it needs, and main decides. */
const api = {
  onState: (cb: (s: SideState) => void) => void ipcRenderer.on("side:state", (_e, s: SideState) => cb(s)),
  onReveal: (cb: (side: "left" | "right") => void) => void ipcRenderer.on("side:reveal", (_e, side) => cb(side)),
  onConceal: (cb: () => void) => void ipcRenderer.on("side:conceal", () => cb()),
  ready: () => ipcRenderer.send("side:ready"),
  /** A tick: saved at once by main, no model. Resolves with the conversation's documents as they now are. */
  docEdit: (id: string, edit: { row: string; column: string; value: boolean }): Promise<Doc[]> => ipcRenderer.invoke("doc:edit", id, edit),
  copy: (text: string) => ipcRenderer.send("copy", text),
  close: () => ipcRenderer.send("side:close"),
  /** The player clicked into the filter: the window takes keyboard focus. */
  takeFocus: () => ipcRenderer.send("side:focus"),
  /** Esc in the filter: focus goes back to the main panel's question box. */
  handBack: () => ipcRenderer.send("side:handback"),
  resize: (height: number) => ipcRenderer.send("side:resize", height),
  select: (id: string) => ipcRenderer.send("side:select", id),
  log: (event: string, data?: Record<string, unknown>) => ipcRenderer.send("log", event, data),
};

export type SideApi = typeof api;
contextBridge.exposeInMainWorld("side", api);
