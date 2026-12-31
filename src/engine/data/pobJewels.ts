// Which passives a Time-Lost jewel's modifier is granted to (decision 0022). The export's text is only the bonus ("1% increased maximum Life"); Path of
// Building for Path of Exile 2 (MIT licence, see THIRD_PARTY_NOTICES.md) says for each modifier id whether Small or Notable passives in radius get it
// (nodeType 1 or 2). The files are read as text: nothing is executed. Only that is taken, so the numbers stay the export's.

const BASE = "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/Data";
/** The ordinary jewel modifiers and the desecrated ones. */
const FILES = ["ModJewel.lua", "ModVeiled.lua"];

/** `["JewelRadiusAccuracy"] = { ..., nodeType = 1, ... },` lines as id → nodeType. */
export function parseJewelNodes(lua: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of lua.matchAll(/^\s*\["(\w+)"\]\s*=\s*\{[^\n]*?\bnodeType\s*=\s*([12])\b/gm)) out[m[1]!] = Number(m[2]);
  return out;
}

/** Never throws: without it the build says "Passive Skills in Radius" without naming the kind, and the note says why. */
export async function downloadPobJewelNodes(headers: Record<string, string>): Promise<{ nodes: Record<string, number> | null; note?: string }> {
  try {
    const texts = await Promise.all(
      FILES.map(async (f) => {
        const res = await fetch(`${BASE}/${f}`, { headers });
        if (!res.ok) throw new Error(`${f} ${res.status}`);
        return res.text();
      }),
    );
    const nodes = parseJewelNodes(texts.join("\n"));
    if (!Object.keys(nodes).length) throw new Error("no radius modifiers found");
    return { nodes };
  } catch (err) {
    return { nodes: null, note: `Path of Building's jewel modifiers could not be used: ${err instanceof Error ? err.message : String(err)}` };
  }
}
