import { describe, expect, it } from "vitest";
import { isTestMode } from "./testMode";
import { jsLiteral } from "./jsLiteral";

describe("test mode", () => {
  it("is only on for an unpackaged app with the variable set", () => {
    expect(isTestMode({ POE2C_APP_TEST: "1" }, false)).toBe(true);
    expect(isTestMode({}, false)).toBe(false);
    expect(isTestMode({ POE2C_APP_TEST: "" }, false)).toBe(false);
  });

  it("is never on in a packaged app, whatever the environment says", () => {
    expect(isTestMode({ POE2C_APP_TEST: "1" }, true)).toBe(false);
  });
});

describe("values placed in code for executeJavaScript", () => {
  it("round-trips any value", () => {
    for (const v of ["plain", 'quote " and \\', "a</script><b>", "line\u2028sep\u2029", "/* */ // x", 5, null, true, { a: ["</x>"] }]) {
      expect(JSON.parse(jsLiteral(v))).toEqual(v);
      expect(eval(`(${jsLiteral(v)})`)).toEqual(v);
    }
  });

  it("never contains <, >, / or the line separators", () => {
    const out = jsLiteral("</script><!-- // \u2028\u2029 -->");
    expect(out).not.toMatch(/[<>/\u2028\u2029]/);
    expect(out).toContain("\\u003c\\u002fscript\\u003e");
    expect(jsLiteral(undefined)).toBe("undefined");
  });
});
