import { buildGameData } from "./build";
import type { GameData } from "./types";

export const UPSTREAM = "https://raw.githubusercontent.com/repoe-fork/poe2/master";
const USER_AGENT = "poe2-companion (https://github.com/ryanf9802/poe2-companion)";

async function get(path: string): Promise<string> {
  const res = await fetch(`${UPSTREAM}/${path}`, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Download failed for ${path}: ${res.status} ${res.statusText}`);
  return res.text();
}

/** Download the upstream export and build compact game data. Throws if the result looks wrong. */
export async function downloadGameData(): Promise<GameData> {
  const [mods, bases, version] = await Promise.all([
    get("data/mods.json"),
    get("data/base_items.json"),
    get("exported-version.txt").catch(() => "unknown"),
  ]);
  const data = buildGameData(JSON.parse(mods), JSON.parse(bases), version.trim(), UPSTREAM);
  validateGameData(data);
  return data;
}

export async function latestUpstreamVersion(): Promise<string> {
  return (await get("exported-version.txt")).trim();
}

export function validateGameData(data: GameData): void {
  if (data.mods.length < 500 || data.bases.length < 200) {
    throw new Error(`Game data looks wrong: ${data.mods.length} mods, ${data.bases.length} bases.`);
  }
}
