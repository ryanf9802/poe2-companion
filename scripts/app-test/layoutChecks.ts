// App test checks for the panel's layout with many items in a message (0.1.1). They measure, they don't only take screenshots:
// at every stage of a long thread nothing may pass the panel's right edge, nothing scrolls sideways, the box and buttons stay in the panel and
// the newest answer can be reached. Called from run.ts with its helpers.
import path from "node:path";
import { RARE_HELM } from "../../src/engine/item/fixtures";

interface Rect { x: number; y: number; width: number; height: number }
interface R { x: number; y: number; right: number; bottom: number; w: number; h: number }
export interface LayoutLook {
  root: R;
  body: { sw: number; cw: number; sh: number; ch: number };
  anchor: string;
  over: Array<{ el: string; left: number; right: number; text: string }>;
  scrolls: Array<{ el: string; scrollWidth: number; clientWidth: number }>;
  askbar: R | null;
  box: R | null;
  quick: R[];
  about: R | null;
  thread: (R & { scrollHeight: number; clientHeight: number }) | null;
  lastReach: { ok: boolean; top: number; bottom: number; threadTop: number; threadBottom: number } | null;
  tokens: number;
  win: { w: number; h: number };
}

export interface LayoutContext {
  send<T = unknown>(cmd: string, extra?: { arg?: string; x?: number; y?: number }): Promise<T>;
  sleep(ms: number): Promise<unknown>;
  check(name: string, ok: boolean, seen?: unknown): void;
  look(): Promise<{ open: boolean; bounds: Rect; workArea: Rect; text: string }>;
  press(): Promise<void>;
  click(selector: string): Promise<boolean>;
  shot(name: string): Promise<void>;
  restart(args?: string[]): Promise<void>;
  startFresh(): Promise<void>;
  askScripted(question: string, reply: string, wait?: number): Promise<unknown>;
}

const LONG_NAMES = [
  "Undiluted Ultimate Life Flask of the Apprentice",
  "Drizzling Stone Charm of the Doctor",
  "Investigator's Ruby Charm of the Apprentice",
  "Sunny Sapphire Charm of the Foliage",
  "Opaque Ultimate Mana Flask of the Bountiful",
  "Rune-Etched Greatmaul of the Unbroken Vanguard",
  "Thunderous Stormbringer's Gale-Spun Quarterstaff",
  "Doom Crown",
];
/** An item name: a long one by turns, with one unbroken word among them. */
const nameOf = (i: number, long: boolean): string => (!long ? `Doom Crown ${i}` : i === 3 ? `Pneumonoultramicroscopicsilicovolcanoconiosis${"x".repeat(30)}` : `${LONG_NAMES[i % LONG_NAMES.length]!} ${i}`);
const itemText = (i: number, long: boolean): string => RARE_HELM.replace("Doom Crown", nameOf(i, long));

export interface LayoutOptions {
  /** Items in the long message. */
  items: number;
  long: boolean;
  /** The icon at the bottom of the screen (the panel then grows upward) or at the top. */
  anchor: "bottom" | "top";
  /** Add shots of every stage (the first run of a kind). */
  shots?: boolean;
  tag: string;
}

const lines = (n: number) => Array.from({ length: n }, (_, i) => `- Point number ${i + 1} about how this item compares to the others in the set`).join("\n");

