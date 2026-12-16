import type { UpdateView } from "../updateLogic";

/** The one quiet line in the panel about updates, if there is one: an update waiting (with its button), or "Updated to 0.2.1" once after one. */
export function updateBar(view: UpdateView | undefined): { text: string; restart: boolean } | undefined {
  if (!view) return undefined;
  if (view.ready) return { text: `Update ${view.ready} ready`, restart: true };
  if (view.updatedLine) return { text: view.updatedLine, restart: false };
  return undefined;
}

/** Settings: the version, and whether it is up to date. A failed or offline check shows nothing beyond the version. */
export function versionLine(view: UpdateView | undefined): string {
  if (!view) return "";
  const state = { current: "up to date", checking: "checking for updates", downloading: "downloading an update", ready: view.ready ? `update ${view.ready} ready to install` : "", unknown: "" }[view.status];
  return state ? `Version ${view.version} · ${state}` : `Version ${view.version}`;
}
