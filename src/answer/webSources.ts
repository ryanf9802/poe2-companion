import type { WebResult } from "./types";

// Decision 0021: an answer may link only to pages the web search really returned. The model names a source by its title
// (and, for a web page, its site in brackets); the link is the URL of the result it points to, never text the model wrote.

export interface Source {
  title: string;
  url: string;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** "www.mobalytics.gg" -> "mobalytics.gg". Undefined for a URL that isn't https. */
export function hostOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.hostname.replace(/^www\./, "").toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** A trailing "(site.tld)" the model put after a web page's title. */
const SITE_SUFFIX = /^(.*?)\s*\(\s*(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9.-]*\.[a-z]{2,})(?:\/[^)]*)?\s*\)$/i;

const overlap = (a: string, b: string): number => {
  const words = new Set(norm(a).split(" "));
  return norm(b).split(" ").filter((w) => w.length > 2 && words.has(w)).length;
};

/**
 * Turn the model's source titles into links. A title that matches a search result's title, or that carries a site in brackets
 * which a result came from, links to that result's URL. A web-looking source that matches no result is dropped
 * (and reported), because a link the model wrote can't be trusted. Everything else (wiki pages, tables) is left as it is.
 */
export function linkWebSources(sources: Source[], results: readonly WebResult[], onDropped?: (title: string) => void): Source[] {
  const out: Source[] = [];
  for (const s of sources) {
    const suffix = SITE_SUFFIX.exec(s.title);
    const exact = results.find((r) => norm(r.title) === norm(s.title));
    let hit = exact;
    if (!hit && suffix) {
      const host = suffix[2]!.toLowerCase().replace(/^www\./, "");
      const fromSite = results.filter((r) => {
        const h = hostOf(r.url);
        return h === host || h?.endsWith(`.${host}`);
      });
      hit = fromSite.sort((a, b) => overlap(suffix[1]!, b.title) - overlap(suffix[1]!, a.title))[0];
    }
    if (hit) {
      const host = hostOf(hit.url);
      out.push({ title: host && !norm(hit.title).includes(norm(host)) ? `${hit.title} (${host})` : hit.title, url: hit.url });
    } else if (suffix) onDropped?.(s.title);
    else out.push(s);
  }
  // The same page twice is one link.
  return out.filter((s, i) => out.findIndex((t) => t.url === s.url) === i);
}
