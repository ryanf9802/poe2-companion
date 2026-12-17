import { shortText } from "../question";

// The "Report a problem" view and the quiet link under an answer (issue #91). The page's part only: saving is done in main.

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The answer a report is about: its question, and the message shown when it ended in an error. */
export interface ReportAbout {
  question?: string;
  error?: string;
  /** A price check (its own view, not part of a thread): its id. */
  priceCheck?: string;
}

/** Under an answer: small and quiet. `error` is the message shown in place of an answer. */
export function reportLinkHtml(question: string, error?: string): string {
  return `<div class="rep"><button class="linkbtn rlink" data-q="${esc(question)}"${error ? ` data-err="${esc(error)}"` : ""} title="Save a report you can send">Something wrong?</button></div>`;
}

/** The answer a click on a report link is about, or undefined if the click was somewhere else. */
export function aboutFromClick(target: EventTarget | null): ReportAbout | undefined {
  const b = (target as HTMLElement | null)?.closest<HTMLElement>(".rlink");
  return b ? { question: b.dataset.q, error: b.dataset.err } : undefined;
}

/** Draw the view into `host`. `back` leaves it. */
export function renderReportView(host: HTMLElement, about: ReportAbout | undefined, back: () => void): void {
  host.className = "";
  host.innerHTML = `<div class="settings report">
    ${about?.question ? `<div class="hint">About ${about.priceCheck ? "the price check" : "your question"}: <b>${esc(shortText(about.question, 160))}</b></div>` : ""}
    <h2>What went wrong?</h2>
    <textarea id="repNote" rows="4" maxlength="4000" placeholder="Optional. A few words help, like what you asked and what you expected."></textarea>
    <div class="row"><button class="btn" id="repSave">Save report</button></div>
    <div class="hint" id="repOut"></div>
    <div class="hint" style="margin-top:8px">This saves one file. Nothing is sent anywhere: you send it yourself.
      It holds your note, the answer (or price check) you were looking at, your recent conversations (your questions and the answers, which can include your character's name),
      the app's logs from the last 7 days, your settings, and your Windows and game versions.
      It never holds your API keys, and your Windows user name is taken out of file paths.</div>
    <div style="margin-top:12px"><button class="linkbtn" id="repBack">\u2190 Back</button></div>
  </div>`;
  const note = host.querySelector<HTMLTextAreaElement>("#repNote")!;
  const out = host.querySelector<HTMLElement>("#repOut")!;
  host.querySelector<HTMLElement>("#repBack")!.onclick = back;
  const save = host.querySelector<HTMLButtonElement>("#repSave")!;
  save.onclick = async () => {
    save.disabled = true;
    out.textContent = "Saving\u2026";
    const r = await window.panel.reportSave(note.value, about);
    if (!r.ok) {
      save.disabled = false;
      out.innerHTML = `<span class="no">${esc(r.message ?? "The report couldn't be saved.")}</span>`;
      return;
    }
    const file = `${esc(r.where ?? "Downloads")}: ${esc(r.name ?? "")}`;
    host.querySelector<HTMLElement>(".row")!.hidden = true;
    note.disabled = true;
    out.innerHTML = r.copied
      ? `<div class="repdone ok">Report copied. Paste it into Discord with Ctrl+V.</div><div class="hint">Also saved in ${file}</div>
         <div class="replinks"><button class="linkbtn" id="repAgain">Copy again</button> <button class="linkbtn" id="repShow">Show in folder</button> <span id="repMsg"></span></div>`
      : `<div class="repdone no">The report couldn't be copied.</div><div class="hint">It is saved in ${file}</div>
         <div class="row"><button class="btn" id="repShow">Show in folder</button> <button class="linkbtn" id="repAgain">Try copying again</button> <span id="repMsg"></span></div>`;
    out.querySelector<HTMLElement>("#repShow")!.onclick = () => window.panel.reportShow();
    out.querySelector<HTMLElement>("#repAgain")!.onclick = async () => {
      const ok = await window.panel.reportCopy();
      out.querySelector<HTMLElement>("#repMsg")!.textContent = ok ? "Copied." : "Couldn't copy.";
    };
  };
  setTimeout(() => note.focus(), 20);
}
