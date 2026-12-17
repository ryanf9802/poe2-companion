import { contextBridge, ipcRenderer } from "electron";
import type { ComponentData } from "../engine/components";

/** A price check's progress and result (the same events the main process sends whoever shows them). */
export interface PriceEvent {
  pid: string;
  type: "lookup" | "final" | "error";
  text?: string;
  components?: Record<string, ComponentData>;
}

/** The item being checked, as the window opens on it. */
export interface PriceShow {
  pid: string;
  name: string;
  rarity: string;
}

export interface ReportOutcome {
  ok: boolean;
  message?: string;
  copied?: boolean;
  where?: string;
}

/** What the price check window's page can do. It never takes focus, so it has no text field: its actions are buttons. */
export interface PriceWindowApi {
  onShow(cb: (s: PriceShow) => void): void;
  onResult(cb: (e: PriceEvent) => void): void;
  onClear(cb: () => void): void;
  /** The height the page needs; the main process caps it and places the window. */
  resize(height: number): void;
  close(): void;
  copy(text: string): void;
  /** Start a thread about this price check in the companion panel, which takes focus. */
  askAbout(pid: string): void;
  /** Save a report about this price check (no note: there is no keyboard here). */
  report(pid: string, question: string): Promise<ReportOutcome>;
}

const api: PriceWindowApi = {
  onShow: (cb) => void ipcRenderer.on("pw:show", (_e, s) => cb(s)),
  onResult: (cb) => void ipcRenderer.on("pw:result", (_e, e) => cb(e)),
  onClear: (cb) => void ipcRenderer.on("pw:clear", () => cb()),
  resize: (height) => ipcRenderer.send("pw:resize", height),
  close: () => ipcRenderer.send("pw:close"),
  copy: (text) => ipcRenderer.send("pw:copy", text),
  askAbout: (pid) => ipcRenderer.send("pw:askAbout", pid),
  // The same report the panel saves: about this price check, with no note.
  report: (pid, question) => ipcRenderer.invoke("report:save", { note: "", about: { priceCheck: pid, question } }),
};

contextBridge.exposeInMainWorld("pw", api);
