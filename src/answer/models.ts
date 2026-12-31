import data from "./models.json";
import type { ModelInfo, ProviderId } from "./types";

// The model list lives in models.json: ids, prices (and the date they were checked) and capabilities.
// Nothing in code names a model.

interface ModelsFile {
  default: string;
  judge: string;
  /** Web searches allowed in one question unless the player's settings say otherwise (decision 0021). */
  webSearchMaxUses: number;
  models: ModelInfo[];
}

const file = data as ModelsFile;

export const MODELS: readonly ModelInfo[] = file.models;
export const DEFAULT_MODEL_ID = file.default;
/** The fixed model that grades answers in evals. */
export const JUDGE_MODEL_ID = file.judge;
export const WEB_SEARCH_MAX_USES = file.webSearchMaxUses;

const PROVIDERS: ProviderId[] = ["anthropic", "openai"];
export const PROVIDER_NAMES: Record<ProviderId, string> = { anthropic: "Anthropic", openai: "OpenAI" };

export function isProvider(value: string): value is ProviderId {
  return (PROVIDERS as string[]).includes(value);
}

/**
 * The model for an id. An id that isn't in the file ("openai:some-new-model", or a setting left over from an
 * older version) still works: it gets the provider the prefix or the name suggests and an unknown price.
 */
export function resolveModel(id: string | undefined): ModelInfo {
  const wanted = (id ?? "").trim() || DEFAULT_MODEL_ID;
  const known = MODELS.find((m) => m.id === wanted);
  if (known) return known;
  const colon = wanted.indexOf(":");
  const prefix = colon > 0 ? wanted.slice(0, colon) : "";
  const provider: ProviderId = isProvider(prefix) ? prefix : /^claude/i.test(wanted) ? "anthropic" : "openai";
  const bare = isProvider(prefix) ? wanted.slice(colon + 1) : wanted;
  const sameId = MODELS.find((m) => m.id === bare && m.provider === provider);
  if (sameId) return sameId;
  return {
    id: bare,
    provider,
    label: bare,
    inputPerM: null,
    outputPerM: null,
    cacheReadPerM: null,
    cacheWritePerM: null,
    searchPerK: null,
    pricesChecked: null,
    capabilities: { caching: provider === "anthropic", webSearch: false, effort: false, fallbacks: false },
    note: "Not in models.json: price unknown.",
  };
}

/** The model that answers the player: the saved one, or the default when that one is no longer offered. */
export function playerModel(id: string | undefined): ModelInfo {
  const m = resolveModel(id);
  return m.offered === false ? resolveModel(undefined) : m;
}

/**
 * The cheapest model of a provider, for small side calls such as reading what the player said about themselves (decision 0030): the lowest known
 * input price, else (prices unknown) a "mini" or "nano" model, else the provider's first model.
 */
export function cheapestModel(provider: ProviderId): ModelInfo {
  const own = MODELS.filter((m) => m.provider === provider);
  const priced = own.filter((m) => m.inputPerM !== null).sort((a, b) => a.inputPerM! - b.inputPerM!);
  return priced[0] ?? own.find((m) => /mini|nano|small|haiku/i.test(m.id)) ?? own[0] ?? resolveModel(DEFAULT_MODEL_ID);
}

/** What the Settings list needs: no prices. */
export function listModels(): Array<{ id: string; label: string; provider: ProviderId; providerDefault?: boolean }> {
  return MODELS.filter((m) => m.offered !== false).map((m) => ({ id: m.id, label: m.label, provider: m.provider, providerDefault: m.providerDefault }));
}