export async function layoutScenario(t: LayoutContext, o: LayoutOptions): Promise<void> {
  const { send, sleep, check, look, press } = t;
  const name = `${o.tag}: ${o.items} item${o.items === 1 ? "" : "s"}${o.long ? ", long names" : ""}, icon ${o.anchor}`;
  console.log(`\nLayout, ${name}`);
  const measure = async (stage: string): Promise<LayoutLook> => {
    await sleep(500); // the window is fitted to its content a moment after it changes
    const l = await send<LayoutLook>("layout");
    const p = await look();
    const where = `${name}, ${stage}`;
    check(`${where}: nothing runs past the panel's edge`, l.over.length === 0, l.over.slice(0, 4));
    check(`${where}: no sideways scrolling`, l.scrolls.length === 0 && l.body.sw <= l.body.cw + 1, { scrolls: l.scrolls.slice(0, 4), body: l.body });
    if (l.box) check(`${where}: the question box is inside the panel`, l.box.y >= l.root.y - 1 && l.box.bottom <= l.root.bottom + 1 && l.box.right <= l.root.right + 1, { box: l.box, root: l.root });
    if (l.quick.length) check(`${where}: the buttons are inside the panel`, l.quick.every((b) => b.y >= l.root.y - 1 && b.bottom <= l.root.bottom + 1 && b.right <= l.root.right + 1), { quick: l.quick, root: l.root });
    if (l.thread && l.lastReach) {
      check(`${where}: the newest answer can be reached`, l.lastReach.ok, l.lastReach);
      check(`${where}: the answer gets most of the height`, l.thread.clientHeight >= Math.min(l.thread.scrollHeight, 0.45 * l.root.h) - 2, { thread: l.thread.clientHeight, content: l.thread.scrollHeight, root: l.root.h, askbar: l.askbar?.h });
    }
    check(`${where}: the panel is on screen`, p.bounds.x >= p.workArea.x && p.bounds.y >= p.workArea.y && p.bounds.x + p.bounds.width <= p.workArea.x + p.workArea.width && p.bounds.y + p.bounds.height <= p.workArea.y + p.workArea.height, p.bounds);
    if (o.shots) await t.shot(`layout-${o.tag}-${stage.replace(/[^a-z]+/gi, "-")}`);
    return l;
  };
  await placeIcon(t, o.anchor);
  await t.startFresh();
  await send("ai", { arg: "on" });
  await send("hover", { x: 1500, y: 900 });
  await press();
  await t.askScripted("how does intimidate work?", "**It debuffs enemies.**\n\n- A short answer.");
  await t.askScripted("and is master of the arena better than the skills it consumes?", `**Yes.**\n\n${lines(6)}`);
  // The long message: text, most of the items, more text, the last two.
  const addItem = async (i: number) => {
    const { bounds: b, workArea: w } = await look();
    const x = b.x + b.width + 60 < w.x + w.width ? b.x + b.width + 60 : Math.max(w.x + 5, b.x - 60);
    await send("hover", { x, y: w.y + 200, arg: itemText(i, o.long) });
    await press();
  };
  await send("box", { arg: "type:at lvl 71 I have 3 divines. should I start investing in really good gear now? this is my current equipment: " });
  const first = Math.max(0, o.items - 2);
  for (let i = 0; i < first; i++) await addItem(i);
  if (o.items > 2) await send("box", { arg: "type:weapon set 2:" });
  for (let i = first; i < o.items; i++) await addItem(i);
  await measure("typing it");
  const review = `**Keep saving: the weapon is your weakest slot.**\n\n[[item:item1]]\n\n${lines(14)}\n\n[[item:item2]]`;
  await send("replyDelay", { arg: "1200" });
  await send("reply", { arg: review });
  await send("key", { arg: "Enter" });
  await sleep(300);
  await measure("waiting");
  await sleep(1300);
  await measure("streaming");
  await sleep(1500);
  await measure("done");
  await send("replyDelay", { arg: "0" });
  if (o.items >= 2) {
    // A Market card that names the long item it compares with (the row's note carries that name).
    await t.askScripted("I need a new helmet", `@market {"slot":"helmet","stats":["life","fire resistance","cold resistance"]}\n**Search armour/evasion helmets.**\n\n[[market:m1]]\n\nLife and resistances first.`, 900);
    await measure("a Market card");
  }
  await t.askScripted("and the second one?", `**It is fine.**\n\n${lines(3)}`);
  await measure("after a follow-up");
  // Resumed from History: leave the thread, come back by its row.
  await send("chord", { arg: "ctrl+n" });
  await sleep(300);
  await t.click("#qHist");
  await sleep(300);
  await t.click(".hrow");
  await sleep(400);
  await measure("resumed from History");
  await t.click(".rlink");
  await sleep(300);
  const rep = await send<LayoutLook>("layout");
  check(`${name}, the report view: nothing runs past the panel's edge, no sideways scrolling`, rep.over.length === 0 && rep.scrolls.length === 0, { over: rep.over.slice(0, 3), scrolls: rep.scrolls.slice(0, 3) });
  if (o.shots) await t.shot(`layout-${o.tag}-report`);
  await send("escape");
  await sleep(200);
  await send("clickGame");
  await sleep(300);
  void path;
}

