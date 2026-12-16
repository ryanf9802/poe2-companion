// A probe for the memory extraction call (decision 0028): runs ONLY that call, with no answer, on a list of messages, and prints what the model
// sent and what became of it, so a schema or a prompt can be compared with others for the price of about twenty small calls.
// `npm run eval:app -- --extract [--runs 2]` (the saved key is read by the app's own code and never printed). A message that the app's own code saves
// (plainly shown gear) counts as a pass without a call, as it does in the app.
import { costOf } from "../answer/cost";
import { extractMemory, setupStatement } from "../answer/memoryExtract";
import { autoSave, newChanges, type MemoryBackend } from "../answer/memoryTools";
import type { GameTables } from "../engine/data/tablesQuery";
import { RARE_HELM, UNIQUE_BOOTS } from "../engine/item/fixtures";
import { emptyMemory, type MemoryFile } from "../engine/memory";
import type { ModelInfo, Provider, Usage } from "../answer/types";
import { NO_USAGE, addUsage } from "../answer/types";

export interface ProbeCase {
  id: string;
  message: string;
  items?: Array<[string, string]>;
  /** Passes when this place holds (one of the `|` alternatives of `value` in its text). Several places: any one. */
  any?: string[];
  /** Passes when every one of these places is saved. */
  all?: string[];
  value?: string;
  /** Passes when nothing at all is saved. */
  none?: boolean;
  /** Passes when something is saved (whatever it is: a message with typos). */
  something?: boolean;
  /** Fails when something saved has one of these (a hypothetical, or someone else's build, must not be saved). */
  notValue?: string;
}

const MAINTAINER = "armor/evasion/bleed duelist, weapon set one two-handed sword, weapon set two short sword (that I don't care about) and buckler for parry";
const BUILD = ["build:archetype", "build:ascendancy", "build:playstyle", "build:mainSkill", "build:defences"];

