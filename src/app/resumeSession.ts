import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * What survives the restart an update causes (#94): the open conversation and the text the player had typed but not sent.
 * Items in the box are not kept (they would need their full text saved too); the conversation's own items are, with the thread in history.json.
 * Written right before the installer runs, read and deleted once at the next start.
 */
export interface SavedSession {
  threadId?: string;
  text: string;
}

const FILE = "resume.json";

export async function saveSession(dir: string, session: SavedSession): Promise<void> {
  if (!session.threadId && !session.text) return;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, FILE), JSON.stringify({ version: 1, ...session }));
}

/** The saved session, once: the file is deleted as it is read. A missing or damaged file gives nothing. */
export async function takeSession(dir: string, threadExists: (id: string) => boolean): Promise<SavedSession | undefined> {
  const file = path.join(dir, FILE);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return undefined;
  } finally {
    await rm(file, { force: true });
  }
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { threadId?: unknown; text?: unknown };
  const threadId = typeof r.threadId === "string" && threadExists(r.threadId) ? r.threadId : undefined;
  const text = typeof r.text === "string" ? r.text.slice(0, 4000) : "";
  if (!threadId && !text) return undefined;
  return { ...(threadId ? { threadId } : {}), text };
}
