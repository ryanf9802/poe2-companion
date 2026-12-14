# 0001: Issues for work, decision records for accepted design

- **Status:** accepted
- **Date:** 2026-12-14

## Context

The project will be built mostly by AI agents from different tools, with one maintainer, and later shared publicly. Agents lose their memory between sessions, and each tool keeps its own private notes that others can't see. Free-form planning documents go stale and are hard to tell apart from settled decisions.

## Decision

- **GitHub Issues** hold all work: features, bugs, tasks and design proposals under discussion. Milestones group them by phase.
- **Issue comments are the working memory** for a task: plans, checkpoints and handoffs. Any contributor using any tool can read and write them.
- **Accepted decisions** are short records in `docs/decisions/`, changed only through reviewed PRs, so the spec changes in the same PR as the code it governs.
- **`AGENTS.md`** is the single guide for contributors. Tool-specific files (like `CLAUDE.md`) only point to it.
- `main` is protected: PRs with passing CI, squash merge, no force pushes.
- For now, agents act through the maintainer's GitHub account. A dedicated bot account comes later (tracked in an issue), so the maintainer can be a required reviewer.

## Consequences

- No dependency on any agent vendor: everything is git, GitHub and plain files.
- Agents must comment as they work. Work without comments can't be resumed by someone else.
- Some overhead per change (an issue, a branch, a PR). Accepted in exchange for a clear history.
