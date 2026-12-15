import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { ModelInfo, Provider, ProviderId } from "../types";
import { AnthropicProvider, type AnthropicClientLike } from "./anthropic";
import { OpenAIProvider, type OpenAIClientLike } from "./openai";

export interface ProviderConfig {
  /** The key. Anthropic also works without one when an environment variable or `ant auth login` profile exists. */
  apiKey?: string;
  /** OpenAI only: a compatible service (OpenRouter, Ollama and the like). */
  baseUrl?: string;
}

/** The adapter for a model, built on the provider's official SDK. */
export function createProvider(model: ModelInfo, config: ProviderConfig = {}): Provider {
  if (model.provider === "anthropic") {
    const client = config.apiKey ? new Anthropic({ apiKey: config.apiKey }) : new Anthropic();
    return new AnthropicProvider({ client: client as unknown as AnthropicClientLike, model: model.id, capabilities: model.capabilities });
  }
  const baseURL = config.baseUrl?.trim() || undefined;
  const client = new OpenAI({ ...(config.apiKey ? { apiKey: config.apiKey } : {}), ...(baseURL ? { baseURL } : {}) });
  return new OpenAIProvider({ client: client as unknown as OpenAIClientLike, model: model.id, capabilities: model.capabilities, compatible: !!baseURL });
}

/** Check a key with a call that costs nothing. Throws when the provider rejects it. */
export async function checkKey(provider: ProviderId, key: string, baseUrl?: string): Promise<void> {
  if (provider === "anthropic") {
    await new Anthropic({ apiKey: key }).models.list({ limit: 1 });
    return;
  }
  await new OpenAI({ apiKey: key, ...(baseUrl?.trim() ? { baseURL: baseUrl.trim() } : {}) }).models.list();
}
