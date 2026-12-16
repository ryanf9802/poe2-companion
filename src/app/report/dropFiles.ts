// The bytes of a "file copy" on the clipboard, as Explorer puts them there (CF_HDROP plus the "copy" drop effect).
// Pure, so it is tested byte by byte. The Win32 calls that hand it to the clipboard are in fileClipboard.ts.

export const CF_HDROP = 15;
export const DROPEFFECT_COPY = 1;

/** A DROPFILES structure followed by the file names: wide characters, each ended by a NUL, the list ended by one more. */
export function dropFilesBuffer(paths: readonly string[]): Buffer {
  if (!paths.length) throw new Error("No file to copy.");
  for (const p of paths) if (!p || p.includes("\0")) throw new Error("Not a usable file path.");
  const header = Buffer.alloc(20);
  header.writeUInt32LE(20, 0); // pFiles: where the names start
  // pt.x, pt.y (4..11) and fNC (12..15) stay 0
  header.writeUInt32LE(1, 16); // fWide: the names are UTF-16
  return Buffer.concat([header, Buffer.from(`${paths.join("\0")}\0\0`, "utf16le")]);
}

/** The "Preferred DropEffect" value: a copy, not a move, so pasting never removes the report. */
export function dropEffectBuffer(effect = DROPEFFECT_COPY): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(effect, 0);
  return b;
}
