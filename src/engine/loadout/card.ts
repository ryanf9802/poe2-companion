import type { GameDataIndex } from "../data/gamedata";
import { baselineOf, planMarket } from "../market";
import type { MarketCardData } from "../market/types";
import type { LoadoutReport, Problem } from "./loadout";

/**
 * The Market filters card for the first piece to replace, built from what the review found it needs (resistances short of the cap, life),
 * so it doesn't depend on the model calling a tool. The piece is the first problem's that names one, else the first piece without life.
 */
export function reviewCard(r: LoadoutReport, index: GameDataIndex, level?: number): { card: MarketCardData; label: string; piece: string } | undefined {
  const withPiece = r.problems.find((p) => p.piece);
  const lacks = r.noLife[0];
  const target = withPiece?.piece ?? lacks;
  const piece = target ? r.pieces.find((p) => p.label === target) : undefined;
  if (!piece) return undefined;
  const needs: string[] = [];
  const add = (p: Problem | undefined): void => {
    for (const n of p?.needs ?? []) if (!needs.includes(n)) needs.push(n);
  };
  const res = r.problems.find((p) => p.kind === "resistance");
  const life = r.problems.find((p) => p.kind === "life");
  // Life first when the piece has none, then the resistances that are furthest from the cap.
  if (!piece.gain.lifeFlat) add(life);
  add(res);
  add(life);
  // Life and the total elemental resistance are the filters that count; single resistances are only "nice", the largest gap first.
  const plan = planMarket({ slot: piece.slot === "weapon" ? undefined : piece.slot, stats: needs.slice(0, 4), minimums: "mid", mustRows: 1 }, { index, level, baseline: baselineOf({ item: piece.report.item }, `the ${piece.label}`) });
  if ("error" in plan) return undefined;
  return { card: plan.card, label: `${piece.slot === "bodyArmour" ? "body armour" : piece.slot}: ${piece.label}`, piece: piece.label };
}
