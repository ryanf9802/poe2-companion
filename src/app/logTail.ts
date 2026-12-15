import { open, stat } from "node:fs/promises";

// Reads a growing log file in pieces: the last few MB the first time, then only what was appended. Client.txt can be
// gigabytes, and this runs on hotkey presses, so it never reads the whole file and never runs on a timer.
// No Electron imports, so tests run it on temporary files.

export interface TailRead {
  /** Complete lines only (up to and including the last newline). A half-written last line waits for the next read. */
  text: string;
  /** The log isn't the one we were reading (first read, truncated, replaced, or we fell too far behind): everything built from the old text is out of date. */
  reset: boolean;
}

/** Bytes before our position that are compared on the next read, to notice a file that was replaced by one that grew past our offset. */
const ANCHOR_BYTES = 64;

async function readRange(file: string, start: number, end: number): Promise<Buffer> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(Math.max(0, end - start));
    const { bytesRead } = await fh.read(buf, 0, buf.length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export class LogTail {
  private offset = -1; // -1: not read yet
  private anchor: Buffer = Buffer.alloc(0);
  /** Where the window of the latest reset began (0 when the whole file was read). */
  windowStart = 0;

  constructor(private readonly maxBytes = 4 * 1024 * 1024) {}

  /** Read the whole tail again on the next call. */
  forget(): void {
    this.offset = -1;
  }

  /** New complete lines since the last call, or undefined when the file can't be read. */
  async read(file: string): Promise<TailRead | undefined> {
    const size = (await stat(file)).size;
    let reset = this.offset < 0 || size < this.offset;
    if (!reset && this.anchor.length) {
      // Same size or bigger isn't proof it is the same file: a rotated log can have grown past our offset already.
      const there = await readRange(file, this.offset - this.anchor.length, this.offset);
      reset = !there.equals(this.anchor);
    }
    if (!reset && size - this.offset > this.maxBytes) reset = true; // fell behind: lines were skipped
    const start = reset ? Math.max(0, size - this.maxBytes) : this.offset;
    if (reset) this.windowStart = start;
    if (size === start) {
      this.offset = size;
      if (reset) this.anchor = Buffer.alloc(0);
      return { text: "", reset };
    }
    let buf = await readRange(file, start, size);
    let from = start;
    if (reset && start > 0) {
      // The window starts in the middle of a line.
      const nl = buf.indexOf(0x0a);
      if (nl >= 0) {
        buf = buf.subarray(nl + 1);
        from += nl + 1;
        this.windowStart = from;
      }
    }
    const end = buf.lastIndexOf(0x0a);
    if (end < 0) {
      this.offset = from;
      this.anchor = Buffer.alloc(0);
      return { text: "", reset };
    }
    const complete = buf.subarray(0, end + 1);
    this.offset = from + complete.length;
    this.anchor = Buffer.from(complete.subarray(Math.max(0, complete.length - ANCHOR_BYTES)));
    return { text: complete.toString("utf8"), reset };
  }

  /** Up to `bytes` of whole lines that end where `end` is, for reading further back than the window. */
  async readBefore(file: string, end: number, bytes: number): Promise<{ text: string; start: number }> {
    const start = Math.max(0, end - bytes);
    let buf = await readRange(file, start, end);
    let from = start;
    if (start > 0) {
      const nl = buf.indexOf(0x0a);
      if (nl >= 0) {
        buf = buf.subarray(nl + 1);
        from += nl + 1;
      }
    }
    return { text: buf.toString("utf8"), start: from };
  }
}
