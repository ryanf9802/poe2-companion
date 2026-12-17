import type { ComponentData } from "../../engine/components";
import { formatAnswer, wireCards } from "./cards";
import type { PriceEvent, PriceShow, PriceWindowApi } from "../pricePreload";

// The price check window: one item's price check, beside the cursor, apart from the companion panel. It never has focus, so it has no text field.

declare global {
  interface Window {
    pw: PriceWindowApi;
  }
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const header = document.getElementById("header")!;
const content = document.getElementById("content")!;

wireCards({ showDetails: () => false, copy: (text) => window.pw.copy(text) });
document.getElementById("close")!.onclick = () => window.pw.close();

interface Check {
  pid: string;
  name: string;
  rarity: string;
  status: "running" | "done" | "error";
  note: string;
  text: string;
  components?: Record<string, ComponentData>;
  error: string;
  /** What saving a report said, once it has. */
  report: string;
}
let check: Check | undefined;

function paint(): void {
  const c = check;
  if (!c) {
    content.innerHTML = "";
    header.className = "";
    return;
  }
  header.className = c.rarity ? `rarity-${c.rarity.replace(/[^A-Za-z]/g, "")}` : "";
  header.querySelector(".name")!.textContent = c.name;
  header.querySelector(".sub")!.textContent = "Price check";
  const body =
    c.status === "error"
      ? `<span class="no">${esc(c.error)}</span>`
      : c.status === "done"
        ? formatAnswer(c.text, c.components, true)
        : `<span class="hint">${esc(c.note || "Checking")}…</span>`;
  content.innerHTML = `<div class="pricev"><div class="answer" id="pBody">${body}</div>
    <div class="pacts"><button class="btn" id="pAsk" title="Start a thread about this item with this price check"${c.status === "done" ? "" : " disabled"}>Ask about this</button>
    <button class="linkbtn quiet" id="pWrong" title="Save a report you can send">Something wrong?</button></div>
    <div class="hint" id="pReport">${esc(c.report)}</div></div>`;
  document.getElementById("pAsk")!.onclick = () => window.pw.askAbout(c.pid);
  document.getElementById("pWrong")!.onclick = () => void sendReport(c);
}

async function sendReport(c: Check): Promise<void> {
  c.report = "Saving the report…";
  paint();
  const r = await window.pw.report(c.pid, `Price check: [${c.name}]`);
  c.report = !r.ok ? (r.message ?? "The report couldn't be saved.") : r.copied ? "Report copied. Paste it into Discord with Ctrl+V." : `Report saved in ${r.where ?? "Downloads"}.`;
  if (check === c) paint();
}

window.pw.onShow((s: PriceShow) => {
  check = { pid: s.pid, name: s.name, rarity: s.rarity, status: "running", note: "", text: "", error: "", report: "" };
  paint();
});
window.pw.onResult((e: PriceEvent) => {
  if (!check || check.pid !== e.pid) return;
  if (e.type === "lookup") check.note = e.text ?? "";
  else if (e.type === "final") {
    check.status = "done";
    check.text = e.text ?? "";
    check.components = e.components;
  } else {
    check.status = "error";
    check.error = e.text ?? "The price check failed.";
  }
  paint();
});
window.pw.onClear(() => {
  check = undefined;
  paint();
});

// Keep the window as tall as its content; the main process caps it and keeps it beside the cursor.
let timer: ReturnType<typeof setTimeout> | undefined;
function fit(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    requestAnimationFrame(() => window.pw.resize(Math.ceil(header.offsetHeight + content.scrollHeight + 4)));
  }, 50);
}
new MutationObserver(fit).observe(document.getElementById("root")!, { subtree: true, childList: true, characterData: true });
window.addEventListener("load", fit);
