import Anthropic from "@anthropic-ai/sdk";
import { app, safeStorage } from "electron";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runAnswer, TOOLS } from "./answerLoop";
import { log } from "./log";
import { exchangeRates, wikiLookup } from "./wiki";

// Decision 0004/0007: the engine computes facts, the model explains and decides.
// Anthropic first; the OpenAI adapter comes with #28.

const MODEL = process.env.POE2_MODEL ?? "claude-opus-5-5";

const SYSTEM = `You are a Path of Exile 2 assistant inside an in-game overlay. Players glance at your answer mid-game, between fights.

Keep it short and easy to scan:
- Start with the verdict in bold on its own line ("**No.**", "**Keep it: T3 of 8.**"), then a blank line.
- Then either one component (below) or 2–4 bullets of one short line each. Use **bold** for the key number or term in each bullet.
- Use a numbered list for steps, and a small Markdown table (2–4 columns) only when comparing several things.
- Separate parts with blank lines. Never write a paragraph over 2 sentences. No restating the question, no summary, no closing caveat.
- About 60 words in total for most questions. The player can ask a follow-up, so leave out detail they didn't ask for.
- End with one last line naming what you used: "Sources: Page title; Page title". For table data, write "Data: areas". The app turns it into links. Leave the line out if you used no wiki.

Components. Put one on its own line, with a blank line around it, when seeing the item or the comparison helps more than words:
- [[item:REF]] draws an item card: name, main stats and mods with tier and roll.
- [[compare:REF_A,REF_B]] draws a table of the two items' stats and the difference between them.
REF is "hovered" (the item the player is hovering, when there is one) or a gear slot id from the list in the message, such as weapon1 or ring2. Use only refs that exist. The app fills in the numbers from the engine, so don't repeat them in the text: name at most the one or two that make your verdict. Use a component only when it helps; most answers need none. Never use one for a question about the game itself.

Example:
Q: is this better than what I wear (hovering a sword, weapon1 holds one)
A:
**Yes: about 12% more DPS.**

[[compare:hovered,weapon1]]

- The **physical roll** is the whole gain.
- You lose **8 accuracy**, which won't matter.

Example:
Q: will efficiency 2 reduce the glory cost of war banner
A:
**No.**

- Efficiency II **can't support skills that reserve Spirit**.
- War Banner reserves **30 Spirit**, so the gem won't link.
- Glory is a **requirement**, not a cost, so cost reduction wouldn't touch it anyway.

Sources: Efficiency II; War Banner

Rules:
- Item facts, tiers, ranges, comparisons and calculated percentages come from the app's engine and are exact. When <comparison> facts are given, your verdict must agree with them. Use them; never invent or re-estimate numbers the facts already give. If you need a number the facts don't have, say so instead of guessing.
- Tier numbers: T1 is the best tier on that base.
- "Upgrade options" percentages are changes to the item's own DPS or total defence, not the whole character. Say so when it matters.
- Use the <character> block when present. If the answer depends on the build and you don't know it, answer the common case and name the one thing that would change it.
- Never add caveats about patches, game versions or data being out of date: the app tracks that itself and tells the player. If the message carries an "App status" line, it is context only: the player has already been told, so don't repeat it.
- What a currency is worth changes by the hour: always use currency_rate, never the wiki or your memory. Put the rate in the verdict, like "**1 Divine = 143 Exalted.**", and say how old it is in a few words. Its source line is "Sources: Currency Exchange".
- For game facts and mechanics, trust the wiki over your own memory. Never name a source you didn't read.

Finding the answer:
- The message may include <wiki> excerpts from a quick first search. If they answer the question, answer straight away.
- If they don't, look it up with the tools before answering. Never reply that the wiki "doesn't say" or "doesn't list" something until you have searched, read the likely pages and checked the tables.
- Work answers out from what you find. If no page states a total, query the table, list the rows and count them. If two facts together settle it, combine them.
- For counts, look at the names first and leave out unused entries and duplicates. Say what you counted in a few words, like "Act 1: 14".
- If it still can't be settled, give your best estimate, say it's an estimate, and say what it rests on.
- Call several tools at once when the lookups are independent. Don't narrate the lookups.`;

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

export interface AskOptions {
  /** The engine's facts about the item in question. */
  facts?: string;
  history: Turn[];
  question: string;
  /** Excerpts from the first, automatic wiki search. */
  wiki?: string;
  character?: string;
  /** Engine comparison of the hovered item with what the player has saved in its slot(s). */
  comparison?: string;
  /** Slot ids that hold recorded gear: the refs a component may use besides "hovered". */
  slotIds?: string[];
  /** Set only when the app knows its data or version doesn't match the game (src/app/compat.ts). */
  compatNote?: string;
  onText: (delta: string) => void;
  /** A wiki lookup is starting; text streamed before it isn't part of the answer. */
  onLookup: (label: string) => void;
}

/** The messages for one question: the engine's facts go first, wiki excerpts with this turn only. Pure, so tests can read what the model is told. */
export function buildMessages(o: Pick<AskOptions, "facts" | "history" | "question" | "wiki" | "character" | "comparison" | "slotIds" | "compatNote">): Anthropic.Beta.BetaMessageParam[] {
  const itemContext =
    (o.facts
      ? `Facts from the app's engine about the item the player is hovering (ref "hovered"):\n<facts>\n${o.facts}\n</facts>`
      : "The player isn't hovering an item (there is no ref \"hovered\").") +
    (o.comparison ? `\n\nThe engine's comparison of that item with the gear the player has saved in its slot:\n<comparison>\n${o.comparison}\n</comparison>` : "") +
    (o.character
      ? `\n\nThe player's character and the gear they recorded as equipped:\n<character>\n${o.character}\n</character>`
      : "") +
    (o.slotIds?.length ? `\n\nSlot ids that hold recorded gear (refs for components): ${o.slotIds.join(", ")}.` : "");
  // Wiki excerpts are looked up for the current question, so they go with this turn only.
  const wikiBlock = o.wiki ? `Excerpts from poe2wiki.net that matched this question (CC BY-NC-SA 3.0):\n<wiki>\n${o.wiki}\n</wiki>\n\n` : "";
  const statusBlock = o.compatNote ? `${o.compatNote}\n\n` : "";

  const messages: Anthropic.Beta.BetaMessageParam[] = o.history.map((turn, i) => ({
    role: turn.role,
    content: i === 0 && turn.role === "user" ? `${itemContext}\n\nQuestion: ${turn.content}` : turn.content,
  }));
  messages.push({ role: "user", content: `${o.history.length ? "" : `${itemContext}\n\n`}${statusBlock}${wikiBlock}Question: ${o.question}` });
  return messages;
}

/** Ask a question with the engine's facts attached. The model can look things up on the wiki before it answers. */
export async function ask(o: AskOptions): Promise<string> {
  const messages = buildMessages(o);

  return runAnswer({
    messages,
    wiki: wikiLookup(),
    rates: exchangeRates(),
    onText: o.onText,
    onLookup: o.onLookup,
    onTool: (info) => log("lookup", info),
    call: async (msgs, lookups, onText) => {
      const stream = getClient().beta.messages.stream({
        model: MODEL,
        max_tokens: 8000,
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        tools: TOOLS,
        tool_choice: { type: lookups ? "auto" : "none" },
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        messages: msgs,
      } as Anthropic.Beta.MessageCreateParamsStreaming);
      stream.on("text", onText);
      return stream.finalMessage();
    },
  });
}