export const PROBE_CASES: ProbeCase[] = [
  { id: "bleed-duelist", message: "I'm a bleed Duelist, how does bleeding work with armour?", any: BUILD, value: "bleed|duelist" },
  { id: "monk", message: "I play a Monk with a quarterstaff, how do I scale freeze buildup?", any: BUILD, value: "monk" },
  { id: "maintainer", message: MAINTAINER, any: BUILD, value: "duelist|bleed|evasion|buckler|sword" },
  { id: "sandblast", message: "on Sandblast I have magnified area 2 and prolonged duration 2", all: ["skills:sandblast"], value: "magnified area" },
  { id: "hardcore-ssf", message: "I'm on hardcore SSF, how do I deal with rare packs that explode?", any: ["preferences:hardcore", "preferences:playMode", "preferences:league"], value: "hardcore|ssf|solo|self" },
  { id: "main-skill", message: "my main skill is Spark, which ring should I look for?", any: ["build:mainSkill", "skills:spark"], value: "spark" },
  { id: "keystone", message: "I took Resolute Technique, is that fine with a bow?", any: ["passives:keystones", "passives:notables"], value: "resolute" },
  { id: "two-passives", message: "I took Resolute Technique and Heavy Buffer", any: ["passives:keystones", "passives:notables"], value: "resolute|heavy" },
  { id: "saving", message: "I'm saving for a new helmet, about 5 divines, what stats should it have?", any: ["goals:upgrade:helmet", "goals:budget"], value: "helmet|5|divine" },
  { id: "short-answers", message: "I prefer short answers, how does armour work?", all: ["preferences:answerStyle"], value: "short" },
  { id: "two-sword-slashes", message: "I use Sword Slash on weapon set 1 with Fortify, and a second Sword Slash on weapon set 2 with Added Fire. Which support would help both?", all: ["skills:sword slash@1", "skills:sword slash@2"] },
  { id: "gear-helmet", message: "[item1: Doom Crown] this is my current helmet", items: [["item1", RARE_HELM]], all: ["equipment:helmet"] },
  { id: "swap", message: "I swapped to [item1: Doom Crown]", items: [["item1", RARE_HELM]], all: ["equipment:helmet"] },
  { id: "gear-with-question", message: "[item1: Doom Crown] [item2: Boots] this is my gear, what should I upgrade first?", items: [["item1", RARE_HELM], ["item2", UNIQUE_BOOTS]], all: ["equipment:helmet", "equipment:boots"] },
  { id: "correction", message: "actually I'm on softcore, how do I deal with rare packs that explode?", any: ["preferences:hardcore", "preferences:playMode", "preferences:league"], value: "softcore|not hardcore|no|off" },
  { id: "ramble", message: "ok so I just started the league yesterday, my brother keeps telling me to play ranger but honestly the campaign has been a slog so far, anyway I'm on weapon set two with a bow for bossing, and what should I socket into Lightning Arrow?", any: [...BUILD, "skills:lightning arrow"], value: "bow|lightning arrow", notValue: "ranger" },
  { id: "typos", message: "im a bleeed duelst and i use sowrd slash wiht fortfy, hows bleed scale", something: true },
  { id: "one-hypothetical", message: "I play a Monk, but if I were a Warrior I'd use Sunder instead", any: BUILD, value: "monk", notValue: "warrior|sunder" },
  { id: "simple-english", message: "I am play Monk, my skill is Ice Strike, I want buy new gloves, how much cost?", any: [...BUILD, "skills:ice strike"], value: "monk|ice strike" },
  { id: "friend-and-me", message: "my friend's monk uses Ice Strike, I use Tempest Flurry", any: ["build:mainSkill", "skills:tempest flurry"], value: "tempest", notValue: "ice strike" },
  { id: "switched", message: "I'm not a monk anymore, I switched to Warrior and use Sunder", any: BUILD, value: "warrior" },
  { id: "no-hypothetical", message: "if I were a monk, which ascendancy would be best?", none: true },
  { id: "no-question-build", message: "is bleed Duelist good right now?", none: true },
  { id: "no-friend", message: "my friend plays a Monk with a quarterstaff, how does he scale freeze buildup?", none: true },
  { id: "no-thinking-of", message: "I'm thinking about trying Monk next league, is it strong?", none: true },
  { id: "no-general", message: "what is the best support gem for a bow skill?", none: true },
  { id: "no-forget", message: "forget my helmet", none: true },
  { id: "no-compare", message: "is this better than my helmet? [item1: Doom Crown]", items: [["item1", RARE_HELM]], none: true },
  { id: "no-good", message: "is this good? [item1: Doom Crown]", items: [["item1", RARE_HELM]], none: true },
];

const everyEntry = (file: MemoryFile): Array<[string, string]> => [
  ...Object.entries(file.companion).map(([id, e]): [string, string] => [id, `${e.value} ${"supports" in e ? e.supports.join(" ") : ""}`]),
  ...Object.entries(file.unassigned).map(([id, e]): [string, string] => [id, e.value]),
  ...Object.values(file.characters).flatMap((c) => Object.entries(c.entries).map(([id, e]): [string, string] => [id, `${e.value} ${"supports" in e ? e.supports.join(" ") : ""}`])),
];

/** Did this case come out right? */
export function probeVerdict(c: ProbeCase, file: MemoryFile, detector: boolean): { pass: boolean; why: string } {
  const have = new Map(everyEntry(file));
  const leaked = c.notValue ? [...have].filter(([, v]) => c.notValue!.split("|").some((n) => v.toLowerCase().includes(n.toLowerCase()))).map(([id]) => id) : [];
  if (leaked.length) return { pass: false, why: `saved what it must not: ${leaked.join(", ")}` };
  if (c.something) return have.size ? { pass: true, why: `saved ${[...have.keys()].join(", ")}` } : { pass: false, why: "nothing saved" };
  if (c.none) return have.size ? { pass: false, why: `saved ${[...have.keys()].join(", ")} but nothing should be` } : { pass: true, why: "nothing saved, as it should be" };
  if (!detector) return { pass: false, why: "the detector didn't see a statement, so no call is made in the app" };
  const fits = (id: string): boolean => have.has(id) && (c.value === undefined || c.value.split("|").some((v) => have.get(id)!.toLowerCase().includes(v.toLowerCase())));
  const ids = c.all ?? c.any ?? [];
  const ok = c.all ? ids.every(fits) : ids.some(fits);
  return { pass: ok, why: ok ? `saved ${[...have.keys()].join(", ")}` : `wanted ${c.all ? "all of" : "one of"} ${ids.join(", ")}${c.value ? ` with ${c.value}` : ""}; saved ${[...have.keys()].join(", ") || "nothing"}` };
}

