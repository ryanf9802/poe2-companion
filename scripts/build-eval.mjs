// Bundles the Electron entry of the eval runner into out/eval-electron.cjs (not part of the installer).
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

await mkdir("out", { recursive: true });
await build({
  entryPoints: ["scripts/eval-electron.ts"],
  outfile: "out/eval-electron.cjs",
  bundle: true,
  sourcemap: true,
  logLevel: "warning",
  target: "es2023",
  platform: "node",
  format: "cjs",
  external: ["electron"],
});
console.log("Built out/eval-electron.cjs");
