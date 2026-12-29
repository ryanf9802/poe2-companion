// How well a transcript matches what was said: for the voice bench. Pure.

export const heardWords = (text: string): string[] =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Word error rate: the edits between the two word lists over the length of the expected one. */
export function wordErrors(expected: string, heard: string): { errors: number; words: number } {
  const a = heardWords(expected);
  const b = heardWords(heard);
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return { errors: row[b.length]!, words: a.length };
}

/** Is the name in the text, word for word (case and apostrophes aside)? */
export function hasName(text: string, name: string): boolean {
  return ` ${heardWords(text).join(" ")} `.includes(` ${heardWords(name).join(" ")} `);
}
