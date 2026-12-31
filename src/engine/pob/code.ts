import { inflateSync } from "node:zlib";

// A Path of Building code is the build's XML, zlib compressed, in URL-safe base64 (its src/Classes/ImportTab.lua). Decoded on
// this PC: nothing is fetched.

/** No real build comes near this; it stops a crafted code from filling memory. */
const MAX_XML = 16 * 1024 * 1024;

export function decodeCode(code: string): string | undefined {
  const text = code.replace(/\s+/g, "");
  if (!text || !/^[\w+/-]+=*$/.test(text)) return undefined;
  try {
    return inflateSync(Buffer.from(text, "base64url"), { maxOutputLength: MAX_XML }).toString("utf8");
  } catch {
    return undefined;
  }
}

export const looksLikeLink = (text: string): boolean => /^\s*(https?:\/\/|pobb\.in\/|www\.)/i.test(text);
