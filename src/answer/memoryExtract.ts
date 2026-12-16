// Reading what the player says about themselves (decision 0028). The answering model doesn't do this while it is busy answering: a small
// separate call does, on the provider's cheapest model, in parallel with the answer. It sees only the player's messages, the schema and what
// memory already holds. It can only propose: the engine checks every proposal against the player's own words, as for any save.
import { cheapestModel } from "./models";
import { EQUIPMENT_PLACES, FACT_PLACES, placeEnumDescription } from "./memoryPlaces";
import { normalizeTokens, readLists, REMEMBER_TOOL, runRemember, type MemoryBackend } from "./memoryTools";
import { NO_USAGE, type Provider, type ToolDef, type Usage } from "./types";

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

// ---- the prompt and the tool, in variants (the probe compares them: `npm run eval:app -- --extract --variant a,b,c,d`) ----

const BASE = `You read one message of a Path of Exile 2 player and file what it says about THEM by calling the remember tool. You write no text, only the call.

The message to read is the one inside <player_message>. <earlier_player_messages> and <already_in_memory> are context only.

Most messages that reach you do state something about the player's own setup, habits or goals, and every such statement is saved: "I play a Monk", "I'm on hardcore SSF", "my main skill is Spark", "I took Resolute Technique", "I prefer short answers", "on Sandblast I have magnified area 2", a build described in words ("armor/evasion/bleed duelist, weapon set one two-handed sword"), a gear item they say they wear. Statements often come before a question in the same message: save the statement and ignore the question. A message can hold several statements: save each.

Leave out only what is not a statement about the player: a question, a hypothetical ("if I were a monk"), a wish to try something, what another person plays ("my friend ..."), advice, or a request to forget something. If the message holds nothing to save, send empty lists.

Rules for what you send:
- Every fact has a place from the list, a value and a quote. None of the three may be left out. "I'm a bleed Duelist" is build.archetype, value "bleed Duelist". "I'm on hardcore SSF" is two facts: preferences.hardcore ("hardcore") and preferences.playMode ("solo self-found"). "I took Resolute Technique" is passives.keystones or passives.notables, value the passive's name. "I'm saving for a new helmet, about 5 divines" is one fact, goals.upgrade.helmet, and nothing in preferences.
- The quote is the player's own words, copied exactly: the whole clause that says it (a clause ends at a comma, a full stop or a question mark), such as "I play a Monk with a quarterstaff" or "I'm on hardcore SSF". Never the question that follows, never only a word or two. A description with no verb ("armor/evasion/bleed duelist") is quoted as it stands.
- A skill is saved once per weapon set (weapon_set 1 or 2), with the supports the player names for it, as written ("magnified area 2"). A weapon the player describes without showing it goes in build.playstyle. Worn equipment needs an attached item (its ref).
- Something already in memory needs no new entry; a changed value replaces it.`;

const LISTS_TAIL = `\n\nFill the lists facts, skills and equipment as the message needs.`;
const ALL_THREE_TAIL = `\n\nAlways send all three lists: facts, skills and equipment. A list with nothing for it is an empty list.`;
const FLAT_TAIL = `\n\nSend one list, facts. Each fact has a place, a value and a quote. A skill is a fact with place "skill": value is the skill's name, with supports and weapon_set when the player gives them. A worn item is a fact with place equipment.<slot>, value the item's name and item its ref.`;
const EXAMPLES = `

Examples:
<player_message>I'm a bleed Duelist, how does bleeding work with armour?</player_message>
facts: [{"place":"build.archetype","value":"bleed Duelist","quote":"I'm a bleed Duelist"}]

<player_message>on Sandblast I have magnified area 2 and prolonged duration 2</player_message>
facts: [{"place":"skill","value":"Sandblast","supports":["Magnified Area 2","Prolonged Duration 2"],"quote":"on Sandblast I have magnified area 2 and prolonged duration 2"}]

<player_message>if I were a monk, which ascendancy would be best?</player_message>
facts: []`;

/** The system prompt of the extraction call (the first variant's). */
export const EXTRACT_SYSTEM = BASE + LISTS_TAIL;

