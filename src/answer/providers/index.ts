import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { ModelInfo, Provider, ProviderId } from "../types";
import { AnthropicProvider, type AnthropicClientLike } from "./anthropic";
import { OpenAIProvider, type OpenAIClientLike } from "./openai";
import { withWatchdog, type StallInfo } from "./watchdog";

export interface ProviderConfig {
  /** The key. Anthropic also works without one when an environment variable or `ant auth login` profile exists. */
  apiKey?: string;
  /** OpenAI only: a compatible service (OpenRouter, Ollama and the like). */
  baseUrl?: string;
  /** A request stalled (see watchdog.ts): for the log. */
  onStall?: (info: StallInfo) => void;
}

/**
 * One SDK client per provider, key and address, kept for the app's life: its connections stay open between questions. (The SDKs take the
 * connection from the process-wide fetch, so a new client per question didn't open new sockets, but nothing else about it is worth redoing.)
 * A different key is a different client, and `forgetClients` drops them all when a key is removed.
 */
const clients = new Map<string, unknown>();
export const forgetClients = (): void => clients.clear();
function client<T>(provider: ProviderId, config: ProviderConfig, make: () => T): T {
  const id = `${provider}\u0000${config.apiKey ?? ""}\u0000${config.baseUrl?.trim() ?? ""}`;
  if (!clients.has(id)) clients.set(id, make());
  return clients.get(id) as T;
}

/** The SDKs' own limits are minutes long; these are backstops behind the watchdog, which acts at seconds. */
const BACKSTOP = { timeout: 60_000 };

/** The adapter for a model, built on the provider's official SDK. */
export function createProvider(model: ModelInfo, config: ProviderConfig = {}): Provider {
  if (model.provider === "anthropic") {
    const sdk = client("anthropic", config, () => (config.apiKey ? new Anthropic({ apiKey: config.apiKey, ...BACKSTOP, streamIdleTimeout: 60_000 }) : new Anthropic({ ...BACKSTOP, streamIdleTimeout: 60_000 })));
    return withWatchdog(new AnthropicProvider({ client: sdk as unknown as AnthropicClientLike, model: model.id, capabilities: model.capabilities }), { onStall: config.onStall });
  }
  const baseURL = config.baseUrl?.trim() || undefined;
  const sdk = client("openai", config, () => new OpenAI({ ...(config.apiKey ? { apiKey: config.apiKey } : {}), ...(baseURL ? { baseURL } : {}), ...BACKSTOP }));
  return withWatchdog(new OpenAIProvider({ client: sdk as unknown as OpenAIClientLike, model: model.id, capabilities: model.capabilities, compatible: !!baseURL }), { onStall: config.onStall });
}

/** Check a key with a call that costs nothing. Throws when the provider rejects it. */
export async function checkKey(provider: ProviderId, key: string, baseUrl?: string): Promise<void> {
  // The player is waiting on this: give up in seconds, not the SDK's minutes.
  const limits = { timeout: 15_000, maxRetries: 1 };
  if (provider === "anthropic") {
    await new Anthropic({ apiKey: key, ...limits }).models.list({ limit: 1 });
    return;
  }
  await new OpenAI({ apiKey: key, ...limits, ...(baseUrl?.trim() ? { baseURL: baseUrl.trim() } : {}) }).models.list();
}
