import { createProvider } from "../answer/providers";
import type { ModelInfo, Provider } from "../answer/types";
import { getSettings } from "./settings";

// The one gate for AI (issue #105). While the player has AI off (`aiOff` in settings, which leaves the saved key and the chosen model alone),
// no request of any kind goes to an AI provider. Every call that can reach one goes through `providerFor` or `requireAi`:
// answers and their web searches (ai.ts), the key check (keys.ts) and, with the memory feature, extraction (src/answer/memoryExtract.ts).

export class AiOffError extends Error {
  constructor(what = "AI") {
    super(`${what} is off. Turn AI on in Settings to use it.`);
  }
}

/** The player turned AI off. Not the same as having no key: the key stays saved. */
export const aiIsOff = (): boolean => !!getSettings().aiOff;

/** Throws `AiOffError` while AI is off. Call it first in anything that is about to contact a provider. */
export function requireAi(what?: string): void {
  if (aiIsOff()) throw new AiOffError(what);
}

/** The only way the app makes a provider: it refuses while AI is off. */
export function providerFor(model: ModelInfo, opts: Parameters<typeof createProvider>[1]): Provider {
  requireAi();
  return createProvider(model, opts);
}