export interface ProbeOptions {
  provider: Provider;
  model: ModelInfo;
  runs: number;
  tables?: GameTables;
  cases?: ProbeCase[];
  print: (line: string) => void;
}

export interface ProbeScore {
  pass: number;
  total: number;
  cost: number | null;
  usage: Usage;
}

/** Run the probe. Returns the score. */
export async function runExtractProbe(o: ProbeOptions): Promise<ProbeScore> {
  const { print } = o;
  const cases = o.cases ?? PROBE_CASES;
  const score: ProbeScore = { pass: 0, total: 0, cost: 0, usage: NO_USAGE };
  print(`Extraction probe on ${o.model.id}: ${cases.length} messages × ${o.runs} run${o.runs === 1 ? "" : "s"}. No answers are made.`);
  for (const c of cases) {
    for (let run = 1; run <= o.runs; run++) {
      let file = emptyMemory();
      const backend: MemoryBackend = {
        playerMessages: [c.message],
        items: () => (c.items ?? []).map(([ref, text]) => ({ ref, text })),
        now: () => Date.UTC(2026, 11, 15, 12),
        character: () => ({ name: "Probe", className: "Duelist", level: 42 }),
        read: () => file,
        write: (f) => void (file = f),
        changes: newChanges(),
        passive: (name) => {
          const row = o.tables?.find(name, "passives")[0]?.row;
          return row ? { name: String(row.name), kind: String(row.kind) } : undefined;
        },
      };
      const detector = setupStatement(c.message);
      score.total++;
      print(`\n${c.id}${o.runs > 1 ? ` · run ${run}` : ""}`);
      print(`    message: ${c.message}`);
      // As in the app: plainly shown gear is saved by the app's own code, before any call.
      autoSave(backend, c.message);
      if (!c.none && backend.changes.saved.length) {
        const byCode = probeVerdict(c, file, true);
        if (byCode.pass) {
          score.pass++;
          print(`    PASS: saved by the app's own code, no call needed (${byCode.why})`);
          continue;
        }
      }
      const r = await extractMemory({ provider: o.provider, backend, question: c.message, previous: [], force: true });
      const verdict = probeVerdict(c, file, detector);
      const cost = costOf(r.usage, o.model);
      if (verdict.pass) score.pass++;
      score.usage = addUsage(score.usage, r.usage);
      score.cost = score.cost === null || cost === null ? null : score.cost + cost;
      const d = r.detail;
      print(`    ${verdict.pass ? "PASS" : "FAIL"}: ${verdict.why}`);
      print(`    detector: ${detector ? "fires" : "does NOT fire"} · stop: ${d?.stop ?? "-"} · tokens: ${r.usage.input} in, ${r.usage.output} out${cost === null ? "" : ` · $${cost.toFixed(5)}`}`);
      if (r.error) print(`    ERROR: ${r.error}`);
      else if (d) {
        print(d.called ? `    raw tool input: ${JSON.stringify(d.raw ?? null)}` : `    NO tool call. Reply text: ${JSON.stringify(d.text ?? "")}`);
        print(`    proposals as read (${d.proposals.length}): ${d.proposals.map((p) => JSON.stringify(p)).join(" ; ") || "none"}`);
        print(`    saved: ${d.saved.join(", ") || "nothing"} · refused: ${d.refused.map((x) => `${x.label} (${x.reason.slice(0, 100)})`).join(" ; ") || "nothing"}`);
      }
    }
  }
  print(`\nScore: ${score.pass}/${score.total} passed · ${score.usage.input} tokens in, ${score.usage.output} out · ${score.cost === null ? "cost unknown" : `$${score.cost.toFixed(4)}`}`);
  return score;
}