/** The flat variants' tool: one list of facts, a skill and a worn item among them, place required. */
const FLAT_TOOL: ToolDef = {
  name: REMEMBER_TOOL.name,
  description: "Save what the player said about themselves: one list of facts, each with a place, a value and the player's words. Send an empty list when there is nothing to save.",
  parameters: {
    type: "object",
    properties: {
      facts: {
        type: "array",
        description: "One entry per fact. A sentence that says two things (hardcore and SSF) is two entries.",
        items: {
          type: "object",
          properties: {
            place: { type: "string", enum: [...FACT_PLACES.map((p) => p.place), "skill", ...EQUIPMENT_PLACES.map((p) => p.place)], description: `Where it goes: ${placeEnumDescription(FACT_PLACES)}; skill (a skill the player uses, value = its name); ${placeEnumDescription(EQUIPMENT_PLACES)}.` },
            value: { type: "string", description: "What to remember there, short: \"bleed Duelist\", \"Spark\", \"Resolute Technique\", \"short\"; for a skill its name; for equipment the item's name." },
            quote: { type: "string", description: "The whole clause of the player's message that says it, copied exactly." },
            supports: { type: "array", items: { type: "string" }, description: "For a skill: the supports named, as written." },
            weapon_set: { type: "integer", enum: [1, 2], description: "For a skill: only when the player says which weapon set." },
            item: { type: "string", description: "For equipment: the ref of the attached item, like item2." },
          },
          required: ["place", "value", "quote"],
        },
      },
    },
    required: ["facts"],
  },
};

/** The same three lists, all of them required at the top level. */
const ALL_REQUIRED_TOOL: ToolDef = { ...REMEMBER_TOOL, parameters: { ...REMEMBER_TOOL.parameters, required: ["facts", "skills", "equipment"] } };

export interface ExtractVariant {
  id: string;
  about: string;
  tool: ToolDef;
  system: string;
}

/** The ways the call can be made. The app uses `EXTRACT_DEFAULT`; the probe runs them side by side. */
export const EXTRACT_VARIANTS: Record<string, ExtractVariant> = {
  a: { id: "a", about: "three lists (facts, skills, equipment), none required", tool: REMEMBER_TOOL, system: BASE + LISTS_TAIL },
  b: { id: "b", about: "three lists, all required at the top level, told to send empty lists", tool: ALL_REQUIRED_TOOL, system: BASE + ALL_THREE_TAIL },
  c: { id: "c", about: "one required flat list of facts (place includes skill and equipment.*)", tool: FLAT_TOOL, system: BASE + FLAT_TAIL },
  d: { id: "d", about: "as c, with three worked examples in the prompt", tool: FLAT_TOOL, system: BASE + FLAT_TAIL + EXAMPLES },
};
export const EXTRACT_DEFAULT = "a";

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
  /** A key of EXTRACT_VARIANTS. */
  variant?: string;
  /** Make the call even when the detector sees no statement (the probe does). */
  force?: boolean;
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
  /** The tool input exactly as received, and the text of the reply when it had no call. */
  raw?: unknown;
  text?: string;
  /** The entries the reader found in it (facts, skills and equipment together). */
  proposals: unknown[];
  /** Places saved, and what the engine refused with its reason. */
  saved: string[];
  refused: Array<{ label: string; reason: string }>;
}

/** The text the model reads: the message to extract from, marked, and the rest as context. */
export function extractionText(o: Pick<ExtractOptions, "question" | "previous" | "known"> & { items: Array<{ ref: string }> }): string {
  const earlier = o.previous.slice(-2);
  return [
    o.known ? `<already_in_memory>\n${o.known}\n</already_in_memory>` : "<already_in_memory>nothing yet</already_in_memory>",
    earlier.length ? `<earlier_player_messages>\n${earlier.map((m) => `- ${m}`).join("\n")}\n</earlier_player_messages>` : "",
    o.items.length ? `Items attached to the player's message: ${o.items.map((i) => i.ref).join(", ")}.` : "",
    `<player_message>\n${o.question}\n</player_message>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * One small call, only when the message holds a statement about the player's setup. It never throws: a failure is returned, to be logged and ignored.
 * What it saves is in `backend.changes`, so the line under the answer is made from it.
 */
export async function extractMemory(o: ExtractOptions): Promise<ExtractResult> {
  if (!o.force && !setupStatement(o.question)) return { ran: false, usage: NO_USAGE };
  try {
    const variant = EXTRACT_VARIANTS[o.variant ?? EXTRACT_DEFAULT] ?? EXTRACT_VARIANTS[EXTRACT_DEFAULT]!;
    const reply = await o.provider.chat({
      system: variant.system,
      messages: [{ role: "user", text: extractionText({ question: o.question, previous: o.previous, known: o.known, items: o.backend.items() }) }],
      tools: [variant.tool],
      allowTools: true,
      forceTool: variant.tool.name,
      maxTokens: o.maxTokens ?? 1200,
    });
    const call = reply.message.toolCalls.find((c) => c.name === variant.tool.name);
    const lists = call ? readLists(call.input) : { facts: [], skills: [], equipment: [] };
    const proposals = [...lists.facts, ...lists.skills, ...lists.equipment];
    const detail: ExtractDetail = { called: !!call, stop: reply.stop, ...(call ? { raw: call.input } : { text: reply.message.text }), proposals, saved: [], refused: [] };
    if (!proposals.length) return { ran: true, usage: reply.usage, detail };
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
