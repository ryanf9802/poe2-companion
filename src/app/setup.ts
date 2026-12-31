import { DEFAULT_MODEL_ID, listModels, playerModel } from "../answer/models";
import type { ProviderId } from "../answer/types";

// The app always needs a model (decision 0035). These say when the player has to set one up, and which one answers. No Electron imports.

export const PROVIDER_IDS: readonly ProviderId[] = ["anthropic", "openai"];

/** No provider has a usable key: the panel shows setup, and nothing else runs. */
export const needsSetup = (hasKey: (provider: ProviderId) => boolean): boolean => !PROVIDER_IDS.some(hasKey);

/**
 * The model to answer with: the chosen one when its provider has a key, else the default (or that provider's default) of one that does.
 * With no key at all the chosen one stays.
 */
export function usableModelId(chosen: string, hasKey: (provider: ProviderId) => boolean): string {
  if (hasKey(playerModel(chosen).provider)) return chosen;
  const keyed = listModels().filter((m) => hasKey(m.provider));
  return (keyed.find((m) => m.id === DEFAULT_MODEL_ID) ?? keyed.find((m) => m.providerDefault) ?? keyed[0])?.id ?? chosen;
}
