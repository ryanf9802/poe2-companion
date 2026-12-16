// A strict reader for Lua files that are only data (`return { key=value, [1]="text", ... }`), such as Path of Building's passive
// tree. It never runs anything: it reads tables, strings, numbers, true, false and nil, and refuses everything else (calls,
// operators, comments inside values, variables). Size and nesting are capped, and any problem throws, so a caller can fall back.

export type LuaValue = string | number | boolean | null | LuaTable;
export interface LuaTable {
  [key: string]: LuaValue;
}

export const LUA_MAX_CHARS = 12_000_000;
const MAX_DEPTH = 40;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'", "\n": "\n" };

export function parseLuaData(src: string): LuaValue {
  if (src.length > LUA_MAX_CHARS) throw new Error(`Lua data too large (${src.length} characters)`);
  let i = 0;

  const fail = (what: string): never => {
    throw new Error(`Lua data: ${what} at ${i}`);
  };

  const skip = (): void => {
    for (;;) {
      const c = src[i];
      if (c === " " || c === "\t" || c === "\r" || c === "\n") i++;
      else if (c === "-" && src[i + 1] === "-" && src[i + 2] !== "[") {
        while (i < src.length && src[i] !== "\n") i++;
      } else return;
    }
  };

  const readString = (): string => {
    const quote = src[i++]!;
    let out = "";
    for (;;) {
      if (i >= src.length) return fail("unterminated string");
      const c = src[i++]!;
      if (c === quote) return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = src[i++];
      if (e === undefined) return fail("unterminated string");
      if (e in ESCAPES) out += ESCAPES[e];
      else if (e === "x") {
        const hex = src.slice(i, i + 2);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) return fail("bad escape");
        out += String.fromCharCode(parseInt(hex, 16));
        i += 2;
      } else if (/[0-9]/.test(e)) {
        let digits = e;
        while (digits.length < 3 && /[0-9]/.test(src[i] ?? "")) digits += src[i++];
        out += String.fromCharCode(parseInt(digits, 10));
      } else return fail("bad escape");
    }
  };

  const readValue = (depth: number): LuaValue => {
    skip();
    const c = src[i];
    if (c === "{") return readTable(depth + 1);
    if (c === '"' || c === "'") return readString();
    const m = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i, i + 40));
    if (m) {
      i += m[0].length;
      return Number(m[0]);
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 10));
    if (word && /^(true|false|nil)$/.test(word[0])) {
      i += word[0].length;
      return word[0] === "true" ? true : word[0] === "false" ? false : null;
    }
    return fail("unexpected value");
  };

  const readTable = (depth: number): LuaTable => {
    if (depth > MAX_DEPTH) fail("nested too deeply");
    i++; // {
    const out: LuaTable = {};
    let next = 1;
    for (;;) {
      skip();
      const c = src[i];
      if (c === undefined) return fail("unterminated table");
      if (c === "}") {
        i++;
        return out;
      }
      let key: string;
      if (c === "[") {
        i++;
        const k = readValue(depth);
        if (typeof k !== "string" && typeof k !== "number") return fail("bad key");
        skip();
        if (src[i++] !== "]") return fail("expected ]");
        key = String(k);
        skip();
        if (src[i++] !== "=") return fail("expected =");
        out[key] = readValue(depth);
      } else {
        const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i, i + 80));
        let after = id ? i + id[0].length : -1;
        while (after >= 0 && /\s/.test(src[after] ?? "")) after++;
        if (id && src[after] === "=" && src[after + 1] !== "=") {
          key = id[0];
          i = after + 1;
          out[key] = readValue(depth);
        } else {
          out[String(next++)] = readValue(depth);
        }
      }
      skip();
      if (src[i] === "," || src[i] === ";") i++;
      else if (src[i] !== "}") return fail("expected , or }");
    }
  };

  skip();
  if (!src.startsWith("return", i)) fail('expected "return"');
  i += 6;
  const value = readValue(0);
  skip();
  if (i < src.length) fail("trailing text");
  return value;
}
