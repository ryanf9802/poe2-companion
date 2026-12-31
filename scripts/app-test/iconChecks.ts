// App test checks for the companion icon and for where the panel opens from it. Called once from run.ts with its helpers.
// The icon is driven through its own page with synthetic pointer events (never real mouse input), over the simulated desktop.
import path from "node:path";
import { PANEL_WIDTH } from "../../src/app/panelSize";
import { RARE_SWORD_ADVANCED } from "../../src/engine/item/fixtures";

interface Rect { x: number; y: number; width: number; height: number }
interface PanelLook { open: boolean; active: string; text: string; bounds: Rect; workArea: Rect }
interface IconLook { state: string; open: boolean; visible: boolean; opacity: number; bounds: Rect; workArea: Rect; problem: boolean }

export interface IconTestContext {
  send<T = unknown>(cmd: string, extra?: { arg?: string; x?: number; y?: number }): Promise<T>;
  sleep(ms: number): Promise<unknown>;
  check(name: string, ok: boolean, seen?: unknown): void;
  look(): Promise<PanelLook>;
  press(): Promise<void>;
  click(selector: string): Promise<boolean>;
  restart(args?: string[]): Promise<void>;
  out: string;
}

export async function iconChecks(t: IconTestContext): Promise<void> {
  const { send, sleep, check, look, press, click } = t;
  const icon = () => send<IconLook>("iconLook");
  const centre = (b: Rect) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const shot = (name: string) => send("iconShot", { arg: path.join(t.out, `icon-${name}.png`) });
  /** Press and release on the icon without moving: a click. */
  const clickIcon = async () => {
    const c = centre((await icon()).bounds);
    await send("iconDown", c);
    await sleep(100);
    await send("iconUp", c);
    await sleep(250);
  };
  /** Press, move in steps, release. */
  const dragIcon = async (dx: number, dy: number) => {
    const c = centre((await icon()).bounds);
    await send("iconDown", c);
    await sleep(150); // the page reports the press; the app reads the cursor when the report arrives
    for (let i = 1; i <= 6; i++) {
      await send("iconMove", { x: c.x + (dx * i) / 6, y: c.y + (dy * i) / 6 });
      await sleep(60);
    }
    await send("iconUp", { x: c.x + dx, y: c.y + dy });
    await sleep(250);
  };
  const inside = (b: Rect, a: Rect) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
  /** The panel is beside the icon (touching its side, never over it) and on screen. */
  const beside = (p: PanelLook, i: IconLook) => inside(p.bounds, p.workArea) && (p.bounds.x >= i.bounds.x + i.bounds.width || p.bounds.x + p.bounds.width <= i.bounds.x);
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;

  console.log("\nCompanion icon");
  await send("clickGame");
  await sleep(500);
  let i = await icon();
  let p: PanelLook;
  check("it shows while the game is active, idle, on screen", i.visible && i.opacity === 1 && i.state === "idle" && inside(i.bounds, i.workArea), i);
  check("at the default spot on the left edge", i.bounds.x === i.workArea.x && i.bounds.y > i.workArea.y + i.workArea.height * 0.3, i);
  await shot("idle");

  await clickIcon();
  p = await look();
  i = await icon();
  check("a click opens the panel on the question box, with focus", p.open && p.active === "panel" && !/Morbid/.test(p.text), p);
  check("beside the icon, fully on screen", beside(p, i), { p: p.bounds, i: i.bounds });
  check("the icon stays and looks open", i.visible && i.open, i);
  await shot("open");
  await clickIcon();
  p = await look();
  check("a second click closes it and the game gets focus back", !p.open && p.active === "game", p);

  console.log("\nDragging the icon");
  const before = (await icon()).bounds;
  await dragIcon(120, -70);
  p = await look();
  i = await icon();
  check("a drag moves the icon with the cursor", near(i.bounds.x, before.x + 120) && near(i.bounds.y, before.y - 70), { before, now: i.bounds });
  check("and doesn't open the panel", !p.open && p.active === "game", p);
  const press1 = (await icon()).bounds;
  await send("iconDown", centre(press1));
  await sleep(100);
  await send("iconMove", { x: centre(press1).x + 2, y: centre(press1).y + 1 });
  await sleep(100);
  await send("iconUp", { x: centre(press1).x + 2, y: centre(press1).y + 1 });
  await sleep(250);
  check("a wobble under 4 px is still a click", (await look()).open);
  await clickIcon();
  await dragIcon(0, 5000);
  i = await icon();
  check("it can't be dragged off screen", inside(i.bounds, i.workArea), i);
  await dragIcon(0, -400);
  await dragIcon(0, -100);
  const parked = (await icon()).bounds;

  console.log("\nPanel follows the icon");
  await clickIcon();
  await dragIcon(300, -60);
  p = await look();
  i = await icon();
  check("dragging with the panel open takes the panel along, beside it", p.open && beside(p, i) && near(i.bounds.x, parked.x + 300), { p: p.bounds, i: i.bounds });
  await clickIcon();
  check("a click after dragging still closes it", !(await look()).open);
  await dragIcon(-300, 60);

  console.log("\nHotkey opens beside the icon too");
  await send("hover", { x: 1500, y: 400, arg: RARE_SWORD_ADVANCED });
  await press();
  p = await look();
  i = await icon();
  check("the panel opens next to the icon, not near the item", p.open && /Morbid Saw/.test(p.text) && beside(p, i) && Math.abs(p.bounds.x - i.bounds.x) < 600, { p: p.bounds, i: i.bounds });
  check("and is ready to type in", p.active === "panel");
  await send("clickGame");
  await sleep(100);
  await press();
  await send("clickGame");
  await sleep(300);

  console.log("\nIcon states");
  await send("hover", { x: 300, y: 300 });
  await clickIcon();
  await send("reply", { arg: "**Glory** builds as you fight." });
  await send("ask", { arg: "how does glory work" });
  await send("clickGame");
  await sleep(600);
  i = await icon();
  check("an unread answer shows the badge", i.state === "ready" && i.visible, i);
  await shot("ready");
  await clickIcon();
  p = await look();
  check("a click opens that answer, not an empty box", p.open && /Glory/.test(p.text.replace(/how does glory work/gi, "")), p);
  await sleep(5400);
  check("the badge goes once it has been read", (await icon()).state === "idle", await icon());
  await send("clickGame");
  await sleep(200);

  await send("iconForce", { arg: "thinking" });
  await sleep(400);
  i = await icon();
  check("a waiting answer shows thinking", i.state === "thinking", i);
  await shot("thinking");
  await send("iconForce", { arg: "off" });
  await send("iconAnswer", { arg: "error" });
  await sleep(400);
  i = await icon();
  check("a failed question shows the problem", i.state === "problem" && i.problem, i);
  await shot("problem");
  await clickIcon();
  await send("clickGame");
  await sleep(500);
  check("opening the panel clears it", (await icon()).state !== "problem", await icon());

  await send("clickGame");
  await sleep(4500);

  console.log("\nWhen it shows");
  await send("clickOther");
  await sleep(150);
  check("a brief change of window doesn't hide it", (await icon()).visible);
  await send("clickGame");
  await sleep(700);
  check("it is still there after focus came back", (await icon()).visible);
  await send("clickOther");
  await sleep(1300);
  i = await icon();
  check("another app being active hides it, invisible", !i.visible && i.opacity === 0, i);
  check("and it can't be clicked while hidden", (await send<boolean>("iconDown", centre(i.bounds))) === false);
  await send("clickGame");
  await sleep(500);
  check("it comes back with the game", (await icon()).visible);

  console.log("\nSetting");
  await clickIcon();
  await click("#qSettings");
  check("settings has the checkbox, on by default", await click("#companionIcon"));
  await sleep(1500);
  i = await icon();
  check("turning it off hides it", !i.visible && i.opacity === 0, i);
  const spot = i.bounds;
  await send("clickGame");
  await sleep(300);
  await send("hover", { x: 1500, y: 400, arg: RARE_SWORD_ADVANCED });
  await press();
  p = await look();
  check("the panel still opens from where the icon would be", p.open && beside(p, i) && (await icon()).bounds.x === spot.x, { p: p.bounds, i: spot });
  await click("#qSettings");
  await click("#companionIcon");
  await sleep(700);
  check("turning it on shows it again", (await icon()).visible);
  await send("clickGame");
  await sleep(300);

  console.log("\nAfter a restart");
  const placed = (await icon()).bounds;
  await t.restart();
  await send("clickGame");
  await sleep(600);
  i = await icon();
  check("the icon is where it was left", i.visible && i.bounds.x === placed.x && i.bounds.y === placed.y, { placed, now: i.bounds });
  await send("iconRehome");
  check("and when the screen changes it is put back in the same relative place", near((await icon()).bounds.y, placed.y), await icon());

  for (const scale of [1.25, 1.5]) {
    console.log(`\nDragging the icon with the panel open at ${scale * 100}% scaling`);
    await t.restart([`--force-device-scale-factor=${scale}`]);
    await send("clickGame");
    await sleep(600);
    await clickIcon();
    await sleep(500);
    p = await look();
    check("the panel is open", p.open, p);
    const first = { w: p.bounds.width, h: p.bounds.height };
    const widths = new Set<number>();
    const heights: number[] = [];
    // Many small steps, down and up the screen, so the panel is placed from both halves, on each side.
    const c0 = centre((await icon()).bounds);
    await send("iconDown", c0);
    await sleep(150);
    for (let n = 1; n <= 120; n++) {
      const f = n / 120;
      await send("iconMove", { x: c0.x + 900 * Math.sin(f * Math.PI * 2), y: c0.y + 300 * Math.sin(f * Math.PI * 4) });
      const b = (await look()).bounds;
      widths.add(b.width);
      heights.push(b.height);
    }
    await send("iconUp", c0);
    await sleep(250);
    // Without any drag: the panel open for a while, as a short view and as a long item answer.
    const still = new Set<string>();
    const sample = async (ms: number) => {
      for (let n = 0; n < ms / 250; n++) {
        const b = (await look()).bounds;
        still.add(`${b.width}`);
        await sleep(250);
      }
    };
    await sample(3000);
    await send("clickGame");
    await sleep(300);
    await send("hover", { x: 1500, y: 400, arg: RARE_SWORD_ADVANCED });
    await press();
    await sample(4000);
    check(`with no drag the width stays put (${[...still].join(", ")})`, [...still].every((x) => Math.abs(Number(x) - PANEL_WIDTH) <= 1), [...still]);
    // At a fractional scale the window may read back a pixel off, but it must stay within that and never creep.
    const w = [...widths];
    check(`the width stays put over 120 drag steps (${w.join(", ")} after ${first.w})`, Math.min(...w) >= PANEL_WIDTH - 1 && Math.max(...w) <= PANEL_WIDTH + 1, { first, widths: w });
    // The height is the page's own request (its text wraps a little differently at each position), so it may take a few values, but it doesn't climb.
    check(`and the height stays within the page's own few values (${[...new Set(heights)].join(", ")} after ${first.h})`, Math.max(...heights) - Math.min(...heights) <= 10 && Math.max(...heights) <= first.h + 4, { first, heights: [...new Set(heights)] });
  }
  await t.restart();
}
