/**
 * Live currency rates from GGG's public Currency Exchange API (decision 0018): hourly totals of what players
 * actually traded. No key or registration. The newest data is the last full hour.
 * https://www.pathofexile.com/developer/docs/reference#currencyexchange
 */

export const EXCHANGE_API = "https://web.poecdn.com/api/currency-exchange/poe2";
export const EXCHANGE_DOCS = "https://www.pathofexile.com/developer/docs/reference#currencyexchange";
const HOUR = 3600;

export interface Currency {
  id: string;
  name: string;
}

const PREFIX = "Metadata/Items/Currency/Currency";
const DIVINE: Currency = { id: `${PREFIX}ModValues`, name: "Divine Orb" };
const EXALTED: Currency = { id: `${PREFIX}AddModToRare`, name: "Exalted Orb" };
const CHAOS: Currency = { id: `${PREFIX}RerollRare`, name: "Chaos Orb" };
/** What nearly everything is traded against, so these can link two currencies with no market of their own. */
const HUBS = [DIVINE, EXALTED, CHAOS];
const ALIASES: Record<string, Currency> = {
  div: DIVINE, divs: DIVINE, divine: DIVINE, divines: DIVINE, "divine orb": DIVINE, "divine orbs": DIVINE,
  ex: EXALTED, exalt: EXALTED, exalts: EXALTED, exalted: EXALTED, exalteds: EXALTED, "exalted orb": EXALTED, "exalted orbs": EXALTED,
  c: CHAOS, chaos: CHAOS, "chaos orb": CHAOS, "chaos orbs": CHAOS,
};

interface RawMarket {
  league: string;
  market_pair: [string, string];
  volume_traded: Record<string, number>;
}

/** Per league: traded amounts of each side, by "idA|idB". */
type Hour = { start: number; leagues: Map<string, Map<string, { pair: [string, string]; volume: Record<string, number> }>> };

export interface Rate {
  have: Currency;
  want: Currency;
  league: string;
  /** How many `want` one `have` is worth: total traded on one side over the other. */
  rate: number;
  /** `have` units traded that hour in the market used (the thinner one when linked through a hub). */
  volume: number;
  /** Set when the two have no direct market and the rate goes through this currency. */
  via?: Currency;
  /** Start of the hour the trades are from, epoch seconds. */
  hour: number;
  /** The same rate a day earlier, when there was one. */
  dayAgo?: number;
}

export interface ExchangeOptions {
  fetchImpl?: typeof fetch;
  userAgent: string;
  /** Find a tradeable item by name (the wiki's item table). */
  findItem: (name: string) => Promise<Currency | undefined>;
  /** The names of items by their ids (for the market movers list). Ids it doesn't know are left out. */
  namesOf?: (ids: string[]) => Promise<Map<string, string>>;
  /** Epoch ms. */
  now?: () => number;
}

export type MoverDays = 1 | 3 | 7;
export const MOVER_DAYS: readonly MoverDays[] = [1, 3, 7];
/**
 * Which currencies are busy enough to rank as movers. The exchange data holds traded amounts only, no trade counts, so
 * activity is the Divine worth traded in an hour. A currency has to be busy in BOTH hours compared (its smaller figure
 * counts), because a spike or a crash on a handful of trades looks busy in only one of them (a cheap item that jumped
 * 18000% on 5 trades was nearly idle the other day). Of those, only the MOVER_TOP busiest currencies by that figure
 * are ranked (the liquid core of the exchange; the long tail of rarely traded items is where one trade moves the
 * "price" by 90%), and none below MOVER_MIN_DIVINE Divine worth in either hour. The rest are only counted.
 */
export const MOVER_TOP = 50;
export const MOVER_MIN_DIVINE = 10;
/** Cached hours older than this are dropped: the latest hours and the one a week before them, with a little to spare. */
const KEEP_HOURS = 8 * 24;

/** The Divine worth an item must trade in an hour (and in the same hour a day earlier) to count in a category's median. */
export const CATEGORY_MIN_DIVINE = 1;