/** Where the icon is decides which way the panel grows. */
async function placeIcon(t: LayoutContext, anchor: "bottom" | "top"): Promise<void> {
  const { send, sleep } = t;
  await send("clickGame");
  await sleep(300);
  const icon = await send<{ bounds: Rect; workArea: Rect }>("iconLook");
  const c = { x: icon.bounds.x + icon.bounds.width / 2, y: icon.bounds.y + icon.bounds.height / 2 };
  const targetY = anchor === "top" ? icon.workArea.y + 40 : icon.workArea.y + icon.workArea.height - 60;
  await send("iconDown", c);
  await sleep(150);
  for (let i = 1; i <= 6; i++) {
    await send("iconMove", { x: c.x, y: c.y + ((targetY - c.y) * i) / 6 });
    await sleep(60);
  }
  await send("iconUp", { x: c.x, y: targetY });
  await sleep(300);
}

const WORDS = "the Gallant Helm has high tiers of life and fire resistance but cold resistance is a low tier so look for armour evasion and a little more movement speed before you spend currency on the others in this set".split(" ");

/**
 * Ordinary answers of growing length (a few words at a time): below the height cap the thread must never overflow, so the question's first
 * line is never cut at the top and no scrollbar narrows the text. Asked fresh, streamed, and resumed from History.
 */
export async function sweepScenario(t: LayoutContext, o: { anchor: "bottom" | "top"; count: number; tag: string; shots?: boolean }): Promise<void> {
  const { send, sleep, check, look, press } = t;
  const name = `${o.tag}, icon ${o.anchor}`;
  console.log(`\nAnswer length sweep, ${name}`);
  await placeIcon(t, o.anchor);
  await t.startFresh();
  await send("ai", { arg: "on" });
  await send("hover", { x: 1500, y: 900 });
  await press();
  const settle = async (): Promise<number> => {
    let last = -1;
    for (let i = 0; i < 24; i++) {
      await sleep(150);
      const h = (await look()).bounds.height;
      if (h === last && i > 1) return h;
      last = h;
    }
    return last;
  };
  const text = (k: number): string => {
    const bullets = [0, 1, 2, 3].map((b) => `- ${WORDS.slice(b, b + 5 + ((k + b * 3) % 14)).join(" ")}`);
    return `**${k % 2 ? "Yes: it works" : "Not quite"}.**\n\n${bullets.slice(0, 2 + (k % 3)).join("\n")}\n\nSources: Game data`;
  };
  const bad: unknown[] = [];
  const measure = async (what: string, k: number): Promise<void> => {
    await settle();
    const l = await send<LayoutLook>("layout");
    const p = await look();
    const cap = p.workArea.height * 0.8;
    // Below the cap (with the margin of a window a few pixels under it), nothing may overflow.
    if (l.root.h < cap - 6 && l.thread && l.thread.scrollHeight > l.thread.clientHeight) {
      const probe = await send<unknown>("evalJs", { arg: `(() => { const t = document.getElementById("thread"); const sb = t.offsetWidth - t.clientWidth; const before = t.scrollHeight; t.style.overflowY = "hidden"; const noSb = t.scrollHeight; const cw = t.clientWidth; t.style.overflowY = ""; return { scrollbar: sb, withScrollbar: before, withoutScrollbar: noSb, clientWidth: cw, qaCount: t.querySelectorAll(".qa").length, lines: [...t.querySelectorAll(".qa .a li, .qa .a p")].length }; })()` });
      bad.push({ probe, what, k, scrollHeight: l.thread.scrollHeight, clientHeight: l.thread.clientHeight, root: l.root.h, win: p.bounds.height, inner: l.win, body: l.body, askbar: l.askbar?.h, thread: l.thread?.h });
    }
    if (l.over.length || l.scrolls.length) bad.push({ what, k, over: l.over.slice(0, 2), scrolls: l.scrolls.slice(0, 2) });
  };
  for (let k = 0; k < o.count; k++) {
    await send("chord", { arg: "ctrl+n" });
    await sleep(200);
    await t.askScripted(`how does case ${k} of the sweep work?`, text(k), 150);
    await measure("streamed", k);
    if (o.shots && k === 7) await t.shot(`sweep-${o.tag}-${o.anchor}`);
  }
  // Resumed: the same answers drawn from History.
  for (let k = 0; k < Math.min(o.count, 12); k++) {
    await t.click("#qHist");
    await sleep(200);
    await send("evalJs", { arg: `(() => { const f = document.getElementById("histFilter"); f.value = "case ${k} of"; f.dispatchEvent(new Event("input", { bubbles: true })); })()` });
    await sleep(150);
    await t.click(".hrow");
    await measure("resumed", k);
  }
  check(`${name}: below the cap the thread never overflows and no text is cut or pushed sideways (${o.count} streamed, 12 resumed)`, bad.length === 0, bad.slice(0, 5));
}

