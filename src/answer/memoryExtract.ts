// Reading what the player says about themselves (decision 0028). The answering model doesn't do this while it is busy answering: a small
// separate call does, on the provider's cheapest model, in parallel with the answer. It sees only the player's messages, the schema and what
// memory already holds. It can only propose: the engine checks every proposal against the player's own words, as for any save.
import { cheapestModel } from "./models";
import { normalizeTokens, REMEMBER_TOOL, runRemember, type MemoryBackend } from "./memoryTools";
import { NO_USAGE, type Provider, type Usage } from "./types";

/** First-person statements about a setup, in many wordings. Generous: a wrong hit costs one small call, a miss costs a fact. */
const STATEMENT = [
  /\bi(?:'m| am| was)\b/,
  /\bi(?:'ve| have| had)\b/,
  /\bi (?:also |currently |now |still |just |always |mostly |only |usually |really )*(?:play|use|run|took|take|prefer|main|chose|choose|picked|pick|went|go|like|want|need|wear|wield|equip|socket|slot|allocate|allocated|socketed|swapped|switched|put|got|speak|stack|build|rely)\b/,
  /\bmy (?:build|main|class|ascendancy|character|char|setup|gear|skills?|weapons?|tree|league|budget|goals?|playstyle|defen[cs]es?|offhand|helmet|boots|gloves|amulet|rings?|belt|body armou?r)\b/,
  /\bon (?:hardcore|hc|ssf|solo|softcore|standard|trade|league)\b/,
  /\b(?:on )?(?:weapon set|set) (?:1|2|one|two)\b/,
  /\bsaving (?:up )?for\b/,
  /\b(?:ssf|hardcore|hc)\b/,
];
/** A request to forget or remove something of memory. */
const FORGET_REQUEST = /\b(?:forget|stop remembering|wipe|erase|delete|remove|clear)\b[^.?!]*\b(?:my|that|this|it|them|everything|all|the)\b/;
/** A class or ascendancy named in a message with no question in it ("armor/evasion/bleed duelist, weapon set one ...") is a description of the player's build. */
const CLASS_NAMES =
  /\b(?:warrior|mercenary|ranger|huntress|witch|sorceress|monk|druid|duelist|titan|warbringer|smith of kitava|witchhunter|gemling legionnaire|tactician|deadeye|pathfinder|amazon|ritualist|infernalist|blood mage|lich|stormweaver|chronomancer|disciple of varunastra|invoker|acolyte of chayula|shaman|oracle)\b/;

/** Does a message hold something the player says about their own setup? Pure. Item tokens are ignored. */
export function setupStatement(message: string): boolean {
  const text = normalizeTokens(message).replace(/\[item\d+\]/g, " ").toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  if (text.length < 6) return false;
  // "forget my helmet" is the answering model's job (forget): reading it as a statement about the helmet proposes saving it.
  if (FORGET_REQUEST.test(text)) return false;
  if (STATEMENT.some((re) => re.test(text))) return true;
  return CLASS_NAMES.test(text) && !text.includes("?");
}

export const EXTRACT_SYSTEM = `You read what a Path of Exile 2 player says about themselves and file it by calling remember. You write nothing else.

- Save only statements the player makes about their OWN setup, habits or goals: their build, class, main skill, skills with their supports (and weapon set), gear they say they wear, keystones and notables they took, league or mode (hardcore, SSF, trade), budget, what they are saving for, how they like answers.
- Save nothing from questions, hypotheticals ("if I were a monk", "is bleed Duelist good?"), what other people play ("my friend plays ..."), wishes to try something, advice, requests to forget something, or anything the assistant said. If there is nothing to save, call remember with empty lists.
- Every fact needs a place from the list, a value and a quote: none of the three may be left out. "I'm a bleed Duelist" is place build.archetype, value "bleed Duelist". "I'm on hardcore SSF" is two facts: preferences.hardcore ("hardcore") and preferences.playMode ("solo self-found"). "I took Resolute Technique" is passives.keystones or passives.notables with the passive's name. "I'm saving for a new helmet, about 5 divines" is one fact, goals.upgrade.helmet, with nothing in preferences.
- Quote the player's words exactly in each entry's quote: the whole clause that says it (a clause ends at a comma, a full stop or a question mark), as written, such as "I play a Monk with a quarterstaff" or "I'm on hardcore SSF". Never quote the question that follows, and never quote only a word or two. A description with no verb ("armor/evasion/bleed duelist", "weapon set one two-handed sword") is quoted as it stands.
- Skills go in the skills list: one entry per skill and weapon set (weapon_set 1 or 2) with the supports the player names for it, exactly as they wrote them ("magnified area 2"). A weapon the player describes without showing it goes in build.playstyle, not in equipment. Equipment needs an attached item (its ref).
- A place that already holds what they say needs no new entry. A changed value replaces it.`;

export interface ExtractOptions {
  provider: Provider;
  backend: MemoryBackend;
  /** The player's message as the model reads it ("[item1: Doom Crown]"). */
  question: string;
  /** The player's earlier messages in the thread, newest last. At most two are sent. */
  previous: string[];
  /** What memory holds now (the prompt's memory block), so a repeated fact isn't saved again. */
  known?: string;
  maxTokens?: number;
}

export interface ExtractResult {
  /** The call was made. */
  ran: boolean;
  usage: Usage;
  /** Why it failed or saved nothing it was asked to. Never shown to the player. */
  error?: string;
  /** What the call returned and what became of it: for the eval report and the log, never shown to the player. */
  detail?: ExtractDetail;
}

export interface ExtractDetail {
  /** The model gave a remember call at all (a forced call should always be there), and the provider's stop reason. */
  called: boolean;
  stop?: string;
  /** The entries it proposed, as it wrote them. */
  proposals: unknown[];
  /** Places saved, and what the engine refused with its reason. */
  saved: string[];
  refused: Array<{ label: string; reason: string }>;
}

/**
 * One small call, only when the message holds a statement about the player's setup. It never throws: a failure is returned, to be logged and ignored.
 * What it saves is in `backend.changes`, so the line under the answer is made from it.
 */
export async function extractMemory(o: ExtractOptions): Promise<ExtractResult> {
  if (!setupStatement(o.question)) return { ran: false, usage: NO_USAGE };
  try {
    const items = o.backend.items();
    const earlier = o.previous.slice(-2);
    const text = [
      o.known ? `Already in memory:\n${o.known}` : "Nothing is in memory yet.",
      items.length ? `Items attached to the latest message: ${items.map((i) => i.ref).join(", ")}.` : "",
      earlier.length ? `Earlier messages of the player:\n${earlier.map((m) => `- ${m}`).join("\n")}` : "",
      `Latest message of the player:\n${o.question}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const reply = await o.provider.chat({
      system: EXTRACT_SYSTEM,
      messages: [{ role: "user", text }],
      tools: [REMEMBER_TOOL],
      allowTools: true,
      forceTool: REMEMBER_TOOL.name,
      maxTokens: o.maxTokens ?? 1200,
    });
    const call = reply.message.toolCalls.find((c) => c.name === REMEMBER_TOOL.name);
    const raw = call?.input?.entries;
    const entries = Array.isArray(raw) ? raw : [];
    const detail: ExtractDetail = { called: !!call, stop: reply.stop, proposals: entries, saved: [], refused: [] };
    // A list sent as text (some models do that for nested schemas) is read, not dropped.
    if (!entries.length && typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          detail.proposals = parsed;
          call!.input = { ...call!.input, entries: parsed };
        }
      } catch {
        // Left as no proposals: the detail says the call was made and gave none.
      }
    }
    if (!detail.proposals.length) return { ran: true, usage: reply.usage, detail };
    const before = { saved: o.backend.changes.saved.length, refused: o.backend.changes.refused.length };
    runRemember(call!.input, o.backend);
    detail.saved = o.backend.changes.saved.slice(before.saved).map((s) => s.label);
    detail.refused = o.backend.changes.refused.slice(before.refused).map((r) => ({ label: r.label, reason: r.reason }));
    return { ran: true, usage: reply.usage, detail };
  } catch (err) {
    return { ran: true, usage: NO_USAGE, error: err instanceof Error ? err.message : String(err) };
  }
}

/** The model that reads statements for a provider: its cheapest. */
export const extractionModel = cheapestModel;
