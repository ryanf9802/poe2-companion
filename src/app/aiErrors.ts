import { errorInfo } from "./report/errorInfo";

// Plain words for the errors a player meets with their own API key. The SDKs' messages are raw JSON.

/**
 * A short message for a failed AI call, or undefined to show the error as it is.
 * `checking`: the error came from checking a key in Settings rather than from a question.
 */
export function friendlyAiError(err: unknown, checking = false): string | undefined {
  const info = errorInfo(err);
  const status = typeof info.status === "number" ? info.status : undefined;
  const what = `${String(info.error ?? "")} ${String(info.type ?? "")} ${String(info.code ?? "")}`;
  if (/credit balance|insufficient_quota|billing|payment required|exceeded your current quota/i.test(what) || status === 402)
    return "The account behind this key has no credit left. Add credit on the provider's billing page, then try again.";
  if (status === 401 || status === 403 || /authentication|invalid[ _-]?api[ _-]?key|invalid x-api-key|permission_denied/i.test(what))
    return checking ? "The provider didn't accept it. Check that you copied the whole key." : "The provider didn't accept your API key. Check it in Settings.";
  if (status === 429 || /rate_limit/i.test(what)) return "The provider says there are too many requests right now. Wait a minute and try again.";
  if ((status !== undefined && status >= 500) || /overloaded/i.test(what)) return "The AI service is having trouble. Try again in a moment.";
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|connection error|timed out|network/i.test(what)) return "Couldn't reach the AI service. Check your internet connection.";
  return undefined;
}
