import { clipboard } from "electron";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { looksLikeItem } from "../engine/item/parse";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long each key of the copy chord is held: a few frames even at low frame rates. */
const KEY_HOLD_MS = 25;

/**
 * Copy the item under the cursor with one Ctrl+C (decision 0005) and read it from the clipboard.
 * Not Ctrl+Alt+C: pressing Alt over an item makes PoE2 pin its tooltip. The engine works out tiers
 * from roll ranges, so the plain copy is enough. The previous clipboard text is restored afterwards.
 * Returns undefined when nothing item-like was copied (cursor over nothing).
 */
export async function copyHoveredItem(timeoutMs = 400): Promise<string | undefined> {
  const previous = await clipboard.readText();
  await clipboard.writeText("");
  // Let the hotkey's own keys settle before sending ours.
  await sleep(30);
  // The game samples input per frame: a Ctrl+C sent in under a millisecond is missed, so hold each key briefly.
  uIOhook.keyToggle(UiohookKey.Ctrl, "down");
  await sleep(KEY_HOLD_MS);
  uIOhook.keyToggle(UiohookKey.C, "down");
  await sleep(KEY_HOLD_MS);
  uIOhook.keyToggle(UiohookKey.C, "up");
  await sleep(KEY_HOLD_MS);
  uIOhook.keyToggle(UiohookKey.Ctrl, "up");

  let text = "";
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await sleep(20);
    text = await clipboard.readText();
    if (text) break;
  }
  await clipboard.writeText(previous);
  return text && looksLikeItem(text) ? text : undefined;
}
