// Runs the evals in plain Node, with the key from ANTHROPIC_API_KEY or OPENAI_API_KEY. See src/evals/cli.ts for the options.
// To use the key saved in the app instead, run `npm run eval:app`.
import { readFileSync } from "node:fs";
import path from "node:path";
import { runCli } from "../src/evals/cli";

const root = path.resolve(import.meta.dirname, "..");
const version = (JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version: string }).version;

process.exitCode = await runCli(process.argv.slice(2), {
  root,
  appVersion: version,
  keyFor: (provider) => process.env[provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"] || undefined,
  keyHelp: (provider) => `Set ${provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"}, or run \`npm run eval:app\` to use the key saved in the app.`,
  print: (line) => console.log(line),
});
