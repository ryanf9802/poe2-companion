import { clipboard } from "electron";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { looksLikeItem, normalizeItemText } from "../engine/item/parse";
import { reportClipboard } from "./report/realClipboard";
import { pressCtrl } from "./copyKeys";
import { ctrlHeld } from "./hotkey";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Longer than one frame at 30 fps, so the game sees each key go down before the next change. */
const KEY_HOLD_MS = 40;
/** In game, copies arrived within about 100 ms of C going down. After this the cursor is most likely over nothing. */
const ANSWER_MS = 160;
/** Keep watching this long for a slow frame's answer, and only then restore the clipboard. */
const LATE_MS = 500;

/** The previous copy, until it has finished watching for a late answer and restored the clipboard. */
let settling: Promise<void> | undefined;
let giveUpWaiting = false;

/**
 * Copy the item under the cursor with one Ctrl+C (decision 0005) and read it from the clipboard.
 * - No Alt: PoE2 binds "Pin Popups" to Alt by default, so Ctrl+Alt+C left the item's tooltip pinned.
 *   Since 1.0 a plain Ctrl+C includes the mod names, tiers and ranges as well.
 * - Keys are held, not tapped: with an instant Ctrl+C every copy in game came back empty.
 * The previous clipboard text is restored afterwards.
 * Returns undefined when nothing item-like was copied in time (cursor over nothing). If an item still turns up
 * shortly after, `onLate` gets it.
 */
export async function copyHoveredItem(onLate?: (text: string) => void, opts: { ctrlMayBeHeld?: boolean } = {}): Promise<string | undefined> {
  giveUpWaiting = true;
  await settling;
  giveUpWaiting = false;
  const previous = await clipboard.readText();
  // A problem report may be on the clipboard as a file: the text save and restore below would lose it, so it is put back at the end.
  const heldReport = reportClipboard.holds();
  await clipboard.writeText("");

  const read = async (until: number, stop: () => boolean = () => false): Promise<string> => {
    for (;;) {
      const text = await clipboard.readText();
      if (text || Date.now() >= until || stop()) return text;
      await sleep(5);
    }
  };
  const item = (text: string) => (text && looksLikeItem(text) ? normalizeItemText(text) : undefined);

  let text = "";
  let pressed = 0;
  // The price check key is Ctrl plus the hotkey: wait for the player to let go of Ctrl rather than let go of it for them (copyKeys.ts).
  const releaseCtrl = await pressCtrl(
    { ctrlHeld, toggleCtrl: (dir) => uIOhook.keyToggle(UiohookKey.Ctrl, dir), sleep: (ms) => sleep(ms).then(() => undefined), now: Date.now },
    !!opts.ctrlMayBeHeld,
  );
  try {
    await sleep(KEY_HOLD_MS);
    pressed = Date.now();
    uIOhook.keyToggle(UiohookKey.C, "down");
    try {
      text = await read(pressed + KEY_HOLD_MS);
    } finally {
      uIOhook.keyToggle(UiohookKey.C, "up");
    }
    if (!text) text = await read(pressed + ANSWER_MS);
  } finally {
    releaseCtrl();
    if (text) {
      await clipboard.writeText(previous);
      await reportClipboard.restore(heldReport);
    }
    else {
      settling = (async () => {
        const late = item(await read(pressed + LATE_MS, () => giveUpWaiting));
        await clipboard.writeText(previous);
        await reportClipboard.restore(heldReport);
        if (late) onLate?.(late);
      })().finally(() => (settling = undefined));
    }
  }
  return item(text);
}
