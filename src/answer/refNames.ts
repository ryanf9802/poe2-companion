// The player never sees item refs (item1, item2...): they are for components and tools. When an answer is finished, and while it streams,
// every ref of an item in the thread that stands in the text is replaced by the item's name (decision 0016, amended by #86).

export interface NamedRef {
  ref: string;
  name: string;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MARKER_LINE = /^\s*\[\[.*\]\]\s*$/;

/** What each ref is called in words: its name, or "the first Doom Saw" / "the second Doom Saw" (by order in the thread) when names are shared. */
function labels(items: readonly NamedRef[]): Map<string, string> {
  const out = new Map<string, string>();
  const ordinals = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
  for (const item of items) {
    const same = items.filter((i) => i.name.toLowerCase() === item.name.toLowerCase());
    const at = same.indexOf(item);
    out.set(item.ref.toLowerCase(), same.length > 1 ? `the ${ordinals[at] ?? `#${at + 1}`} ${item.name}` : item.name);
  }
  return out;
}

/** Is the position the start of a sentence, a line or a list item (so "the first X" needs a capital)? */
const startsSentence = (before: string): boolean => /(^|[.!?]\s+|\n)[\s*_>#\-\d.]*$/.test(before);

export function nameRefs(text: string, items: readonly NamedRef[]): string {
  if (!items.length) return text;
  const label = labels(items);
  const lines = text.split("\n").map((line, n, all) => {
    if (MARKER_LINE.test(line)) return line;
    const before = all.slice(0, n).join("\n");
    let out = line.replace(/\[(item\d+):\s*[^\]]*\]/gi, (m, ref: string) => label.get(ref.toLowerCase()) ?? m);
    out = out.replace(/\bitem(\d+)\b/gi, (m, _n: string, offset: number) => {
      const l = label.get(m.toLowerCase());
      if (!l) return m;
      return l.startsWith("the ") && startsSentence(`${before}${n ? "\n" : ""}${out.slice(0, offset)}`) ? `T${l.slice(1)}` : l;
    });
    // A remembered item's ref (memory:helmet) is named as it is labelled: "your helmet, shown 2 hours ago".
    for (const item of items) if (item.ref.startsWith("memory:")) out = out.replace(new RegExp(`\\b${escapeRe(item.ref)}\\b`, "gi"), item.name);
    // "Doom Saw (the second Doom Saw)", "item2 (Doom Saw)" and "Doom Saw (item2)" all end up as one name.
    for (const item of items) {
      const l = label.get(item.ref.toLowerCase())!;
      const name = escapeRe(item.name);
      const same = (m: string): string => (/^[A-Z]/.test(m) && l.startsWith("the ") ? `T${l.slice(1)}` : l);
      out = out.replace(new RegExp(`${escapeRe(l)} \\(${escapeRe(l)}\\)`, "gi"), same).replace(new RegExp(`${escapeRe(l)} \\(${name}\\)`, "gi"), same).replace(new RegExp(`${name} \\(${escapeRe(l)}\\)`, "gi"), same);
    }
    return out;
  });
  return lines.join("\n");
}

/** The tail of a text that may still turn into (or be part of) a ref, or the parenthesis after one: not shown until the next chunk settles it. */
const HELD_TAIL = /(\(\s*[^()\n]{0,80}|\[(?:i(?:t(?:e(?:m\d*:?[^\]\n]{0,80})?)?)?)?|\bi(?:t(?:e(?:m\d*)?)?)?|\bitem\d+\s*|\bmem(?:o(?:r(?:y(?::\w*)?)?)?)?)$/i;

/** Streamed text with the same replacement: a ref split across chunks is held back until it is whole. */
export function refStreamer(items: readonly NamedRef[]): { push(delta: string): string; flush(): string; reset(): void } {
  let raw = "";
  let shown = "";
  const emit = (text: string): string => {
    const named = nameRefs(text, items);
    if (!named.startsWith(shown)) return "";
    const delta = named.slice(shown.length);
    shown = named;
    return delta;
  };
  return {
    push(delta) {
      raw += delta;
      if (!items.length) return delta;
      // Only the end can hold a half-written ref: looking at the last 200 characters keeps a long answer from being scanned again at every chunk.
      const from = Math.max(0, raw.length - 200);
      const tail = HELD_TAIL.exec(raw.slice(from));
      return emit(tail ? raw.slice(0, from + tail.index) : raw);
    },
    flush() {
      return items.length ? emit(raw) : "";
    },
    reset() {
      raw = "";
      shown = "";
    },
  };
}
