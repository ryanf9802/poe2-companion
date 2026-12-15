import file from "./webSearch.json";
import { WEB_SEARCH_MAX_USES } from "./models";
import type { WebSearchRequest } from "./types";

// Decision 0021: what the web search is allowed to do. The blocked sites live in webSearch.json (each with the reason it's there)
// and the default number of searches in models.json.

export const BLOCKED_SITES: readonly { domain: string; why: string }[] = file.blocked;

/** The request for one question. `maxUses` comes from the player's override, else the data file. */
export function webSearchRequest(maxUses?: number): WebSearchRequest {
  const n = typeof maxUses === "number" && Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 10 ? maxUses : WEB_SEARCH_MAX_USES;
  return { maxUses: n, blockedDomains: BLOCKED_SITES.map((s) => s.domain) };
}