export interface CategoryMember {
  currency: Currency;
  /** Value of one unit in Divine. */
  divine: number;
  volume: number;
  volumeDivine: number;
}

export interface CategoryPrices {
  league: string;
  /** Start of the hour the trades are from, epoch seconds. */
  hour: number;
  /** How many of the category's items the exchange listed that hour, busy or not. */
  matched: number;
  /** The busy ones, most valuable first. Only the first three and the last have names guaranteed. */
  members: CategoryMember[];
  /** What a Divine Orb is worth in Exalted. */
  divineInExalted?: number;
}

/** An id with no name found: "Metadata/Items/Currency/OmenOnChaosPrefix" as "Omen On Chaos Prefix". */
const readableId = (id: string): string => id.split("/").at(-1)!.replace(/^Currency/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2") || id;

export interface Mover {
  currency: Currency;
  /** Value of one unit in Divine, now and before. */
  now: number;
  before: number;
  /** Percent change of the value. */
  change: number;
  /** Units traded in the later hour and in the earlier one, and what each is worth in Divine. */
  volume: number;
  volumeBefore: number;
  volumeDivine: number;
  volumeDivineBefore: number;
}

export interface Movers {
  league: string;
  days: MoverDays;
  /** Start of the later and the earlier hour, epoch seconds. */
  hour: number;
  earlier: number;
  risers: Mover[];
  fallers: Mover[];
  /** Divine itself, priced in Exalted (there is nothing bigger to price it in). */
  divine?: { now: number; before: number; change: number; volume: number };
  /** How many currencies were traded in both hours but too thinly to rank. */
  thin: number;
  /** How many were compared. */
  compared: number;
}

export function parseHour(start: number, markets: RawMarket[]): Hour {
  const leagues: Hour["leagues"] = new Map();
  for (const m of markets) {
    const [a, b] = m.market_pair;
    if (!(m.volume_traded[a]! > 0) || !(m.volume_traded[b]! > 0)) continue;
    let league = leagues.get(m.league);
    if (!league) leagues.set(m.league, (league = new Map()));
    league.set([a, b].sort().join("|"), { pair: [a, b], volume: m.volume_traded });
  }
  return { start, leagues };
}

const isHardcore = (league: string): boolean => /^(HC|Hardcore)\b/i.test(league);

/** The league to answer for: one that matches what was asked, else the busiest softcore league. */
export function pickLeague(hour: Hour, asked?: string): string | undefined {
  const all = [...hour.leagues.entries()].filter(([name]) => !/\(PL\d+\)/.test(name)).sort((a, b) => b[1].size - a[1].size).map(([name]) => name);
  if (asked) {
    const q = asked.toLowerCase();
    if (/^(hc|hardcore)$/.test(q)) return all.find(isHardcore);
    const exact = all.find((n) => n.toLowerCase() === q) ?? all.find((n) => n.toLowerCase().includes(q));
    if (exact) return exact;
  }
  return all.find((n) => !isHardcore(n));
}

function direct(hour: Hour, league: string, have: string, want: string): { rate: number; volume: number } | undefined {
  const m = hour.leagues.get(league)?.get([have, want].sort().join("|"));
  return m && { rate: m.volume[want]! / m.volume[have]!, volume: m.volume[have]! };
}

export function rateIn(hour: Hour, league: string, have: Currency, want: Currency): Pick<Rate, "rate" | "volume" | "via"> | undefined {
  const d = direct(hour, league, have.id, want.id);
  if (d) return d;
  let best: Pick<Rate, "rate" | "volume" | "via"> | undefined;
  for (const hub of HUBS) {
    if (hub.id === have.id || hub.id === want.id) continue;
    const first = direct(hour, league, have.id, hub.id);
    const second = direct(hour, league, hub.id, want.id);
    if (!first || !second) continue;
    const volume = Math.min(first.volume, second.volume / first.rate);
    if (!best || volume > best.volume) best = { rate: first.rate * second.rate, volume, via: hub };
  }
  return best;
}

export class ExchangeRates {
  private readonly hours = new Map<number, Promise<Hour | undefined>>();
  private readonly items = new Map<string, Promise<Currency | undefined>>();
  private readonly now: () => number;

  constructor(private readonly o: ExchangeOptions) {
    this.now = o.now ?? Date.now;
  }

  async rate(have: string, want: string, league?: string): Promise<Rate> {
    const [from, to] = await Promise.all([this.currency(have), this.currency(want)]);
    if (from.id === to.id) throw new Error("Those are the same currency.");
    const hour = await this.latest();
    const name = pickLeague(hour, league);
    if (!name) throw new Error(`No trades for ${league ?? "any league"} in the last full hour.`);
    const found = rateIn(hour, name, from, to);
    if (!found) throw new Error(`Nobody traded ${from.name} and ${to.name} on the exchange in the last full hour (${name}).`);
    const earlier = await this.hour(hour.start - 24 * HOUR).catch(() => undefined);
    const dayAgo = earlier && rateIn(earlier, name, from, to)?.rate;
    return { have: from, want: to, league: name, hour: hour.start, ...found, ...(dayAgo ? { dayAgo } : {}) };
  }

  /** How each currency's value (in Divine) moved between the last full hour and the same hour `days` days earlier. */
  async movers(days: MoverDays = 7, limit = 5, league?: string): Promise<Movers> {
    const hour = await this.latest();
    const name = pickLeague(hour, league);
    if (!name) throw new Error(`No trades for ${league ?? "any league"} in the last full hour.`);
    // At most two extra hours: the one asked for, then the one before it when that isn't published (yet or any more).
    const target = hour.start - days * 24 * HOUR;
    let before: Hour | undefined;
    for (const start of [target, target - HOUR]) {
      before = await this.hour(start).catch(() => undefined);
      if (before) break;
    }
    if (!before) throw new Error(`GGG's exchange data isn't available for ${days} day${days === 1 ? "" : "s"} ago, so there is nothing to compare with.`);
    if (!before.leagues.has(name)) throw new Error(`${name} has no exchange data ${days} day${days === 1 ? "" : "s"} ago (the league may have started later).`);
    const ids = new Set<string>();
    for (const m of hour.leagues.get(name)!.values()) for (const id of m.pair) ids.add(id);
    const all: Mover[] = [];

    for (const id of ids) {
      if (id === DIVINE.id) continue;
      const cur: Currency = { id, name: id.split("/").at(-1)!.replace(/^Currency/, "").replace(/([a-z])([A-Z])/g, "$1 $2") || id };
      const a = rateIn(hour, name, cur, DIVINE);
      const b = rateIn(before, name, cur, DIVINE);
      if (!a || !b || !(a.rate > 0) || !(b.rate > 0)) continue;
      all.push({ currency: cur, now: a.rate, before: b.rate, change: (a.rate / b.rate - 1) * 100, volume: a.volume, volumeBefore: b.volume, volumeDivine: a.volume * a.rate, volumeDivineBefore: b.volume * b.rate });
    }
    const busy = (x: Mover): number => Math.min(x.volumeDivine, x.volumeDivineBefore);
    const ranked = all.filter((x) => busy(x) >= MOVER_MIN_DIVINE).sort((x, y) => busy(y) - busy(x)).slice(0, MOVER_TOP);
    const thin = all.length - ranked.length;
    const n = Math.max(1, Math.min(10, Math.round(limit)));
    const byChange = [...ranked].sort((x, y) => y.change - x.change);
    const risers = byChange.filter((m) => m.change > 0).slice(0, n);
    const fallers = byChange.filter((m) => m.change < 0).reverse().slice(0, n);
    const shown = [...risers, ...fallers];
    const names = await this.o.namesOf?.(shown.map((m) => m.currency.id)).catch(() => undefined);
    if (names) for (const m of shown) m.currency = { id: m.currency.id, name: names.get(m.currency.id) ?? m.currency.name };
    const d = rateIn(hour, name, DIVINE, EXALTED);
    const e = rateIn(before, name, DIVINE, EXALTED);
    return {
      league: name, days, hour: hour.start, earlier: before.start, risers, fallers, thin, compared: ranked.length,
      ...(d && e ? { divine: { now: d.rate, before: e.rate, change: (d.rate / e.rate - 1) * 100, volume: d.volume } } : {}),
    };
  }

  /**
   * What a group of items is worth in general (a category such as omens), from the last full hour: every exchange item `match` accepts, valued in Divine.
   * Thin members are left out the way the movers do it: an item has to be busy (CATEGORY_MIN_DIVINE worth traded) in the last hour and, when that
   * hour is published, in the same hour a day earlier too, so one trade on a rarely traded item does not set the median. `match` gives the item's
   * name when the game data knows it; the few names shown (top three and the cheapest) are looked up for the rest.
   */
  async category(match: (id: string) => string | true | undefined, league?: string): Promise<CategoryPrices> {
    const hour = await this.latest();
    const name = pickLeague(hour, league);
    if (!name) throw new Error(`No trades for ${league ?? "any league"} in the last full hour.`);
    const earlier = await this.hour(hour.start - 24 * HOUR).catch(() => undefined);
    const known = new Map<string, string>();
    const ids = new Set<string>();
    for (const m of hour.leagues.get(name)!.values()) {
      for (const id of m.pair) {
        if (id === DIVINE.id || ids.has(id)) continue;
        const hit = match(id);
        if (!hit) continue;
        ids.add(id);
        if (hit !== true) known.set(id, hit);
      }
    }
    const members: CategoryMember[] = [];
    for (const id of ids) {
      const cur: Currency = { id, name: known.get(id) ?? "" };
      const a = rateIn(hour, name, cur, DIVINE);
      if (!a || !(a.rate > 0)) continue;
      const b = earlier?.leagues.has(name) ? rateIn(earlier, name, cur, DIVINE) : undefined;
      const volumeDivine = a.volume * a.rate;
      const busy = Math.min(volumeDivine, b ? b.volume * b.rate : Infinity);
      if (busy < CATEGORY_MIN_DIVINE) continue;
      members.push({ currency: cur, divine: a.rate, volume: a.volume, volumeDivine });
    }
    members.sort((x, y) => y.divine - x.divine);
    const shown = [...members.slice(0, 3), ...members.slice(-1)];
    const names = shown.some((m) => !m.currency.name) ? await this.o.namesOf?.(shown.filter((m) => !m.currency.name).map((m) => m.currency.id)).catch(() => undefined) : undefined;
    for (const m of shown) if (!m.currency.name) m.currency = { id: m.currency.id, name: names?.get(m.currency.id) ?? readableId(m.currency.id) };
    const d = rateIn(hour, name, DIVINE, EXALTED);
    return { league: name, hour: hour.start, matched: ids.size, members, ...(d ? { divineInExalted: d.rate } : {}) };
  }

  private async currency(name: string): Promise<Currency> {
    const key = name.trim().toLowerCase();
    if (ALIASES[key]) return ALIASES[key];
    let found = this.items.get(key);
    if (!found) this.items.set(key, (found = this.o.findItem(name.trim())));
    const item = await found.catch((err: unknown) => {
      this.items.delete(key);
      throw err;
    });
    if (!item) throw new Error(`No currency called "${name}". Use its full name, e.g. "Orb of Annulment".`);
    return item;
  }

  /** The last full hour. GGG publishes it shortly after the hour, so look back a little when it isn't there yet. */
  private async latest(): Promise<Hour> {
    const start = Math.floor(this.now() / 1000 / HOUR) * HOUR - HOUR;
    for (let back = 0; back < 3; back++) {
      const hour = await this.hour(start - back * HOUR);
      if (hour) return hour;
    }
    throw new Error("GGG hasn't published exchange data for the last few hours.");
  }

  private hour(start: number): Promise<Hour | undefined> {
    let p = this.hours.get(start);
    if (!p) {
      p = this.load(start).then((hour) => {
        if (!hour) this.hours.delete(start); // not published yet: ask again next time
        return hour;
      });
      p.catch(() => this.hours.delete(start));
      this.hours.set(start, p);
      // Keep only what can still be asked for: the newest hours and the ones up to a week before them (market movers).
      const newest = Math.max(start, ...this.hours.keys());
      for (const old of this.hours.keys()) if (old < newest - KEEP_HOURS * HOUR) this.hours.delete(old);
    }
    return p;
  }

  private async load(start: number): Promise<Hour | undefined> {
    const res = await (this.o.fetchImpl ?? fetch)(`${EXCHANGE_API}/${start}`, {
      headers: { "User-Agent": this.o.userAgent, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`The currency exchange data isn't available right now (${res.status}).`);
    const body = (await res.json()) as { markets?: RawMarket[] };
    return parseHour(start, body.markets ?? []);
  }
}

const num = (n: number): string => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n >= 0.01 ? n.toFixed(2) : n.toPrecision(2));

/** The rate as facts for the model. All arithmetic is done here. */
export function describeRate(r: Rate, amount = 1, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now / 1000 - (r.hour + HOUR)) / 60));
  const lines = [
    `${amount} ${r.have.name} = ${num(amount * r.rate)} ${r.want.name}`,
    `1 ${r.want.name} = ${num(1 / r.rate)} ${r.have.name}`,
    `League: ${r.league}`,
    `From trades in the last full hour, which ended ${minutes} min ago. ${Math.round(r.volume).toLocaleString("en-US")} ${r.have.name} traded${r.volume < 20 ? " (very few, so the rate is rough)" : ""}.`,
  ];
  if (r.via) lines.push(`No direct market: calculated through ${r.via.name}.`);
  if (r.dayAgo) {
    const change = (r.rate / r.dayAgo - 1) * 100;
    lines.push(`A day earlier 1 ${r.have.name} was ${num(r.dayAgo)} ${r.want.name} (${change >= 0 ? "up" : "down"} ${Math.abs(change).toFixed(0)}% since).`);
  }
  return lines.join("\n");
}