/**
 * Main caps the panel lower than the page would ever guess (the page doesn't know the cap): a long answer must still scroll,
 * from its first line (the question) to its last, whatever either side believes about the screen.
 */
export async function capScenario(t: LayoutContext, o: { tag: string; cap: number }): Promise<void> {
  const { send, sleep, check, look, press } = t;
  const name = `${o.tag}, main caps the panel at ${o.cap}`;
  console.log(`\nA lower cap than the page expects, ${name}`);
  await t.startFresh();
  await send("ai", { arg: "on" });
  await send("panelCap", { arg: String(o.cap) });
  await send("hover", { x: 1500, y: 900 });
  await press();
  await t.askScripted("how does the whole set compare?", `**It is close.**\n\n${lines(40)}\n\nSources: Game data`, 900);
  await sleep(900);
  const p = await look();
  const probe = await send<{ overflow: number; style: string; scrollbar: number; first: boolean; last: boolean; question: boolean }>("evalJs", {
    arg: `(() => { const t = document.getElementById("thread"); const r = (e) => e.getBoundingClientRect();
      t.scrollTop = 0; const tt = r(t); const q = document.querySelector("#thread .qa .q"); const firstOk = r(q).top >= tt.top - 1 && r(q).bottom <= tt.bottom;
      t.scrollTop = t.scrollHeight; const tb = r(t); const a = [...document.querySelectorAll("#thread .qa")].at(-1); const lastOk = r(a).bottom <= tb.bottom + 1;
      t.scrollTop = 0;
      return { overflow: t.scrollHeight - t.clientHeight, style: getComputedStyle(t).overflowY, scrollbar: t.offsetWidth - t.clientWidth, first: firstOk, last: lastOk, question: !!q }; })()`,
  });
  check(`${name}: the window is held at the cap`, p.bounds.height <= o.cap + 2, { height: p.bounds.height, cap: o.cap });
  check(`${name}: the conversation is taller than its box and scrolls (a scrollbar is there)`, probe.overflow >= 4 && /auto|scroll/.test(probe.style) && probe.scrollbar > 0, probe);
  check(`${name}: scrolling reaches the first line and the last`, probe.first && probe.last, probe);
  await send("panelCap", {});
}
