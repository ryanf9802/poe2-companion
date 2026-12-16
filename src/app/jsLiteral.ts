/**
 * A value as JavaScript source for `executeJavaScript`. JSON.stringify alone isn't safe to put into code that may end up in HTML or be cut
 * at U+2028/U+2029 in older engines, so `<`, `>`, `/` and the two line separators are escaped too (as CodeQL's guidance for code sanitization says).
 * The result still parses to the same value.
 */
export function jsLiteral(value: unknown): string {
  const json = JSON.stringify(value) ?? "undefined";
  return json.replace(/[<>/\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
