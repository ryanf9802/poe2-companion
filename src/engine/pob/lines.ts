import type { PobItem } from "./build";
import { num } from "./describe";

// An item's lines as we show them: PoB's tags read, its bookkeeping and the server's ids left out.

const TAGS: Record<string, string> = { rune: "rune", enchant: "enchant", crafted: "crafted", desecrated: "desecrated", fractured: "fractured", custom: "added by hand", mutated: "mutated" };
/** PoB's bookkeeping, and the item's id on GGG's servers. */
const HIDDEN_LINE = /^(Rarity|Unique ID|Crafted|Prefix|Suffix|Variant|Selected [\w ]*Variant[\w ]*|Has Alt Variant[\w ]*|Allow Duplicate Variants|Implicits|Base Type Id|Version|Selected Version|League):/;

export function itemLines(item: PobItem): string[] {
  const selected = item.lines.map((l) => /^Selected (?:Alt )?Variant[\w ]*: (\d+)/.exec(l)?.[1]).filter(Boolean);
  const start = item.lines.findIndex((l) => /^Implicits: \d+$/.test(l));
  const implicits = start < 0 ? 0 : Number(/\d+$/.exec(item.lines[start]!)![0]);
  const skip = item.title ? 3 : 2;
  let mod = 0;
  return item.lines.slice(skip).flatMap((raw, i) => {
    if (HIDDEN_LINE.test(raw)) return [];
    const isMod = start >= 0 && i + skip > start && !/^(Corrupted|Twice Corrupted|Mirrored|Sanctified)$/.test(raw);
    if (!isMod) return [raw];
    mod++;
    const tags = [...raw.matchAll(/\{(\w+)(?::([^}]*))?\}/g)].map((m) => ({ name: m[1]!, value: m[2] }));
    const variant = tags.find((t) => t.name === "variant")?.value?.split(",");
    if (variant && selected.length && !variant.some((v) => selected.includes(v))) return [];
    const text = raw.replace(/\{[^}]*\}/g, "").trim();
    const range = tags.find((t) => t.name === "range")?.value ?? (/\(-?[\d.]+--?[\d.]+\)/.test(text) ? item.modRanges[String(mod)] : undefined);
    const notes = [mod <= implicits ? "implicit" : "", ...tags.map((t) => TAGS[t.name] ?? ""), range !== undefined && range !== "" ? `rolled ${num(Number(range) * 100, 0)}% up its range` : "", tags.some((t) => t.name === "disabled") ? "switched off" : ""].filter(Boolean);
    return [`${text}${notes.length ? ` (${notes.join(", ")})` : ""}`];
  });
}
