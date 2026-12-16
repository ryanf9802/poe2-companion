import type { IconApi } from "../iconPreload";

declare global {
  interface Window {
    iconApi: IconApi;
  }
}

const icon = document.getElementById("icon")!;
let pressed = false;

// Pointer capture keeps the moves coming while the cursor leaves this small window. The main process reads the real cursor
// position and moves the window, so this page only says "pressed", "moved" and "released".
icon.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  pressed = true;
  try {
    icon.setPointerCapture(e.pointerId);
  } catch {
    /* no capture for a synthetic pointer */
  }
  window.iconApi.down();
});
icon.addEventListener("pointermove", () => {
  if (pressed) window.iconApi.move();
});
icon.addEventListener("pointerup", (e) => {
  if (e.button !== 0 || !pressed) return;
  pressed = false;
  window.iconApi.up();
});
icon.addEventListener("pointercancel", () => {
  if (!pressed) return;
  pressed = false;
  window.iconApi.cancel();
});
icon.addEventListener("contextmenu", (e) => e.preventDefault());

window.iconApi.onState(({ state, open, label }) => {
  document.body.dataset.state = state;
  document.body.dataset.open = String(open);
  // Screen readers only. No <title> or title attribute: its native tooltip can stay up over the game after the cursor has left.
  icon.setAttribute("aria-label", label);
  document.title = label;
});
window.iconApi.ready();
