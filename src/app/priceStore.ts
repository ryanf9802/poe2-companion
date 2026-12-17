import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { log } from "./log";
import { addPriceCheck, normalizePriceChecks, type PriceCheckRecord } from "./priceChecks";

// Main owns pricechecks.json in userData: { version: 1, checks: PriceCheckRecord[] }, the last few price checks, newest first. Not history.

const file = (): string => path.join(app.getPath("userData"), "pricechecks.json");

let checks: PriceCheckRecord[] = [];
let writing: Promise<void> = Promise.resolve();

export async function loadPriceChecks(): Promise<void> {
  try {
    checks = normalizePriceChecks(JSON.parse(await readFile(file(), "utf8")));
  } catch {
    checks = [];
  }
}

export const listPriceChecks = (): PriceCheckRecord[] => checks;
export const getPriceCheck = (id: string | undefined): PriceCheckRecord | undefined => (id ? checks.find((c) => c.id === id) : undefined);

export function recordPriceCheck(rec: PriceCheckRecord): void {
  checks = addPriceCheck(checks, rec);
  const body = JSON.stringify({ version: 1, checks }, null, 1);
  writing = writing.then(() => writeFile(file(), body)).catch((err: unknown) => log("priceCheckSaveFailed", err instanceof Error ? err : { error: String(err) }));
}
