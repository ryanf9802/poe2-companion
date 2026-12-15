# 0019: One answer pipeline, swappable models, cost records and evals

- **Status:** proposed
- **Date:** 2026-12-15
- **Issues:** #28, #29, #17
- **Builds on:** [0004](0004-answer-pipeline.md), [0007](0007-llm-providers.md), [0015](0015-wiki-lookups.md), [0016](0016-ask-first-panel.md), [0018](0018-currency-rates.md)

## Context

The prompt, tools and tool loop lived in the Electron app and used Anthropic's types throughout. Decision 0007 asks for two providers, and the maintainer wants evals that run the same code the app runs.

## Decision

- **`src/answer/` holds the whole pipeline** and imports nothing from Electron: system prompt, message building, tool definitions and execution, the loop, source splitting and component resolution. The app passes in what depends on it (key, saved profile, item facts, wiki index, log function). The eval runner passes its own.
- **Provider interface.** One call: a conversation and tools in; text, tool calls, usage (input, output, cache read, cache write, server searches) and a stop reason (answered, wants tools, refused, cut off) out, with streamed text on the way. The types are ours; only the adapters (`src/answer/providers/`) import SDK types. State a provider needs back unchanged (Anthropic thinking and fallback blocks) travels in an opaque field the loop never reads.
- **Adapters.** Anthropic keeps today's behaviour: streaming, prompt caching, the server-side fallback beta, effort, and dropping tool calls made before a fallback. OpenAI uses the official SDK's Chat Completions API (the one compatible services such as OpenRouter and Ollama also offer), with an optional base URL.
- **Capability flags** per model (caching, web search, effort, fallbacks) decide what an adapter sends. If a model refuses the effort or fallback setting anyway, the Anthropic adapter drops both and asks again. Web search for meta questions (#22) is not built; the interface has a marked place for it and the search count is already in usage.
- **Models are data, not code.** `src/answer/models.json` lists id, provider, label, prices per million tokens, the date they were checked and capabilities, plus the default and the fixed grader model. An unlisted id works with an unknown price. A price that isn't confirmed stays `null` and its cost shows as unknown, never as zero. The OpenAI entries have no prices yet.
- **Settings.** A `model` setting (default `claude-opus-5-5`, so nothing changes for the player) and one key per provider, stored encrypted as before (`anthropic-key.bin` is untouched; OpenAI's is `openai-key.bin`). `openaiBaseUrl` is a settings.json-only value.
- **Cost records.** One line per answer in `costs.jsonl` in the app's data folder: time, provider, model, tokens by kind, searches, lookups, rounds, duration, whether an item was in the question, estimated cost. No question or answer text, and nothing is sent anywhere. Settings shows today and the last 30 days in one line; `npm run costs` prints averages by model.
- **Evals** (`evals/cases/*.json`, runner in `src/evals/`). Cases carry a question, optional item, saved gear and build, a pinned game version, and checks. Code decides what it can: contains, numbers in a range, numbers equal to engine output computed at run time, tool used, component used, length, and sources limited to what the model read. A model-graded check is allowed only where code can't decide; it has a written rubric, runs with one fixed grader model, and is reported apart from accuracy. Meta questions have no single right answer, so each criterion is reported on its own and they are not in the pass rate. A check whose expected fact can't be traced to the engine or the wiki index is marked `unverified`: it runs and is shown but is not scored.
- **The runner** prints an estimate first, never starts an answer that could pass `--max-cost` (default $1.00), runs a few cases in parallel and writes Markdown and JSON reports to `evals/reports/` (gitignored). Lookups can be recorded and replayed (`--tools record|replay`) so models are compared on identical facts. It never runs in CI by default; `--fake` uses a scripted model with no key or network, and that is what CI tests.
- **The key.** Plain Node mode reads `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. `npm run eval:app` runs the same runner inside Electron's main process, started as the app `poe2-companion` with its default folders (the only way safeStorage decrypts), loading the key through the app's own `src/app/keys.ts` and never printing it. It opens no window, registers no input hooks, and writes none of the app's files. The app test runs it with the fake model in a throwaway profile.

## Consequences

- Switching or comparing models is a settings or command-line change; the app and the evals can't drift apart.
- Two adapters to keep working. Contract tests run the same scripted conversation through both with recorded-style responses; the OpenAI adapter has not yet run against the real service.
- OpenAI costs stay unknown until prices are confirmed and added to `models.json`.
- Cost estimates before a run are a rough guess from typical token counts; real answers vary several-fold.
