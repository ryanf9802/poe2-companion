import { app } from "electron";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { log } from "./log";
import { addTurn, normalizeThreads, type HistoryTurn, type Thread, type ThreadMeta } from "./history";
import type { Doc } from "../engine/docs/types";

// Main owns history.json in userData: { version: 1, threads: Thread[] }, most recently updated first.

const file = (): string => path.join(app.getPath("userData"), "history.json");

let threads: Thread[] = [];
let writing: Promise<void> = Promise.resolve();
/** Documents of threads that have no saved turn yet (a thread is saved once something is asked, and the first answer may be what makes a document). */
const pending = new Map<string, Doc[]>();

export async function loadHistory(): Promise<void> {
  try {
    threads = normalizeThreads(JSON.parse(await readFile(file(), "utf8")));
  } catch {
    threads = [];
  }
}

export const newThreadId = (): string => randomUUID();
export const listThreads = (): Thread[] => threads;
export const getThread = (id: string | undefined): Thread | undefined => (id ? threads.find((t) => t.id === id) : undefined);

function persist(): void {
  const body = JSON.stringify({ version: 1, threads }, null, 1);
  writing = writing.then(() => writeFile(file(), body)).catch((err: unknown) => log("historySaveFailed", err instanceof Error ? err : { error: String(err) }));
}

export function recordTurn(meta: ThreadMeta, turn: HistoryTurn): void {
  const docs = meta.docs ?? pending.get(meta.id);
  pending.delete(meta.id);
  threads = addTurn(threads, { ...meta, ...(docs ? { docs } : {}) }, turn);
  persist();
}

/** The documents of a conversation as they are now, saved or not yet. */
export const getDocs = (threadId: string | undefined): Doc[] => (threadId ? (pending.get(threadId) ?? getThread(threadId)?.docs ?? []) : []);

/** The conversation's documents changed (the model made one, or the player ticked a row): saved at once, with the thread when it is saved. */
export function putDocs(threadId: string, docs: Doc[]): void {
  const thread = getThread(threadId);
  if (!thread) {
    pending.set(threadId, docs);
    return;
  }
  const { docs: _old, ...rest } = thread;
  void _old;
  // The thread keeps its place in the list: ticking a row is not asking a question.
  threads = threads.map((t) => (t.id === threadId ? { ...rest, ...(docs.length ? { docs } : {}) } : t));
  persist();
}
