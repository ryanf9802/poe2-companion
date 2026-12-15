import type { WikiHit } from "./search";

export interface WikiSource {
  title: string;
  url: string;
  lastEdited: string;
}

export interface WikiContext {
  /** Text block for the model, or "" when nothing was found. */
  text: string;
  /** The single best excerpt, for people without an AI key. */
  excerpt: string;
  /** One entry per page used, for showing links under the answer. */
  sources: WikiSource[];
  attribution: string;
}

export const WIKI_ATTRIBUTION = "Wiki text: poe2wiki.net, CC BY-NC-SA 3.0";
const DEFAULT_BUDGET = 5000;

/** Sourced excerpts for the model: the top sections up to a character budget, each labelled with its page. */
export function buildWikiContext(hits: WikiHit[], budget = DEFAULT_BUDGET, annotate?: (hit: WikiHit) => string | undefined): WikiContext {
  const parts: string[] = [];
  const sources = new Map<string, WikiSource>();
  let used = 0;
  for (const hit of hits) {
    const label = hit.heading ? `${hit.title} > ${hit.heading}` : hit.title;
    const room = budget - used - label.length - 20;
    if (room < 200) break;
    const body = hit.text.length > room ? `${hit.text.slice(0, room).replace(/\s+\S*$/, "")}…` : hit.text;
    parts.push(`[${label}] (${hit.url}, edited ${hit.revisionTimestamp.slice(0, 10)})\n${body}`);
    used += label.length + body.length + 20;
    // Something that belongs next to the excerpt, such as patch notes newer than the page (decision 0024).
    const note = annotate?.(hit);
    if (note && used + note.length < budget + 800) {
      parts[parts.length - 1] += `\n${note}`;
      used += note.length;
    }
    if (!sources.has(hit.title)) sources.set(hit.title, { title: hit.title, url: hit.url, lastEdited: hit.revisionTimestamp.slice(0, 10) });
  }
  const top = hits[0];
  const excerpt = top ? `${top.heading ? `${top.title} > ${top.heading}` : top.title}\n${top.text.length > 700 ? `${top.text.slice(0, 700).replace(/\s+\S*$/, "")}…` : top.text}` : "";
  return { text: parts.join("\n\n"), excerpt, sources: [...sources.values()], attribution: WIKI_ATTRIBUTION };
}
