// What the engine is told before it listens, and what is cleaned off what it writes (decision 0034).

/** Words players say that a general speech model gets wrong. Kept short: whisper reads only the last couple of hundred tokens. */
const TERMS =
  "Exalted Orb, Divine Orb, Chaos Orb, Orb of Alchemy, Orb of Annulment, Regal Orb, Vaal Orb, Gemcutter's Prism, waystone, rune, omen, unique, ascendancy, keystone, support gem, spirit gem, energy shield, evasion, ES, DPS, Deadeye, Invoker, Infernalist, Chronomancer";

/**
 * The hint for one recording: the common words, then the items the question is about (the end of a hint counts most). Worded as sentences: given a bare
 * list of capitalised terms, the smaller model wrote everything in Title Case.
 */
export function voicePrompt(items: ReadonlyArray<{ name?: string | undefined; base?: string | undefined }> = []): string {
  const named = items
    .slice(-3)
    .flatMap((i) => [i.name, i.base])
    .filter((v, i, all): v is string => !!v && all.indexOf(v) === i)
    .map((v) => v.slice(0, 60));
  return `I have a question about Path of Exile 2. We were talking about the ${TERMS} and so on.${named.length ? ` I am looking at the ${named.join(", ")}.` : ""} Okay, here it is.`;
}

/** The engine's text as a question: without its notes for sounds ("[BLANK_AUDIO]", "(keyboard clicking)") and line breaks. */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
