import { describe, expect, it } from "vitest";
import { errorInfo } from "./errorInfo";

describe("errorInfo", () => {
  it("reads the status and type from an SDK error, wrapped or not", () => {
    const sdk = Object.assign(new Error("401 invalid x-api-key"), { status: 401, error: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, headers: { "x-api-key": "sk-ant-SECRETSECRETSECRET" } });
    expect(errorInfo(sdk)).toEqual({ error: "401 invalid x-api-key", status: 401, type: "authentication_error" });
    const wrapped = Object.assign(new Error("wrapped"), { original: sdk });
    expect(errorInfo(wrapped)).toMatchObject({ status: 401, type: "authentication_error" });
  });
  it("reads an OpenAI style error and never returns headers", () => {
    const e = Object.assign(new Error("429 quota"), { status: 429, code: "insufficient_quota", type: "insufficient_quota", headers: { authorization: "Bearer x" } });
    const info = errorInfo(e);
    expect(info).toMatchObject({ status: 429, code: "insufficient_quota", type: "insufficient_quota" });
    expect(JSON.stringify(info)).not.toMatch(/Bearer|headers/);
  });
  it("copes with anything", () => {
    expect(errorInfo("plain")).toEqual({ error: "plain" });
    expect(errorInfo(undefined)).toEqual({ error: "undefined" });
  });
});
