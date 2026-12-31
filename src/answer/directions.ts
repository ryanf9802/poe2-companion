import { STAND_ALONE } from "./lookupKind";
// A check on directions in an answer (decision 0022). "It's northeast of the starting point" in an answer, with no such words in the question, the
// game data, the wiki text or any tool result the model read, is made up. The check looks only for compass points and screen corners, which a source
// either has or doesn't; when the model searched the web it is skipped, because the app can't see the pages a web search read.

const DIRECTION = /\b(?:north|south)[\s-]?(?:east|west)(?:ern)?\b|\b(?:north|south|east|west)(?:ern)?\b|\b(?:top|bottom|upper|lower)[\s-](?:left|right)(?:[\s-]hand)?(?:\s+corner)?\b|\b(?:top|bottom)[\s-](?:centre|center|middle)\b/gi;

const norm = (s: string): string => s.toLowerCase().replace(/[\s-]+/g, "");

/** The directions the answer gives that the sources' text doesn't contain. `sources` is everything the model was given or read, as one text. */
export function inventedDirections(answer: string, sources: string): string[] {
  const haystack = norm(sources);
  const found = new Set<string>();
  for (const m of answer.matchAll(DIRECTION)) if (!haystack.includes(norm(m[0]))) found.add(m[0].toLowerCase());
  return [...found];
}

export function directionsNudge(terms: string[]): string {
  return `Your answer gives a direction (${terms.join(", ")}) that nothing you read says. Remove it. If no source says where it is, say that in one line and give what the sources do say (for example how it is reached). Keep the rest of the answer.${STAND_ALONE}`;
}
