import { GameDataIndex } from "../data/gamedata";
import type { BaseItem, ModDef } from "../data/types";
import type { GameTables } from "../data/tablesQuery";
import { planMarket, type MarketPlan, type MarketRequest } from "./market";

// Market filters for jewels (decision 0025). The modifier data behind the other kinds of item holds no jewels, so their stats come from the game
// tables' jewel rows (decision 0022), which carry the words the Market uses for a Time-Lost jewel's "... Passive Skills in Radius also grant".

const CLASS = "Jewel";
const COLOURS = /\b(ruby|emerald|sapphire|diamond)\b/i;
/** A slot or kind that means a jewel: "jewel", "time-lost jewels", "Emerald", "time lost ruby". Not "jewellery" or "Ruby Ring". */
const NAMES_JEWEL = /^\s*(time[- ]?lost\s+)?((ruby|emerald|sapphire|diamond)(\s+jewels?)?|jewels?)\s*$|^\s*time[- ]?lost\s*$/i;
const TIME_LOST = /time[- ]?lost/i;

/** The ordinary (not desecrated) jewel modifiers of these bases, as the planner reads any item's. */
function jewelIndex(tables: GameTables, bases: string[], version: string): GameDataIndex {
  const mods: ModDef[] = [];
  for (const r of tables.rows("mods")) {
    const on = ((r.bases as string[] | undefined) ?? []).filter((b) => bases.includes(b));
    if (!on.length || r.kind !== "normal") continue;
    mods.push({
      id: String(r.id),
      name: String(r.name),
      generation: r.generation as ModDef["generation"],
      domain: "item",
      type: (r.groups as string[])[0] ?? String(r.id),
      groups: r.groups as string[],
      requiredLevel: Number(r.level),
      weights: on.map((b): [string, number] => [b, 1]),
      stats: [],
      text: String(r.text).split(" / ").join("\n"),
    });
  }
  const items: BaseItem[] = bases.map((name) => ({ name, itemClass: CLASS, tags: [name], dropLevel: 1, requirements: { level: 0, str: 0, dex: 0, int: 0 }, props: {}, implicits: [] }));
  return new GameDataIndex({ gameVersion: version, source: "game tables", builtAt: "", bases: items, mods, implicits: {} });
}

/** The plan when the search is for a jewel; undefined when it isn't, so the other kinds are handled as before. */
export function planJewelMarket(req: MarketRequest, ctx: Parameters<typeof planMarket>[1], tables: GameTables | undefined): MarketPlan | { error: string } | undefined {
  const named = [req.slot, req.itemClass].map((s) => s?.trim() ?? "").filter(Boolean);
  const attached = ctx.baseline && /^jewels?$/i.test(ctx.baseline.item.itemClass.trim()) ? ctx.baseline : undefined;
  if (named.length ? !named.some((n) => NAMES_JEWEL.test(n)) : !attached) return undefined;
  const all = [...new Set((tables?.rows("mods") ?? []).flatMap((r) => (r.bases as string[] | undefined) ?? []))];
  if (!all.length) return { error: "The game data on this PC has no jewel modifiers yet." };

  // The kind (ordinary or Time-Lost) and colour come from what was asked, else from the attached jewel.
  const asked = named.join(" ");
  const timeLost = TIME_LOST.test(asked) || (!COLOURS.test(asked) && !!attached && TIME_LOST.test(attached.item.baseType));
  const colour = (COLOURS.exec(asked) ?? COLOURS.exec(attached?.item.baseType ?? ""))?.[1]?.toLowerCase();
  const ofKind = all.filter((b) => TIME_LOST.test(b) === timeLost);
  // A Diamond is crafted from the other three, so an unnamed colour leaves it out.
  const bases = ofKind.filter((b) => (colour ? b.toLowerCase().endsWith(colour) : !/diamond/i.test(b)));
  if (!bases.length) return { error: "The game data has no such jewel." };
  // An attached jewel of the other kind rolls other stats: nothing to compare with.
  const baseline = attached && TIME_LOST.test(attached.item.baseType) === timeLost ? attached : undefined;
  const index = jewelIndex(tables!, bases, ctx.index.data.gameVersion);
  const plan = planMarket({ ...req, slot: undefined, itemClass: CLASS }, { index, level: ctx.level, ...(baseline ? { baseline } : {}) });
  if ("error" in plan) return plan;
  plan.card.notes.push(
    colour
      ? `Base type: ${bases[0]}.`
      : `No jewel colour given: ${timeLost ? "Time-Lost " : ""}Ruby, Emerald and Sapphire stats are mixed, and one jewel only rolls its own colour's.`,
  );
  return plan;
}