const pct = (n: number): string => `${n >= 0 ? "+" : "-"}${Math.abs(n).toFixed(Math.abs(n) >= 10 ? 0 : 1)}%`;
const stamp = (epoch: number): string => new Date(epoch * 1000).toISOString().slice(0, 13).replace("T", " ") + ":00 UTC";

/** The movers as facts for the model. All arithmetic is done here. */
export function describeMovers(m: Movers, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now / 1000 - (m.hour + HOUR)) / 60));
  const row = (x: Mover): string => `- ${x.currency.name}: ${pct(x.change)} (${num(x.before)} -> ${num(x.now)} Divine each); traded then ${Math.round(x.volumeBefore).toLocaleString("en-US")} (about ${num(x.volumeDivineBefore)} Divine worth), now ${Math.round(x.volume).toLocaleString("en-US")} (about ${num(x.volumeDivine)} Divine worth)`;
  const lines = [
    `Market movers, ${m.league}: value of each currency in Divine Orb, ${m.days} day${m.days === 1 ? "" : "s"} apart.`,
    `Compared the hour starting ${stamp(m.hour)} (ended ${minutes} min ago) with the hour starting ${stamp(m.earlier)}. ${m.compared} busy currencies compared; ${m.thin} thinly traded items left out.`,
  ];
  if (m.divine) lines.push(`Divine Orb itself, in Exalted Orb: ${num(m.divine.before)} -> ${num(m.divine.now)} (${pct(m.divine.change)}); ${Math.round(m.divine.volume).toLocaleString("en-US")} Divine traded that hour.`);
  lines.push("Biggest risers:", ...(m.risers.length ? m.risers.map(row) : ["- none"]));
  lines.push("Biggest fallers:", ...(m.fallers.length ? m.fallers.map(row) : ["- none"]));
  lines.push("This is two hours of trades, not a trend line: one busy or quiet hour can move a thin currency.");
  return lines.join("\n");
}
