// The price check key: the player's hotkey with one more modifier held. Kept in one place, so changing the combination is a one-line change here.

/** The modifier added to the hotkey (an Electron accelerator name): the price key is "Control+" plus the hotkey, Ctrl+` by default. */
export const PRICE_MODIFIER = "Control";

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase() || (a.toLowerCase() === "ctrl" && b.toLowerCase() === "control") || (a.toLowerCase() === "control" && b.toLowerCase() === "ctrl");

/** The accelerator of the price key for a hotkey, or undefined when the hotkey already uses the modifier (then there is no separate price key). */
export function priceAccelerator(hotkey: string): string | undefined {
  const parts = hotkey.split("+").map((p) => p.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key || parts.some((p) => same(p, PRICE_MODIFIER))) return undefined;
  return [PRICE_MODIFIER, ...parts, key].join("+");
}

/** How the price key reads to the player: "Ctrl+`". */
export function priceKeyLabel(hotkey: string): string | undefined {
  return priceAccelerator(hotkey)?.replace(/^Control\b/, "Ctrl").replace(/\+Control\b/, "+Ctrl");
}
