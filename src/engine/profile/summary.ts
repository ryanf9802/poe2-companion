import type { Profile } from "./types";

/** Plain text for the AI prompt: the build the player wrote and the character the log shows. Facts only; the model does no maths on it. */
export function profileSummary(profile: Profile): string {
  const c = profile.character;
  const out: string[] = [];
  if (profile.build) out.push(`Build: ${profile.build}`);
  if (c) out.push(`Character: ${c.name}, level ${c.level} ${c.ascendancy ? `${c.ascendancy} (${c.className})` : c.className}`);
  return out.join("\n");
}
