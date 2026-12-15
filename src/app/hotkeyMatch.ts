/**
 * Does a key combination (as the page's `toAccelerator` writes it) name the same keys as the hotkey setting?
 * "Alt+`", "alt+`" and "Control+Alt+X" / "Alt+Control+X" compare equal. Pure, so the page can use it.
 */
export function sameHotkey(a: string, b: string): boolean {
  const norm = (text: string): string => {
    const parts = text
      .split("+")
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean)
      .map((p) => (p === "ctrl" ? "control" : p));
    const key = parts.pop() ?? "";
    return [...new Set(parts)].sort().concat(key).join("+");
  };
  return norm(a) !== "" && norm(a) === norm(b);
}
