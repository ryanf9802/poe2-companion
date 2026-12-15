import { clipboard } from "electron";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { looksLikeItem } from "../engine/item/parse";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Copy the item under the cursor with one Ctrl+Alt+C (decision 0005) and read it from the clipboard.
 * Ctrl+Alt+C, not Ctrl+C: it names each mod, so hybrid mods can be told apart, and when we tried plain
 * Ctrl+C in game every copy came back empty. The previous clipboard text is restored afterwards.
 * Returns undefined when nothing item-like was copied (cursor over nothing).
 */
export async function copyHoveredItem(timeoutMs = 400): Promise<string | undefined> {
  const previous = await clipboard.readText();
  await clipboard.writeText("");
  // Let the hotkey's own keys settle before sending ours.
  await sleep(30);
  uIOhook.keyTap(UiohookKey.C, [UiohookKey.Ctrl, UiohookKey.Alt]);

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
