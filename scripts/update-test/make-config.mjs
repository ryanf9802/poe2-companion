// Writes electron-builder.update-test.yml: the release config with its update feed pointed at a local server (the update test, #94).
// The feed is fixed when the installer is built, so a shipped app has no way to be redirected. Usage: node make-config.mjs <port>
import { readFileSync, writeFileSync } from "node:fs";

const port = process.argv[2] ?? "8099";
const base = readFileSync("electron-builder.yml", "utf8");
const at = base.search(/^publish:/m);
if (at < 0) throw new Error("electron-builder.yml has no publish block");
writeFileSync("electron-builder.update-test.yml", `${base.slice(0, at)}publish:\n  provider: generic\n  url: http://127.0.0.1:${port}\n`);
console.log(`Feed: http://127.0.0.1:${port}`);
