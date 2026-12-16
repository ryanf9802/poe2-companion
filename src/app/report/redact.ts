// Redaction for the problem report (issue #91). Pure: no Electron, no file access.
// It runs over every byte of text that goes into the zip, whatever file it came from, as the last step before zipping.

export interface RedactOptions {
  /** Exact secrets to remove, such as the saved API keys. Never printed or logged. */
  secrets?: readonly string[];
  /** Raw bytes of files that store keys (the encrypted blobs). Their text forms are removed if they turn up. */
  blobs?: readonly Buffer[];
  /** Windows user name and the names the profile folder goes by (the 8.3 form such as RYANF~1 is one). */
  userNames?: readonly string[];
  /** Full home folder paths, such as C:\Users\ryanf. */
  homes?: readonly string[];
}

const KEY = "[key removed]";
const USER = "<user>";
const HOME = "<home>";

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Common words that, as a user name, would damage the text if replaced everywhere. They are still replaced inside paths. */
const COMMON_NAMES = new Set(["user", "users", "admin", "administrator", "owner", "player", "gamer", "guest", "default", "public", "home", "game", "games", "pc", "desktop"]);

/** Things shaped like a key, wherever they are. */
const KEY_SHAPES: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /sk-(?:proj-|svcacct-|or-v1-)?[A-Za-z0-9_-]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
];

/** A field named like a credential, with a long value: JSON ("apiKey": "..."), headers (x-api-key: ...) or key=value. */
const FIELD_NAME = String.raw`[\w-]*(?:api[_-]?key|apikey|auth[_-]?token|access[_-]?token|token|secret|password|passwd|authorization|key)[\w-]*`;
const VALUE = String.raw`[A-Za-z0-9+/=_.~-]{20,}`;
const FIELD_JSON = new RegExp(String.raw`("${FIELD_NAME}"\s*:\s*")(?!\[key removed\])(${VALUE})(")`, "gi");
const FIELD_ESCAPED_JSON = new RegExp(String.raw`(\\"${FIELD_NAME}\\"\s*:\s*\\")(?!\[key removed\])(${VALUE})(\\")`, "gi");
const FIELD_PLAIN = new RegExp(String.raw`(\b${FIELD_NAME}\b["']?\s*[:=]\s*["']?)(?!\[key removed\])(${VALUE})`, "gi");

/** A URL with credentials in it: user:password@host. */
const URL_CREDENTIALS = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"'\\]+@/gi;

/** Every spelling a binary file's contents can take in text. */
function blobForms(blob: Buffer): string[] {
  if (blob.length < 12) return [];
  const forms = [blob.toString("base64"), blob.toString("base64url"), blob.toString("hex"), blob.toString("hex").toUpperCase(), blob.toString("latin1")];
  // JSON and logs show bytes as text in other ways too: standard base64 without padding, and escaped JSON.
  forms.push(blob.toString("base64").replace(/=+$/, ""));
  forms.push(JSON.stringify(blob.toString("latin1")).slice(1, -1));
  forms.push(blob.toString("utf8"));
  return forms.filter((f) => f.length >= 12);
}

/** The different ways a path can show up in text: plain, JSON-escaped, forward slashes, URL-encoded. */
function pathForms(p: string): string[] {
  const plain = p.replace(/[\\/]+$/, "");
  const forms = [plain, plain.replace(/\\/g, "\\\\"), plain.replace(/\\/g, "/"), plain.replace(/\\/g, "\\\\\\\\"), encodeURI(plain.replace(/\\/g, "/")), plain.replace(/\\/g, "%5C")];
  return [...new Set(forms)].filter((f) => f.length >= 4);
}

/** Make the function that cleans one string. Build it once per report, then run it over everything that goes in. */
export function makeRedactor(options: RedactOptions = {}): (text: string) => string {
  const secrets = [...new Set((options.secrets ?? []).map((s) => s.trim()).filter((s) => s.length >= 8))].sort((a, b) => b.length - a.length);
  const blobs = [...new Set((options.blobs ?? []).flatMap(blobForms))].sort((a, b) => b.length - a.length);
  const names = [...new Set((options.userNames ?? []).map((n) => n.trim()).filter((n) => n.length >= 2))];
  const homes = [...new Set((options.homes ?? []).flatMap(pathForms))].sort((a, b) => b.length - a.length);
  const nameAlt = names.map(escapeRe).join("|");
  // After "Users" and a separator in any form: \ \\ / %5C %2F.
  const inPath = nameAlt ? new RegExp(String.raw`((?:Users|Documents and Settings|home)(?:\\+|/+|%5C|%2F)+)(?:${nameAlt})(?![A-Za-z0-9_])`, "gi") : undefined;
  const bareNames = names.filter((n) => n.length >= 5 && !COMMON_NAMES.has(n.toLowerCase()));
  const bare = bareNames.length ? new RegExp(String.raw`(?<![A-Za-z0-9_])(?:${bareNames.map(escapeRe).join("|")})(?![A-Za-z0-9_])`, "gi") : undefined;

  return (text: string): string => {
    let out = text;
    for (const s of secrets) out = out.split(s).join(KEY);
    for (const b of blobs) out = out.split(b).join(KEY);
    for (const re of KEY_SHAPES) out = out.replace(re, KEY);
    out = out.replace(FIELD_JSON, `$1${KEY}$3`).replace(FIELD_ESCAPED_JSON, `$1${KEY}$3`).replace(FIELD_PLAIN, `$1${KEY}`);
    out = out.replace(URL_CREDENTIALS, "$1[credentials removed]@");
    for (const h of homes) out = out.split(h).join(HOME);
    // Case differs in paths on Windows: match the home folders without regard to it too.
    if (inPath) out = out.replace(inPath, `$1${USER}`);
    if (bare) out = out.replace(bare, USER);
    return out;
  };
}

/** The user name's spellings to remove, from the places Windows shows it: home, temp and profile paths, and the account name. */
export function userNamesFrom(account: string | undefined, paths: readonly (string | undefined)[]): string[] {
  const names = new Set<string>();
  if (account) names.add(account);
  for (const p of paths) {
    const m = /(?:^|[\\/])(?:Users|Documents and Settings)[\\/]+([^\\/]+)/i.exec(p ?? "");
    if (m?.[1]) names.add(m[1]);
  }
  return [...names].filter((n) => !/^(public|default|all users|default user)$/i.test(n));
}
