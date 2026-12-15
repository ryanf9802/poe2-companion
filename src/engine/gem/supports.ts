import type { WikiPage } from "../wiki/types";

/** Names of every support gem the wiki index knows, with tiers ("Efficiency II"): pages whose summary says "(Support Skill Gem)". */
export function supportNamesFromIndex(pages: readonly WikiPage[]): string[] {
  const names = new Set<string>();
  for (const page of pages) {
    for (const section of page.sections.slice(0, 2)) {
      const m = /^(.+?)\s*\(Support Skill Gem\)/m.exec(section.text);
      if (m) {
        names.add(m[1]!.trim());
        break;
      }
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** One sorted list from several sources. The game data has gems the wiki hasn't added yet, and the other way round. */
export function mergeSupportNames(...lists: Array<string[] | undefined>): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))].sort((a, b) => a.localeCompare(b));
}

/** Filter the known supports by what the player typed: every typed word starts a word of the name, or sits inside it. */
export function filterSupports(names: string[], query: string, limit = 8): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return names.slice(0, limit);
  const scored: Array<{ name: string; score: number }> = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    const nameWords = lower.split(/[\s']+/);
    let score = 0;
    for (const w of words) {
      if (lower.startsWith(w)) score += 3;
      else if (nameWords.some((n) => n.startsWith(w))) score += 2;
      else if (lower.includes(w)) score += 1;
      else {
        score = -1;
        break;
      }
    }
    if (score > 0) scored.push({ name, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit).map((s) => s.name);
}
