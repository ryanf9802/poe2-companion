# 0002: TypeScript, Electron, one package

- **Status:** accepted
- **Date:** 2026-12-14

## Context

The app needs an always-on-top overlay attached to the game window, a global hotkey that can send a keypress, clipboard and screen capture, a local database, calls to an LLM, and an MCP server for use from coding agents. Simplicity matters for both players and contributors.

## Decision

- **TypeScript everywhere.**
- **Electron + React** for the overlay. `electron-overlay-window` attaches the panel to the game window, and `uiohook-napi` handles the global hotkey and the copy keypress. Awakened PoE Trade and Exiled Exchange 2 prove this pattern on PoE.
- **One npm package**, not a monorepo:
  ```
  src/engine/   no UI, no LLM: item parser, data access, calculators, tool definitions
  src/app/      Electron main process + React renderer
  src/mcp/      MCP server entry point wrapping engine tools
  scripts/      data ingestion
  evals/        regression questions
  ```
- **SQLite** (`better-sqlite3` with FTS5) for game data.
- **Windows only** for v1. The game must run in windowed fullscreen.

## Consequences

- The engine is usable without the overlay (tests, MCP, scripts).
- Electron installers are large (~100 MB). Accepted, since its overlay libraries are proven. Tauri was considered and rejected for that reason.
- macOS/Linux support later would mainly mean replacing window tracking and key injection.
