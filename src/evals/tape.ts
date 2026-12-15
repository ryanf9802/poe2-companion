import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolRunner } from "../answer/tools";
import type { ToolCall } from "../answer/types";

/**
 * Recording and replaying tool results, so models can be compared on identical facts.
 *  live:   every lookup goes out as usual.
 *  record: a lookup that was recorded before is answered from the file; a new one goes out and is added to it.
 *  replay: only the file answers. A lookup that isn't in it fails, and the model sees "not recorded".
 */
export type TapeMode = "live" | "record" | "replay";

interface Entry {
  output: string;
  at: string;
}

interface TapeFile {
  version: 1;
  entries: Record<string, Entry>;
}

const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
};

export const tapeKey = (call: Pick<ToolCall, "name" | "input">): string => `${call.name} ${stable(call.input)}`;

export class Tape {
  private entries: Record<string, Entry> = {};
  private dirty = false;
  hits = 0;
  fresh = 0;
  misses = 0;

  constructor(
    readonly mode: TapeMode,
    readonly file: string,
  ) {}

  async load(): Promise<void> {
    if (this.mode === "live") return;
    try {
      const data = JSON.parse(await readFile(this.file, "utf8")) as TapeFile;
      if (data.version === 1) this.entries = data.entries;
    } catch {
      if (this.mode === "replay") throw new Error(`No recording at ${this.file}. Record one first with --tools record.`);
    }
  }

  async save(): Promise<void> {
    if (this.mode !== "record" || !this.dirty) return;
    await mkdir(path.dirname(this.file), { recursive: true });
    const sorted = Object.fromEntries(Object.entries(this.entries).sort(([a], [b]) => a.localeCompare(b)));
    await writeFile(this.file, JSON.stringify({ version: 1, entries: sorted } satisfies TapeFile, null, 1));
  }

  get size(): number {
    return Object.keys(this.entries).length;
  }

  /** Wrap the real tools. */
  wrap(run: ToolRunner): ToolRunner {
    if (this.mode === "live") return run;
    return async (call) => {
      // The patch notes are a local file, the same for every model: nothing to record.
      if (call.name === "search_patch_notes") return run(call);
      const key = tapeKey(call);
      const known = this.entries[key];
      if (known) {
        this.hits++;
        return known.output;
      }
      if (this.mode === "replay") {
        this.misses++;
        throw new Error("This lookup isn't available right now.");
      }
      this.fresh++;
      // A failed lookup is not recorded: it was probably the network, and it shouldn't stick.
      const output = await run(call);
      this.entries[key] = { output, at: new Date().toISOString() };
      this.dirty = true;
      return output;
    };
  }
}
