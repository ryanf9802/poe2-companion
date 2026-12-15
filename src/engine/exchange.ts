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
  /** Epoch ms. */
  now?: () => number;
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
      // Keep only what can still be asked for: the newest hours and the ones a day before them.
      for (const old of this.hours.keys()) if (old < start - 30 * HOUR) this.hours.delete(old);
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
