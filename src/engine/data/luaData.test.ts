import { describe, expect, it } from "vitest";
import { LUA_MAX_CHARS, parseLuaData } from "./luaData";

describe("parseLuaData", () => {
  it("reads tables, strings, numbers and booleans as data", () => {
    const v = parseLuaData(`return {
      name="Deadly Thorns", skill=36408, ratio=-1.5, on=true, off=false, none=nil,
      list={ [1]="a", [2]="b\\n\\"c\\"" }, ["odd key"]=7, 'single', nested={ inner={ x=1 } }
    }`) as Record<string, unknown>;
    expect(v).toMatchObject({ name: "Deadly Thorns", skill: 36408, ratio: -1.5, on: true, off: false, none: null, "odd key": 7, "1": "single" });
    expect(v.list).toEqual({ "1": "a", "2": 'b\n"c"' });
    expect((v.nested as { inner: { x: number } }).inner.x).toBe(1);
  });

  it("skips line comments and a trailing comma", () => {
    expect(parseLuaData("-- header\nreturn { a=1, -- one\n b=2, }")).toEqual({ a: 1, b: 2 });
  });

  it("refuses anything that would have to be run", () => {
    for (const bad of [
      "return os.execute('x')",
      "return { a = f() }",
      "return { a = 1 + 2 }",
      "return { a = b }",
      "local x = 1 return {}",
      'return { a = "unterminated }',
      "return { a = 1 } extra",
      "return { a = 1",
      "return { [{}] = 1 }",
    ]) {
      expect(() => parseLuaData(bad), bad).toThrow();
    }
  });

  it("caps the size and the nesting", () => {
    expect(() => parseLuaData(`return {${" ".repeat(LUA_MAX_CHARS)}}`)).toThrow(/too large/);
    expect(() => parseLuaData(`return ${"{a=".repeat(60)}1${"}".repeat(60)}`)).toThrow(/deeply/);
  });
});
