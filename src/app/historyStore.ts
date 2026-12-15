import { app } from "electron";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { addTurn, recentQuestions, type HistoryTurn, type Thread, type ThreadMeta } from "./history";

// Main owns history.json in userData: { version: 1, threads: Thread[] }, most recently updated first.

const file = (): string => path.join(app.getPath("userData"), "history.json");

let threads: Thread[] = [];
let writing: Promise<void> = Promise.resolve();

export async function loadHistory(): Promise<void> {
  try {
    const saved = JSON.parse(await readFile(file(), "utf8")) as { threads?: Thread[] };
    threads = Array.isArray(saved.threads) ? saved.threads : [];
  } catch {
    threads = [];
  }
}

export const newThreadId = (): string => randomUUID();
export const listThreads = (): Thread[] => threads;
export const getThread = (id: string | undefined): Thread | undefined => (id ? threads.find((t) => t.id === id) : undefined);
export const questionRecall = (): string[] => recentQuestions(threads);

export function recordTurn(meta: ThreadMeta, turn: HistoryTurn): void {
  threads = addTurn(threads, meta, turn);
  const body = JSON.stringify({ version: 1, threads }, null, 1);
  writing = writing.then(() => writeFile(file(), body)).catch((err: unknown) => console.warn("Could not save history:", err));
}
