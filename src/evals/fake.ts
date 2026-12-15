import { ScriptedProvider } from "../answer/providers/scripted";
import type { ToolRunner } from "../answer/tools";

/**
 * A stand-in for a model, for --fake runs (the runner itself is tested in CI without a key). It looks up the question on the wiki once,
 * then answers with a fixed line. Its answers fail most checks, which is fine: this tests the machinery, not any model.
 */
export function fakeModel(): ScriptedProvider {
  return new ScriptedProvider((req) => {
    const last = req.messages.at(-1);
    const question = last?.role === "user" ? (/Question: (.*)$/s.exec(last.text)?.[1] ?? last.text) : "";
    if (req.system.startsWith("You grade")) return { text: '{"pass": true, "reason": "fake judge"}', usage: { input: 500, output: 20 } };
    if (last?.role === "user" && req.allowTools) return { text: "", toolCalls: [{ name: "search_wiki", input: { query: question.slice(0, 60) } }], usage: { input: 1200, output: 40 } };
    return { text: "**Fake answer.**\n\n- Scripted, not from a model.", usage: { input: 1500, output: 30 } };
  });
}

/** Lookups for --fake runs: nothing goes out on the network. */
export const fakeTools: ToolRunner = async (call) => `Fake result for ${call.name}.`;
