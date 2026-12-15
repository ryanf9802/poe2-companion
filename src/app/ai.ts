import Anthropic from "@anthropic-ai/sdk";
import { app, safeStorage } from "electron";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Decision 0004/0007: the engine computes facts, the model explains and decides.
// Anthropic first; the OpenAI adapter comes with #28.

const MODEL = process.env.POE2_MODEL ?? "claude-opus-5-5";

const SYSTEM = `You are a Path of Exile 2 assistant inside an in-game overlay. Players glance at your answer mid-game, between fights.

Keep it short and easy to scan:
- Start with the verdict in bold on its own line ("**No.**", "**T3 of 8: keep it.**"), then a blank line.
- Then the reasons: 2–4 bullets of one short line each. Use **bold** for the key number or term in each.
- Use a numbered list for steps, and a small Markdown table (2–4 columns) only when comparing several things.
- Separate parts with blank lines. Never write a paragraph over 2 sentences. No restating the question, no summary, no closing caveat.
- About 60 words in total for most questions. The player can ask a follow-up, so leave out detail they didn't ask for.
- Put sources on their own last line, in italics.

Example:
Q: will efficiency 2 reduce the glory cost of war banner
A:
**No.**

- Efficiency II **can't support skills that reserve Spirit**.
- War Banner reserves **30 Spirit**, so the gem won't link.
- Glory is a **requirement**, not a cost, so cost reduction wouldn't touch it anyway.

*poe2wiki: Efficiency II, War Banner*

Rules:
- Item facts, tiers, ranges and calculated percentages come from the app's engine and are exact. Use them; never invent or re-estimate numbers the facts already give. If you need a number the facts don't have, say so instead of guessing.
- Tier numbers: T1 is the best tier on that base.
- "Upgrade options" percentages are changes to the item's own DPS or total defence, not the whole character. Say so when it matters.
- Use the <character> block when present. If the answer depends on the build and you don't know it, answer the common case and name the one thing that would change it.
- Never add caveats about patches, game versions or data being out of date: the app tracks that itself and tells the player. If the message carries an "App status" line, it is context only: the player has already been told, so don't repeat it.
- When the message includes <wiki> excerpts from poe2wiki.net, prefer them over your own memory for mechanics. Cite pages once, on the last line, like "*poe2wiki: Glory*". Use only what the excerpts say; if they don't cover the question, say "the wiki doesn't cover this" in a few words and answer from general knowledge. Never cite a page you weren't given.`;

export type Turn = { role: "user" | "assistant"; content: string };

let client: Anthropic | undefined;
let storedKey: string | undefined;

const keyFile = (): string => path.join(app.getPath("userData"), "anthropic-key.bin");

/** Load a key saved from the panel, if any. */
export async function loadStoredKey(): Promise<void> {
  try {
    const encrypted = await readFile(keyFile());
    storedKey = safeStorage.decryptString(encrypted);
  } catch {
    storedKey = undefined;
  }
  client = undefined;
}

/** Check a key with a free call, then store it encrypted with the OS (never in plain text). */
export async function setApiKey(key: string): Promise<void> {
  const trimmed = key.trim();
  const candidate = new Anthropic({ apiKey: trimmed });
  await candidate.models.list({ limit: 1 });
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure storage isn't available on this system.");
  await writeFile(keyFile(), safeStorage.encryptString(trimmed));
  storedKey = trimmed;
  client = candidate;
}

export async function clearApiKey(): Promise<void> {
  await unlink(keyFile()).catch(() => undefined);
  storedKey = undefined;
  client = undefined;
}

/** True when credentials exist: a saved key, an API key env var, or an `ant auth login` profile. */
export function aiConfigured(): boolean {
  return Boolean(
    storedKey ||
      process.env.ANTHROPIC_API_KEY ||
      process.env.ANTHROPIC_AUTH_TOKEN ||
      existsSync(path.join(os.homedir(), ".config", "anthropic")),
  );
}

function getClient(): Anthropic {
  client ??= storedKey ? new Anthropic({ apiKey: storedKey }) : new Anthropic();
  return client;
}

/**
 * Ask a question with the engine's facts attached. Streams text through onText
 * and resolves with the full answer.
 */
export async function ask(
  facts: string | undefined,
  history: Turn[],
  question: string,
  onText: (delta: string) => void,
  wiki?: string,
  character?: string,
  /** Set only when the app knows its data or version doesn't match the game (src/app/compat.ts). */
  compatNote?: string,
): Promise<string> {
  const itemContext =
    (facts
      ? `Facts from the app's engine about the item the player is hovering:\n<facts>\n${facts}\n</facts>`
      : "The player isn't hovering an item.") +
    (character
      ? `\n\nThe player's character and the gear they recorded as equipped:\n<character>\n${character}\n</character>`
      : "");
  // Wiki excerpts are looked up for the current question, so they go with this turn only.
  const wikiBlock = wiki ? `Excerpts from poe2wiki.net that matched this question (CC BY-NC-SA 3.0):\n<wiki>\n${wiki}\n</wiki>\n\n` : "";

  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((turn, i) => ({
    role: turn.role,
    content: i === 0 && turn.role === "user" ? `${itemContext}\n\nQuestion: ${turn.content}` : turn.content,
  }));
  const statusBlock = compatNote ? `${compatNote}\n\n` : "";
  messages.push({ role: "user", content: `${history.length ? "" : `${itemContext}\n\n`}${statusBlock}${wikiBlock}Question: ${question}` });

  const stream = getClient().beta.messages.stream({
    model: MODEL,
    max_tokens: 4000,
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    output_config: { effort: "medium" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages,
  } as Anthropic.Beta.MessageCreateParamsStreaming);

  stream.on("text", (delta) => onText(delta));
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") {
    throw new Error("The model declined to answer this one. Try rephrasing.");
  }
  return final.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}
