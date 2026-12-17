// Bundles the Electron app into out/ with esbuild.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

await mkdir("out", { recursive: true });

// `--release` (the dist scripts): the app test's environment variables read as undefined, so a shipped app can never enter test mode.
const release = process.argv.includes("--release");
const define = release ? { "process.env.POE2C_APP_TEST": "undefined", "process.env.POE2C_USER_DATA": "undefined" } : {};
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
  copyFile("src/app/renderer/panel.css", "out/panel.css"),
  // The price check window (a window of its own beside the cursor, never focused).
  build({ ...common, entryPoints: ["src/app/pricePreload.ts"], outfile: "out/pricePreload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/app/renderer/price.ts"], outfile: "out/price.js", platform: "browser", format: "iife" }),
  copyFile("src/app/renderer/price.html", "out/price.html"),
  build({ ...common, entryPoints: ["src/app/iconPreload.ts"], outfile: "out/iconPreload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  build({ ...common, entryPoints: ["src/app/renderer/icon.ts"], outfile: "out/icon.js", platform: "browser", format: "iife" }),
  copyFile("src/app/renderer/icon.html", "out/icon.html"),
]);

console.log("Built app into out/");
