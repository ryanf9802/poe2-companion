import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadPobTree, pobAgrees, pobFolderFor, readPobTree } from "./pobTree";

// A tiny tree in the shape of Path of Building's tree.lua (hand-written, with the real ids of three passives).
const node = (skill: number, id: string, name: string, extra = "") => `[${skill}]={ isNotable=true, name="${name}", skill=${skill}, ${extra} stringId="${id}" },`;
const filler = Array.from({ length: 520 }, (_, i) => node(1000 + i, `filler${i}`, `Filler ${i}`, 'stats={ [1]="1% increased Damage" },')).join("\n");
const LUA = `return {
  classes={ [1]={ name="Warrior" } },
  nodes={
    ${node(36408, "oracle_duration_physical6", "Deadly Thorns", 'stats={ [1]="35% increased Physical Damage" }, unlockConstraint={ ascendancy="Oracle", nodes={ [1]=5571 } },')}
    ${node(64240, "physical37", "Battle Fever", 'stats={ [1]="4% increased Skill Speed", [2]="25% increased Physical Damage" },')}
    ${node(1, "choice1", "Bannerlord", 'options={ [1]={ effectId=77, name="Of the Karui", stats={ [1]="Grants Skill: Karui Standard" } }, [2]={ name="Of the Vaal", stats={ [1]="Grants Skill: Vaal Standard" } } },')}
    ${node(2, "needs_nodes", "Master of the Arena", 'stats={ [1]="Become a Master" }, unlockConstraint={ nodes={ [1]=3 } },')}
    ${node(3, "empty", "No Text")}
    ${filler}
  }
}`;

describe("the Path of Building tree", () => {
  const tree = readPobTree(LUA, "1_0");

  it("reads effect text by passive id, with lines joined", () => {
    expect(tree.version).toBe("1_0");
    expect(tree.nodes.physical37!.text).toBe("4% increased Skill Speed; 25% increased Physical Damage");
    expect(tree.nodes.empty!.text).toBe("");
  });

  it("marks Oracle-only passives from the unlock rule, and not other unlock rules", () => {
    expect(tree.nodes.oracle_duration_physical6).toMatchObject({ oracle: true, text: "35% increased Physical Damage" });
    expect(tree.nodes.needs_nodes!.oracle).toBe(false);
    expect(tree.nodes.physical37!.oracle).toBe(false);
  });

  it("lists the options of a choice passive that has no stats of its own", () => {
    expect(tree.nodes.choice1!.text).toBe("Choose one of: Of the Karui: Grants Skill: Karui Standard / Of the Vaal: Grants Skill: Vaal Standard");
  });

  it("keeps each pick's own text by its id", () => {
    expect(tree.options).toEqual({ "77": "Grants Skill: Karui Standard" });
  });

  it("refuses a file that isn't a tree", () => {
    expect(() => readPobTree("return { nodes={} }", "1_0")).toThrow(/only 0/);
    expect(() => readPobTree("return { a=1 }", "1_0")).toThrow(/no nodes/);
  });

  it("picks the tree folder by major and minor version", () => {
    expect(pobFolderFor("1.0.0.4.3")).toBe("1_0");
    expect(pobFolderFor("0.4.0")).toBe("0_4");
    expect(pobFolderFor("unknown")).toBeUndefined();
  });

  it("notices when the tree's percentages differ from the export's, and ignores text without numbers", () => {
    expect(pobAgrees("25% increased Physical Damage", { "physical_damage_+%": 25 })).toBe(true);
    expect(pobAgrees("30% increased Physical Damage", { "physical_damage_+%": 25 })).toBe(false);
    expect(pobAgrees("Grants Sands of Time", { "grant_+%": 1, "cast_speed_+%": 20 })).toBe(true);
    expect(pobAgrees("+1 metres to Range", { "range_+": 10 })).toBe(true);
  });
});

describe("downloadPobTree", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns a note instead of throwing when the download or the parse fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404, text: async () => "" }));
    expect((await downloadPobTree("9.9.0.1", {})).note).toMatch(/no tree 9_9 \(404\)/);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "return os.execute('x')" }));
    const bad = await downloadPobTree("1.0.0.4", {});
    expect(bad.tree).toBeUndefined();
    expect(bad.note).toMatch(/could not be used/);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect((await downloadPobTree("1.0.0.4", {})).note).toMatch(/offline/);
    expect((await downloadPobTree("unknown", {})).note).toMatch(/no tree folder/);
  });

  it("returns the tree for a matching version", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => LUA });
    vi.stubGlobal("fetch", fetchMock);
    const r = await downloadPobTree("1.0.0.4.3", {});
    expect(r.tree?.version).toBe("1_0");
    expect(String(fetchMock.mock.calls[0]![0])).toContain("/TreeData/1_0/tree.lua");
  });
});
