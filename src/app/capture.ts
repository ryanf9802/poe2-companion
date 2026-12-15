import { clipboard } from "electron";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { looksLikeItem } from "../engine/item/parse";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than one frame at 30 fps, so the game sees each key go down before the next change. */
const KEY_HOLD_MS = 40;
/** Let go of Ctrl after this long even if nothing was copied, so it can't combine with the player's own keys. */
const MAX_CTRL_MS = 200;

/**
 * Copy the item under the cursor with one Ctrl+C (decision 0005) and read it from the clipboard.
 * - No Alt: PoE2 binds "Pin Popups" to Alt by default, so Ctrl+Alt+C left the item's tooltip pinned.
 *   Since 1.0 a plain Ctrl+C includes the mod names, tiers and ranges as well.
 * - Keys are held, not tapped: with an instant Ctrl+C every copy in game came back empty.
 * The previous clipboard text is restored afterwards.
 * Returns undefined when nothing item-like was copied (cursor over nothing).
 */
export async function copyHoveredItem(timeoutMs = 450): Promise<string | undefined> {
  const previous = await clipboard.readText();
  await clipboard.writeText("");
  // Let the hotkey's own keys settle before sending ours.
  await sleep(30);

  let text = "";
  let ctrlDown = true;
  const started = Date.now();
  uIOhook.keyToggle(UiohookKey.Ctrl, "down");
  try {
    await sleep(KEY_HOLD_MS);
    uIOhook.keyToggle(UiohookKey.C, "down");
    try {
      await sleep(KEY_HOLD_MS);
    } finally {
      uIOhook.keyToggle(UiohookKey.C, "up");
    }
    while (!text && Date.now() - started < timeoutMs) {
      await sleep(20);
      text = await clipboard.readText();
      if (ctrlDown && (text || Date.now() - started > MAX_CTRL_MS)) {
        uIOhook.keyToggle(UiohookKey.Ctrl, "up");
        ctrlDown = false;
      }
    }
  } finally {
    if (ctrlDown) uIOhook.keyToggle(UiohookKey.Ctrl, "up");
    await clipboard.writeText(previous);
  }
  return text && looksLikeItem(text) ? text : undefined;
}
