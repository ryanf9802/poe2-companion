// Bundles the Electron app into out/ with esbuild.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

await mkdir("out", { recursive: true });

// `--release` (the dist scripts): the app test's environment variables read as undefined, so a shipped app can never enter test mode.
const release = process.argv.includes("--release");
const define = release ? { "process.env.POE2C_APP_TEST": "undefined", "process.env.POE2C_USER_DATA": "undefined", "process.env.POE2C_VOICE_KEEP": "undefined" } : {};
const common = { bundle: true, sourcemap: true, logLevel: "warning", target: "es2023", define };

await Promise.all([
  build({
    ...common,
    entryPoints: ["src/app/main.ts"],
    outfile: "out/main.cjs",
    platform: "node",
    format: "cjs",
    external: ["electron", "electron-updater", "uiohook-napi", "koffi"],
  }),
  build({
    ...common,
    entryPoints: ["src/app/preload.ts"],
    outfile: "out/preload.cjs",
    platform: "node",
    format: "cjs",
    external: ["electron"],
  }),
  build({
    ...common,
    entryPoints: ["src/app/renderer/renderer.ts"],
    outfile: "out/renderer.js",
    platform: "browser",
    format: "iife",
  }),
  // The worker thread that builds the game tables without blocking the main process (decision 0022).
  build({ ...common, entryPoints: ["src/engine/data/tablesWorker.ts"], outfile: "out/tables-worker.cjs", platform: "node", format: "cjs" }),
  copyFile("src/app/renderer/index.html", "out/index.html"),
  build({ ...common, entryPoints: ["src/app/iconPreload.ts"], outfile: "out/iconPreload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/app/renderer/icon.ts"], outfile: "out/icon.js", platform: "browser", format: "iife" }),
  copyFile("src/app/renderer/icon.html", "out/icon.html"),
  // The document panel beside the main panel (decision 0031).
  build({ ...common, entryPoints: ["src/app/sidePreload.ts"], outfile: "out/sidePreload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/app/renderer/docpanel.ts"], outfile: "out/docpanel.js", platform: "browser", format: "iife" }),
  copyFile("src/app/renderer/docpanel.html", "out/docpanel.html"),
]);

console.log("Built app into out/");
