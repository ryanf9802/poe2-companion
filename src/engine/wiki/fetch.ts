import { WIKI_BASE } from "./types";

// A small, polite MediaWiki API client: identifying User-Agent, one request at a time,
// at most one request per second, maxlag so we back off when the wiki is busy,
// and many titles per request instead of many requests.

export const WIKI_API = `${WIKI_BASE}/w/api.php`;
const BATCH = 50;

export function wikiUserAgent(version: string): string {
  return `poe2-companion/${version} (+https://github.com/ryanf9802/poe2-companion)`;
}

export interface FetchedPage {
  title: string;
  timestamp: string;
  content: string;
}

export interface WikiClientOptions {
  /** Retries after a 429 or server error, each with a long wait. 0 for lookups someone is waiting on. Default 3. */
  retries?: number;
  userAgent: string;
  minIntervalMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

type Json = Record<string, unknown>;

export class WikiClient {
  private readonly ua: string;
  private readonly interval: number;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly retries: number;
  private last = 0;
  requests = 0;

  constructor(opts: WikiClientOptions) {
    this.ua = opts.userAgent;
    // One request per second tripped the wiki's Cloudflare rate limit after about 25 requests; 2s has been fine.
    this.interval = opts.minIntervalMs ?? 2000;
    this.retries = opts.retries ?? 3;
    this.doFetch = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? Date.now;
  }

  /** One API call, rate limited and retried when the wiki asks us to slow down. */
  async query(params: Record<string, string>): Promise<Json> {
    const qs = new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params });
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.interval - this.now();
      if (wait > 0) await this.sleep(wait);
      this.last = this.now();
      this.requests++;
      const res = await this.doFetch(`${WIKI_API}?${qs}`, { headers: { "User-Agent": this.ua, Accept: "application/json" } });
      const retryAfter = Number(res.headers.get("retry-after")) || 0;
      if (res.status === 429 || res.status >= 500) {
        // The wiki sits behind Cloudflare, which answers a burst of requests with 429. Back off for a long time:
        // the limit is per source address and clears after a few minutes of quiet.
        if (attempt >= this.retries) {
          throw new Error(`poe2wiki API failed: ${res.status} ${res.statusText}. The wiki is rate limiting us; wait a few minutes and run again (finished pages are not kept, but nothing is lost).`);
        }
        const base = res.status === 429 ? 90 : 5;
        await this.sleep(Math.max(retryAfter, base) * 1000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`poe2wiki API failed: ${res.status} ${res.statusText}`);
      const body = (await res.json()) as Json;
      const error = body.error as { code?: string; info?: string } | undefined;
      if (error?.code === "maxlag" && attempt <= this.retries) {
        await this.sleep(Math.max(retryAfter, 5) * 1000);
        continue;
      }
      if (error) throw new Error(`poe2wiki API error: ${error.code}: ${error.info}`);
      return body;
    }
  }

  /** Run a query to the end, following `continue` tokens. Calls onBatch with each response. */
  private async all(params: Record<string, string>, onBatch: (body: Json) => void): Promise<void> {
    let cont: Record<string, string> = {};
    for (let guard = 0; guard < 200; guard++) {
      const body = await this.query({ ...params, ...cont });
      onBatch(body);
      if (!body.continue) return;
      cont = body.continue as Record<string, string>;
    }
    throw new Error("poe2wiki API: too many continuation requests");
  }

  /** Article titles in a category, optionally descending into subcategories `depth` levels. */
  async categoryMembers(category: string, depth = 0): Promise<string[]> {
    const titles = new Set<string>();
    const seen = new Set<string>();
    let level = [category];
    for (let d = 0; d <= depth && level.length; d++) {
      const next: string[] = [];
      for (const cat of level) {
        if (seen.has(cat)) continue;
        seen.add(cat);
        await this.all(
          { action: "query", list: "categorymembers", cmtitle: `Category:${cat}`, cmlimit: "500", cmtype: d < depth ? "page|subcat" : "page" },
          (body) => {
            const members = ((body.query as Json).categorymembers ?? []) as { title: string; ns: number }[];
            for (const m of members) {
              if (m.ns === 14) next.push(m.title.replace(/^Category:/, ""));
              else if (m.ns === 0) titles.add(m.title);
            }
          },
        );
      }
      level = next;
    }
    return [...titles];
  }

  /**
   * Page names from a Cargo query on the wiki's `items` table, e.g. every skill gem in a couple of
   * requests instead of walking dozens of subcategories. `where` is a Cargo SQL condition.
   */
  async cargoPages(where: string): Promise<string[]> {
    const pages: string[] = [];
    for (let offset = 0; ; offset += 500) {
      const body = await this.query({
        action: "cargoquery",
        tables: "items",
        fields: "_pageName=page",
        where,
        group_by: "_pageName",
        order_by: "_pageName",
        limit: "500",
        offset: String(offset),
      });
      const rows = (body.cargoquery ?? []) as { title: { page: string } }[];
      pages.push(...rows.map((r) => r.title.page));
      if (rows.length < 500) return pages;
    }
  }

  /** Last-revision timestamps, for deciding what changed since the previous build. */
  async revisionTimestamps(titles: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (let i = 0; i < titles.length; i += BATCH) {
      await this.all(
        { action: "query", prop: "revisions", rvprop: "timestamp", titles: titles.slice(i, i + BATCH).join("|") },
        (body) => {
          for (const p of ((body.query as Json).pages ?? []) as { title: string; revisions?: { timestamp: string }[] }[]) {
            if (p.revisions?.[0]) out.set(p.title, p.revisions[0].timestamp);
          }
        },
      );
    }
    return out;
  }

  /** Current wikitext of each title, 50 per request. Missing pages are skipped. */
  async pageContents(titles: string[], onBatch?: (done: number) => void): Promise<FetchedPage[]> {
    const out: FetchedPage[] = [];
    for (let i = 0; i < titles.length; i += BATCH) {
      await this.all(
        { action: "query", prop: "revisions", rvprop: "content|timestamp", rvslots: "main", titles: titles.slice(i, i + BATCH).join("|") },
        (body) => {
          type P = { title: string; revisions?: { timestamp: string; slots: { main: { content: string } } }[] };
          for (const p of ((body.query as Json).pages ?? []) as P[]) {
            const rev = p.revisions?.[0];
            if (rev) out.push({ title: p.title, timestamp: rev.timestamp, content: rev.slots.main.content });
          }
        },
      );
      onBatch?.(Math.min(i + BATCH, titles.length));
    }
    return out;
  }

  /** Newest "Version X.Y.Z" page title on the wiki, as a rough marker of which patch the text reflects. */
  async latestVersion(): Promise<string | undefined> {
    const versions: string[] = [];
    await this.all({ action: "query", list: "allpages", apprefix: "Version ", apnamespace: "0", aplimit: "500" }, (body) => {
      for (const p of ((body.query as Json).allpages ?? []) as { title: string }[]) {
        if (/^Version \d+\.\d+\.\d+[a-z]?$/.test(p.title)) versions.push(p.title.slice(8));
      }
    });
    return versions.sort(compareVersions).at(-1);
  }
}

export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const m = /^(\d+)\.(\d+)\.(\d+)([a-z]?)$/.exec(v);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4]!.charCodeAt(0) || 0] : [0, 0, 0, 0];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  return 0;
}
