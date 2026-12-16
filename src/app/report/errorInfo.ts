// What to log about a failed AI call: the HTTP status and the error type, never headers, request bodies or keys.

interface Loose {
  status?: unknown;
  statusCode?: unknown;
  code?: unknown;
  type?: unknown;
  name?: unknown;
  message?: unknown;
  error?: unknown;
  original?: unknown;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v.slice(0, 120) : undefined);

/** The fields to log for an error from a provider's SDK (or our own wrapper of one). */
export function errorInfo(err: unknown): Record<string, unknown> {
  const outer = (err ?? {}) as Loose;
  const inner = (outer.original && typeof outer.original === "object" ? outer.original : outer) as Loose;
  // Anthropic puts the type in error.error.type, OpenAI in error.type or code.
  const body = (inner.error && typeof inner.error === "object" ? inner.error : {}) as Loose;
  const nested = (body.error && typeof body.error === "object" ? body.error : {}) as Loose;
  const status = [inner.status, inner.statusCode, outer.status].find((s) => typeof s === "number");
  const info: Record<string, unknown> = { error: (err instanceof Error ? err.message : String(err)).slice(0, 300) };
  if (status !== undefined) info.status = status;
  const type = text(nested.type) ?? text(body.type) ?? text(inner.type);
  if (type) info.type = type;
  const code = text(inner.code) ?? text(body.code);
  if (code) info.code = code;
  const name = text(inner.name);
  if (name && name !== "Error") info.errorName = name;
  return info;
}
