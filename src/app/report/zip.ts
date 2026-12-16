// A small zip writer and a careful reader, on node:zlib only (no dependency). Pure: no Electron.
// The writer makes plain zips (deflate, no zip64, no encryption) that any unzip tool opens.
// The reader is for the `npm run report` tool and treats the file as untrusted input: it never writes anything to disk,
// caps sizes and counts, ignores names that try to leave a folder, and copes with damaged files.

import { deflateRawSync, inflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  data: Buffer;
  /** Defaults to now. */
  date?: Date;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Build a zip file. Names use forward slashes and are UTF-8. */
export function createZip(entries: readonly ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, "/"), "utf8");
    const raw = e.data;
    const packed = deflateRawSync(raw, { level: 9 });
    // Store a file that doesn't shrink as it is.
    const deflated = packed.length < raw.length;
    const body = deflated ? packed : raw;
    const method = deflated ? 8 : 0;
    const { time, date } = dosTime(e.date ?? new Date());
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flags: UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4); // version made by
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt16LE(time, 12);
    head.writeUInt16LE(date, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    offset += local.length + name.length + body.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// ---------- reading ----------

export interface ReadLimits {
  maxEntries: number;
  /** Uncompressed size of one entry. */
  maxEntryBytes: number;
  /** Uncompressed size of all entries together. */
  maxTotalBytes: number;
}
export const DEFAULT_READ_LIMITS: ReadLimits = { maxEntries: 500, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024 };

export interface ReadEntry {
  /** Cleaned: forward slashes, no drive, no leading slash, no "..". */
  name: string;
  data: Buffer;
}
export interface ZipRead {
  entries: ReadEntry[];
  /** What was skipped or damaged, in plain words. */
  problems: string[];
}

/** A name that can't climb out of a folder. Undefined for a name that is empty or only dots. */
export function safeName(raw: string): string | undefined {
  const parts = raw
    .replace(/\\/g, "/")
    .replace(/^[A-Za-z]:/, "")
    .split("/")
    // eslint-disable-next-line no-control-regex
    .map((p) => p.replace(/[\u0000-\u001f]/g, "").trim())
    .filter((p) => p && p !== "." && p !== "..");
  return parts.length ? parts.join("/") : undefined;
}

interface Raw {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressed: number;
  size: number;
  /** Offset of the local header. */
  local: number;
}

function centralDirectory(buf: Buffer, limits: ReadLimits, problems: string[]): Raw[] | undefined {
  const from = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return undefined;
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || at === 0xffffffff) {
    problems.push("The file uses zip64, which this tool doesn't read.");
    return undefined;
  }
  const out: Raw[] = [];
  for (let i = 0; i < Math.min(count, limits.maxEntries); i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) {
      problems.push("The list of files in the zip is damaged.");
      return out.length ? out : undefined;
    }
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    out.push({
      flags: buf.readUInt16LE(at + 8),
      method: buf.readUInt16LE(at + 10),
      crc: buf.readUInt32LE(at + 16),
      compressed: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      local: buf.readUInt32LE(at + 42),
      name: buf.toString("utf8", at + 46, at + 46 + nameLen),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  if (count > limits.maxEntries) problems.push(`The zip lists ${count} files; only the first ${limits.maxEntries} were read.`);
  return out;
}

/** A damaged zip with no usable list at the end: walk the local headers from the start. Files stored with a trailing data descriptor can't be sized this way and are skipped. */
function scanLocalHeaders(buf: Buffer, limits: ReadLimits): Raw[] {
  const out: Raw[] = [];
  let at = 0;
  while (at + 30 <= buf.length && out.length < limits.maxEntries) {
    if (buf.readUInt32LE(at) !== 0x04034b50) {
      const next = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), at + 1);
      if (next < 0) break;
      at = next;
      continue;
    }
    const flags = buf.readUInt16LE(at + 6);
    const nameLen = buf.readUInt16LE(at + 26);
    const extraLen = buf.readUInt16LE(at + 28);
    const compressed = buf.readUInt32LE(at + 18);
    out.push({
      flags,
      method: buf.readUInt16LE(at + 8),
      crc: buf.readUInt32LE(at + 14),
      compressed,
      size: buf.readUInt32LE(at + 22),
      local: at,
      name: buf.toString("utf8", at + 30, at + 30 + nameLen),
    });
    at += 30 + nameLen + extraLen + compressed;
  }
  return out;
}

/** Read what can be read from a zip. Never throws on bad input; `problems` says what was left out. */
export function readZip(buf: Buffer, limits: ReadLimits = DEFAULT_READ_LIMITS): ZipRead {
  const problems: string[] = [];
  let raws: Raw[] | undefined;
  try {
    raws = centralDirectory(buf, limits, problems);
  } catch {
    raws = undefined;
  }
  if (!raws) {
    raws = scanLocalHeaders(buf, limits);
    problems.push(raws.length ? "The end of the zip is missing or damaged; read the files that could be found." : "This doesn't look like a zip file.");
  }
  const entries: ReadEntry[] = [];
  let total = 0;
  const seen = new Set<string>();
  for (const r of raws) {
    const name = safeName(r.name);
    if (!name) {
      problems.push("A file with an unusable name was skipped.");
      continue;
    }
    try {
      if (r.flags & 1) throw new Error("it is encrypted");
      if (r.local + 30 > buf.length || buf.readUInt32LE(r.local) !== 0x04034b50) throw new Error("its header is damaged");
      const start = r.local + 30 + buf.readUInt16LE(r.local + 26) + buf.readUInt16LE(r.local + 28);
      const end = start + r.compressed;
      if (end > buf.length) throw new Error("it is cut short");
      if (r.size > limits.maxEntryBytes) throw new Error("it is too large");
      if (total + r.size > limits.maxTotalBytes) throw new Error("the zip holds too much");
      const body = buf.subarray(start, end);
      let data: Buffer;
      if (r.method === 0) data = Buffer.from(body);
      else if (r.method === 8) data = inflateRawSync(body, { maxOutputLength: Math.min(limits.maxEntryBytes, Math.max(1, limits.maxTotalBytes - total)) });
      else throw new Error(`it uses an unsupported method (${r.method})`);
      if (data.length > limits.maxEntryBytes) throw new Error("it is too large");
      if (r.crc && crc32(data) !== r.crc) problems.push(`${name}: the contents don't match their checksum, so they may be damaged.`);
      total += data.length;
      let unique = name;
      for (let n = 2; seen.has(unique); n++) unique = `${name} (${n})`;
      seen.add(unique);
      entries.push({ name: unique, data });
    } catch (err) {
      problems.push(`${name}: skipped, ${err instanceof Error ? err.message : "unreadable"}.`);
    }
  }
  return { entries, problems };
}
