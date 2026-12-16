import type { Profile } from "./types";

/** Plain text for the AI prompt: the character the log shows. Facts only; the model does no maths on it. What the player said about themselves is memory (decision 0028). */
export function profileSummary(profile: Profile): string {
  const c = profile.character;
  const out: string[] = [];
  if (c) out.push(`Character: ${c.name}, level ${c.level} ${c.ascendancy ? `${c.ascendancy} (${c.className})` : c.className}`);
  return out.join("\n");
}
