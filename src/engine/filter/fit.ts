import { FILTER_ADVICE, strictnessFor, type FilterAdvice, type Stage } from "./advice";
import type { ActiveFilter } from "./types";

// "Is my filter right for my level?": the player's active filter against the researched advice (advice.json). The bands are data; this
// only compares. Read only: the answer tells the player what to switch to and how, and the app never does it.

export type FitVerdict = "fits" | "consider-stricter" | "consider-looser" | "unknown-level" | "unknown-strictness" | "other-author" | "no-filter";

export interface Fit {
  verdict: FitVerdict;
  level?: number;
  stage?: Stage;
  active: ActiveFilter;
  /** The level to switch to, when the verdict says to switch. */
  target?: { level: number; label: string; filterName?: string };
}

const isNeverSink = (a: ActiveFilter): boolean => /neversink/i.test(`${a.author ?? ""} ${a.name ?? ""}`);

const labelOf = (advice: FilterAdvice, level: number): string => advice.strictness.scale.find((s) => s.level === level)?.label ?? String(level);

/** The name of the same filter at another strictness ("NeverSink-2semistr-PoE2" -> "NeverSink-3strict-PoE2"), when the name follows that pattern. */
export function renamedFor(name: string | undefined, level: number, advice: FilterAdvice = FILTER_ADVICE): string | undefined {
  const tag = advice.fit.nameTags[String(level)];
  if (!name || !tag) return undefined;
  const re = /(^|[-_ ])[0-6][a-z]+(?=$|[-_ ])/i;
  return re.test(name) ? name.replace(re, `$1${tag}`) : undefined;
}

export function reviewFit(active: ActiveFilter, level?: number, advice: FilterAdvice = FILTER_ADVICE): Fit {
  if (active.status !== "ok") return { verdict: "no-filter", active, ...(level !== undefined ? { level } : {}) };
  const base = { active, ...(level !== undefined ? { level } : {}) };
  const stage = level !== undefined ? strictnessFor(level) : undefined;
  if (!isNeverSink(active)) return { verdict: "other-author", ...base, ...(stage ? { stage } : {}) };
  const have = active.strictness?.level;
  if (have === undefined) return { verdict: "unknown-strictness", ...base, ...(stage ? { stage } : {}) };
  if (!stage) return { verdict: "unknown-level", ...base };
  if (have >= stage.fitsFrom && have <= stage.fitsTo) return { verdict: "fits", ...base, stage };
  const filterName = renamedFor(active.name, stage.recommend, advice);
  return {
    verdict: have < stage.fitsFrom ? "consider-stricter" : "consider-looser",
    ...base,
    stage,
    target: { level: stage.recommend, label: labelOf(advice, stage.recommend), ...(filterName ? { filterName } : {}) },
  };
}

/** The model's facts for "is my filter right for me": the verdict, what to switch to, the link, the steps and where each claim comes from. */
export function describeFit(fit: Fit, advice: FilterAdvice = FILTER_ADVICE): string {
  const a = fit.active;
  const f = advice.fit;
  const src = `Sources, checked ${advice.checked} for game version ${advice.gameVersion}.`;
  if (fit.verdict === "no-filter") return [`No filter to review (${a.status}).`, ...a.notes].join("\n");
  const have = a.strictness ? `${a.strictness.label ?? a.strictness.raw}${a.strictness.level !== undefined ? ` (${a.strictness.level} of 6)` : ""}` : "unknown";
  const source = a.source === "online" ? "online (followed on pathofexile.com)" : "a local .filter file";
  const lines = [
    `Filter fit review. ${src}`,
    `Active filter: "${a.name}", ${source}${a.author ? `, by ${a.author}` : ""}, strictness ${have}${a.filterVersion ? `, version ${a.filterVersion}` : ""}${a.updated ? `, last updated ${a.updated}` : ""}.`,
    fit.level !== undefined ? `Character level: ${fit.level}${fit.stage ? ` (${fit.stage.label} stage, levels ${fit.stage.from} to ${fit.stage.to})` : ""}.` : "Character level: not known to the app (no character profile). Give both stages below and ask which the player is in, or ask the level.",
    ...a.notes.map((n) => `Warning: ${n}`),
  ];
  const stages = advice.strictness.stages.map((s) => `- ${s.label} (character level ${s.from} to ${s.to}): fits ${labelOf(advice, s.fitsFrom)} (${s.fitsFrom}) to ${labelOf(advice, s.fitsTo)} (${s.fitsTo}); suggest ${s.recommendText}. Avoid: ${s.avoid}. Basis: ${s.basis}`);
  const target = fit.target;
  switch (fit.verdict) {
    case "fits":
      lines.push(`VERDICT: fits. ${have} is within what the sources give for the ${fit.stage!.label} stage. No change needed.`, `Basis: ${fit.stage!.basis}`);
      break;
    case "consider-stricter":
    case "consider-looser":
      lines.push(`VERDICT: consider ${fit.verdict === "consider-stricter" ? "stricter" : "looser"}. ${have} is ${fit.verdict === "consider-stricter" ? "below" : "above"} what the sources give for the ${fit.stage!.label} stage. Suggest ${fit.stage!.recommendText}.`, `Basis: ${fit.stage!.basis}`, `Switch to: ${target!.label} (${target!.level})${target!.filterName ? `, named "${target!.filterName}" if it follows the pattern of the current one (${f.nameNote})` : ""}.`);
      if (fit.verdict === "consider-stricter") lines.push("This is a suggestion, not a fault: the current filter works, it just shows more clutter.");
      break;
    case "unknown-level":
      lines.push("VERDICT: can't tell without the level. Stages:", ...stages);
      break;
    case "unknown-strictness":
      lines.push("VERDICT: can't tell. The filter says nothing the app can read about its strictness (no TYPE line, and its name doesn't carry NeverSink's tag). Ask which strictness it is, then use the stages:", ...stages);
      break;
    case "other-author":
      lines.push(`VERDICT: can't judge this filter. The app only knows NeverSink's strictness scale, and this isn't his. Say so. General advice:`, ...f.general.map((g) => `- ${g}`), "If they want a tiered filter, NeverSink's is an option; its stages for reference:", ...stages);
      break;
  }
  if (fit.verdict === "consider-stricter" || fit.verdict === "consider-looser" || fit.verdict === "other-author" || fit.verdict === "unknown-level" || fit.verdict === "unknown-strictness") {
    lines.push(`Link (the player opens it themselves): ${f.links[0]!.what}: ${f.links[0]!.url} (${f.links[0]!.source}, checked ${f.links[0]!.checked}). To customise: ${f.links[1]!.url}.`);
    lines.push(`Steps if they follow a filter online (their filter is ${a.source === "online" ? "online" : "a local file: use the local steps"}):`, ...f.steps.online.map((s, i) => `${i + 1}. ${s}`));
    lines.push("Steps for a local file:", ...f.steps.local.map((s, i) => `${i + 1}. ${s}`));
    lines.push("The app can't install, switch or change a filter: the player does it.");
  }
  if (fit.stage) lines.push(advice.strictness.stageNote);
  lines.push("NeverSink's own words:", ...f.official.slice(0, 3).map((o) => `- ${o.claim} (${o.source}, checked ${o.checked})`));
  lines.push("Community opinion (guides, not NeverSink; mention only if asked or it changes the advice):", ...f.community.map((o) => `- ${o.claim} (${o.source}, checked ${o.checked})`), f.communityNote);
  lines.push(`Not confirmed: ${f.unconfirmed.join(" ")}`);
  return lines.join("\n");
}
