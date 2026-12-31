import { EXCHANGE_DOCS } from "../engine/exchange";

// Decision 0021: which links the panel may open in the player's browser. Source links under answers are the only ones,
// and a web link is allowed only if it is exactly one that was attached to the answer on screen or to a saved answer.

const WIKI = /^https:\/\/www\.poe2wiki\.net\/wiki\//;

/** Where a player gets an API key: the two pages setup and Settings link to. */
export const KEY_PAGES: Record<"anthropic" | "openai", string> = { anthropic: "https://console.anthropic.com/settings/keys", openai: "https://platform.openai.com/api-keys" };

export function linkAllowed(url: unknown, attached: ReadonlySet<string>): url is string {
  if (typeof url !== "string" || url.length > 2000) return false;
  if (WIKI.test(url) || url === EXCHANGE_DOCS || Object.values(KEY_PAGES).includes(url)) return true;
  return url.startsWith("https://") && attached.has(url);
}

/** Every URL attached to the sources of the given answers. */
export function attachedUrls(...lists: Array<ReadonlyArray<{ url: string }> | undefined>): Set<string> {
  const out = new Set<string>();
  for (const list of lists) for (const s of list ?? []) if (typeof s.url === "string" && s.url.startsWith("https://")) out.add(s.url);
  return out;
}
