import { labelOf } from "./facets";
import type { AscendancyPick, BuildPassives, Cluster, Pick } from "./passives";

// The build advice as text for the model (decision 0029): the same facts for the tool's answer and for the first message, the second one
// shorter. Every number in it was counted in code.

export interface RenderOptions {
  /** The most characters to use. The text is shortened step by step to fit: fewer picks, shorter effect text, no ascendancy detail. */
  maxChars?: number;
  /** The game version the data is from. */
  version?: string;
}

const clip = (text: string, n: number): string => (text.length > n ? `${text.slice(0, n).replace(/\s+\S*$/, "")}...` : text);
const pts = (n: number): string => `${n} point${n === 1 ? "" : "s"}`;

const sourceTag = (s: string): string =>
  s
    .replace(/^skill (.+?) \((.+)\)$/, "skill $1")
    .replace(/^weapon (.+?) \(.+$/, "weapon $1")
    .replace(/^ascendancy (.+?) \(.+$/, "ascendancy $1");

/** What the build is made of, one line, each fact with where it came from. */
export function factsLine(r: BuildPassives, max = 12): string {
  const e = r.facets.entries();
  const firm = e.filter(([, x]) => !x.implied).slice(0, max).map(([id, x]) => `${labelOf(id)} (${sourceTag(x.sources[0] ?? "")})`);
  const implied = e.filter(([, x]) => x.implied).map(([id]) => labelOf(id));
  const player = [r.facets.className && `class ${r.facets.className}`, r.facets.ascendancy && `ascendancy ${r.facets.ascendancy}`].filter(Boolean).join(", ");
  const ir = r.facets.has("keystone:iron_reflexes") ? ` With Iron Reflexes (${sourceTag(r.facets.sources("keystone:iron_reflexes")[0] ?? "")}), all Evasion Rating from any source is converted to Armour; the keystone's text doesn't say whether increases to Evasion apply before that.` : "";
  return `${player ? `${player}. ` : ""}Build facts: ${firm.join(", ") || "none known (the build line names nothing)"}${implied.length ? `. Implied (count half): ${implied.join(", ")}` : ""}.${ir}`;
}

function pickLine(p: Pick, clipTo: number, withCost: boolean): string {
  const bits = [p.reasons.join(", ")].filter(Boolean);
  const text = clipTo > 0 && p.text ? `: ${clip(p.text, clipTo)}` : "";
  const cost = withCost && p.cost !== undefined ? `, ${p.cost} from the start alone` : "";
  return `- ${p.name} (${p.kind}${cost})${bits.length ? ` [${bits.join("; ")}]` : ""}${text}`;
}

function clusterBlock(c: Cluster, n: number, o: { picks: number; clip: number; costs: boolean }): string {
  const head = c.points
    ? `${n}. ${pts(c.points)} for ${c.picks.length} notable${c.picks.length === 1 ? "" : "s"}${c.onTheWay ? ` (${c.onTheWay} other passive${c.onTheWay === 1 ? "" : "s"} on the way)` : ""}`
    : `${n}. ${c.picks.length} notable${c.picks.length === 1 ? "" : "s"} (no cost known)`;
  return `${head}\n${c.picks.slice(0, o.picks).map((p) => pickLine(p, o.clip, o.costs && c.picks.length > 1)).join("\n")}`;
}

function ascLine(p: AscendancyPick, clipTo: number): string {
  const cost = p.cost !== undefined ? ` (${pts(p.cost)})` : "";
  const note =
    p.status === "fits" ? `fits [${p.reasons.join("; ")}]` : p.status === "conflict" ? `conflicts with a keystone of the build: ${p.conflicts[0] ?? ""}` : p.status === "left out" ? `can't work here: ${p.excluded[0] ?? ""}` : "no tie to the build's facts";
  return `- ${p.name}${cost}: ${note}${clipTo && p.text ? `. ${clip(p.text, clipTo)}` : ""}`;
}

export function renderBuildPassives(r: BuildPassives, o: RenderOptions = {}): string {
  const max = o.maxChars ?? 6000;
  const make = (picks: number, clipTo: number, ascClip: number, withAsc: boolean, clusters: number): string => {
    const out: string[] = [];
    out.push(`Passives that fit this build${o.version ? ` (game data ${o.version})` : ""}, worked out in code from the build's facts, not by searching text. ${factsLine(r)}`);
    for (const s of r.sections) {
      if (!s.clusters.length) continue;
      out.push(`${s.title}, best value first${r.classStart ? ` (points are what the tree needs from the ${r.classStart} start)` : ""}:`);
      s.clusters.slice(0, clusters).forEach((c, i) => out.push(clusterBlock(c, i + 1, { picks, clip: clipTo, costs: true })));
    }
    if (r.checked.length) {
      out.push("Asked about:");
      for (const c of r.checked) {
        if (!c.found) out.push(`- ${c.note}`);
        else
          out.push(
            `- ${c.name} (${c.kind}${c.cost !== undefined ? `, ${pts(c.cost)}` : ""}): ${c.score >= 2 ? `fits (${c.reasons.join(", ")})` : c.excluded.length ? `does not work for this build (${c.excluded.join("; ")})` : c.conflicts.length ? `conflicts: ${c.conflicts[0]}` : c.score > 0 ? `weak fit (${c.reasons.join(", ")})` : "no tie to the build's facts"}${c.note ? `. ${c.note}` : ""}${ascClip ? `: ${clip(c.text, ascClip)}` : ""}`,
          );
      }
    }
    if (withAsc && r.ascendancy) {
      const all = r.ascendancy.picks;
      const fits = all.filter((p) => p.status === "fits");
      const rest = all.filter((p) => p.status !== "fits");
      out.push(`${r.ascendancy.name} ascendancy, ranked on its own (ascendancy points, counted from its start). ${fits.length ? "Those that fit:" : "None of its notables ties to the build's facts; the first few:"}`);
      out.push(...(fits.length ? fits.slice(0, 6) : rest.slice(0, 3)).map((p) => ascLine(p, ascClip)));
      const n = (st: string): number => rest.filter((p) => p.status === st).length;
      if (fits.length && rest.length) out.push(`The other ${rest.length}: ${n("neutral")} tie to nothing in the build${n("left out") ? `, ${n("left out")} can't work for it` : ""}${n("conflict") ? `, ${n("conflict")} conflict with a keystone of the build` : ""}.`);
    } else if (withAsc && r.ascendancyFit?.length) {
      out.push(`The player's ascendancy isn't known. How the ascendancies of ${r.facets.className ?? "their class"} fit the build (sum of their three best notables): ${r.ascendancyFit.map((a) => `${a.name} ${a.score}${a.top.length ? ` (${a.top.join(", ")})` : ""}`).join("; ")}.`);
    }
    const left = r.leftOut.slice(0, 6).map((l) => `${l.label} ${l.count}`).join(", ");
    if (r.counts.leftOut) out.push(`Left out because they can't work for this build: ${r.counts.leftOut} of ${r.counts.considered} notables and keystones (needing ${left}).`);
    if (r.conflicts.length || r.counts.conflicts) out.push(`Left out because a keystone of the build defeats them: ${r.counts.conflicts}, such as ${r.conflicts.slice(0, 3).map((c) => c.name).join(", ")}. ${r.conflicts[0] ? `${r.conflicts[0].why}.` : ""}`);
    out.push(...r.notes);
    return out.join("\n");
  };
  const attempts: Array<[number, number, number, boolean, number]> = [
    [4, 110, 100, true, 5],
    [3, 90, 70, true, 4],
    [3, 70, 60, true, 3],
    [2, 70, 60, true, 3],
    [2, 60, 0, false, 2],
    [2, 0, 0, false, 2],
    [1, 0, 0, false, 1],
  ];
  let text = "";
  for (const a of attempts) {
    text = make(...a);
    if (text.length <= max) return text;
  }
  return text.slice(0, max);
}
