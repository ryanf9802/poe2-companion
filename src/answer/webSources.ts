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

/** A trailing parenthesis the model put after a title: "(mobalytics.gg)", "(pathofexile.com forum, Feb 2025)", "(game data)". */
const NOTE = /^(.*?)\s*\(([^()]*)\)\s*$/;
const HOST = /(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?![a-z0-9-])/i;

const words = (s: string): Set<string> => new Set(norm(s).split(" ").filter((w) => w.length > 2));

export interface WebMatch {
  /** The search result the title points to. */
  hit?: WebResult;
  /** The title names a site, so it is meant as a web page: with no `hit` it is made up. */
  web: boolean;
}

/**
 * The search result a source title points to. The model may shorten the title or add a note in brackets (a site, a date, "forum"),
 * so a result matches when:
 * - its title is the same after normalising, or
 * - the brackets name a site, the result is from that site (or a subdomain), and it shares a word with the title (any result of that
 *   site when the brackets hold only the site), or
 * - no site is named, and at least 4 distinctive words and 80% of the title's are in the result's title.
 * A page that wasn't returned never matches. Used by the app for links and by the evals, so both read a source the same way.
 */
export function matchWebResult(title: string, results: readonly WebResult[]): WebMatch {
  const note = NOTE.exec(title);
  const base = note ? note[1]! : title;
  const hostMatch = note ? HOST.exec(note[2]!) : null;
  const host = hostMatch?.[1]!.toLowerCase();
  const onlyHost = !!host && !!note && norm(note[2]!) === norm(host);
  const exact = results.find((r) => norm(r.title) === norm(title) || (!!note && norm(r.title) === norm(base)));
  if (exact && (!host || fromHost(exact.url, host))) return { hit: exact, web: !!host };
  const mine = words(base);
  const shared = (r: WebResult): number => [...words(r.title)].filter((w) => mine.has(w)).length;
  if (host) {
    const best = results.filter((r) => fromHost(r.url, host)).sort((a, b) => shared(b) - shared(a))[0];
    return { hit: best && (onlyHost || shared(best) >= Math.min(2, mine.size)) && (onlyHost || shared(best) > 0) ? best : undefined, web: true };
  }
  const best = [...results].sort((a, b) => shared(b) - shared(a))[0];
  return { hit: best && shared(best) >= 4 && shared(best) / Math.max(1, mine.size) >= 0.8 ? best : undefined, web: false };
}

function fromHost(url: string, host: string): boolean {
  const h = hostOf(url);
  return !!h && (h === host || h.endsWith(`.${host}`));
}

/**
 * Turn the model's source titles into links. A title that matches a search result (see matchWebResult) links to that result's URL.
 * A web-looking source (one that names a site) that matches no result is dropped (and reported), because a link the model wrote
 * can't be trusted. Everything else (wiki pages, tables) is left as it is.
 */
export function linkWebSources(sources: Source[], results: readonly WebResult[], onDropped?: (title: string) => void): Source[] {
  const out: Source[] = [];
  for (const s of sources) {
    const { hit, web } = matchWebResult(s.title, results);
    if (hit) {
      const host = hostOf(hit.url);
      out.push({ title: host && !norm(hit.title).includes(norm(host)) ? `${hit.title} (${host})` : hit.title, url: hit.url });
    } else if (web) onDropped?.(s.title);
    else out.push(s);
  }
  // The same page twice is one link.
  return out.filter((s, i) => out.findIndex((t) => t.url === s.url) === i);
}
