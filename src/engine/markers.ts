// Component markers in model text: a line holding only `[[item:REF]]` or `[[compare:REF_A,REF_B]]`.
// Pure, so main (resolving), the renderer (drawing) and tests all share one parser.

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "component"; name: string; args: string[]; key: string }
  /** A marker still being streamed: nothing to draw yet. */
  | { kind: "pending" };

const MARKER = /^\s*\[\[\s*([a-z]+)\s*:\s*([^\]\n]*?)\s*\]\]\s*$/;

/** The key a marker's data is stored under, e.g. "compare:hovered,ring1". */
export const markerKey = (name: string, args: string[]): string => `${name}:${args.join(",")}`;

/** A last line that is the beginning of a marker: "[", "[[", "[[item:hov". */
const PARTIAL = /^\s*\[(\[[^\]\n]*\]?)?\s*$/;

/** Split text into prose and component markers. With `streaming`, an unfinished marker on the last line becomes "pending". */
export function splitSegments(text: string, streaming = false): Segment[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: Segment[] = [];
  let buffer: string[] = [];
  const flush = (): void => {
    const joined = buffer.join("\n");
    if (joined.trim()) out.push({ kind: "text", text: joined });
    buffer = [];
  };
  lines.forEach((line, i) => {
    const m = MARKER.exec(line);
    if (m) {
      const args = m[2]!.split(",").map((a) => a.trim()).filter(Boolean);
      flush();
      out.push({ kind: "component", name: m[1]!, args, key: markerKey(m[1]!, args) });
    } else if (streaming && i === lines.length - 1 && PARTIAL.test(line)) {
      flush();
      out.push({ kind: "pending" });
    } else buffer.push(line);
  });
  flush();
  return out;
}

/** Every distinct marker in a finished answer, in order. */
export function findMarkers(text: string): Array<{ name: string; args: string[]; key: string }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; args: string[]; key: string }> = [];
  for (const s of splitSegments(text)) {
    if (s.kind !== "component" || seen.has(s.key)) continue;
    seen.add(s.key);
    out.push({ name: s.name, args: s.args, key: s.key });
  }
  return out;
}
