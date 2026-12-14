# 0007: Anthropic and OpenAI as answer providers

- **Status:** accepted
- **Date:** 2026-12-14
- **Issue:** #27
- **Supersedes:** the model and provider parts of 0004

## Context

Decision 0004 tied answers to one provider and one model. The cost per answer isn't known yet. The maintainer wants to compare providers in real use and may need cheaper alternatives, especially once others use the app (#19).

## Decision

- **Two providers at launch: Anthropic and OpenAI.** The player picks one during setup and supplies their own key.
- **A thin provider interface in our code** (stream a reply, call tools, report usage), with one adapter per provider on its official SDK. Engine tools are defined once as JSON Schema and converted per provider.
- **The OpenAI adapter accepts a custom base URL**, so OpenAI-compatible services (OpenRouter, local models through Ollama, others) can be tried without new code.
- **Models are set per task tier in config, never in code:** `fast` for lookups and `smart` for crafting and build reasoning. Defaults are chosen from eval results.
- **Provider-specific features sit behind capability flags** (Anthropic prompt caching, each provider's server-side web search), with a fallback when a provider lacks one.
- **Every answer records its provider, model, tokens, latency and estimated cost** locally (#29). Prices live in a data file.

The rest of 0004 still holds: the engine gathers context and computes every number before the model is called, and the model explains and decides.

## Consequences

- Real cost comparisons become possible, and switching providers is a config change.
- Two adapters to build and keep working. Contract tests with recorded responses cover both without live API calls in CI.
- Prompts must work well on both providers. Evals (#17) run per provider.
- A third-party abstraction library was considered and rejected for now: it would make provider-specific features such as caching and web search harder to use. Revisit if we add many providers.
