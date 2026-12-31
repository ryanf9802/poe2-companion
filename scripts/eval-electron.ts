// Runs the evals inside Electron's main process, to use the API key the app saved with safeStorage.
// That only decrypts when the process starts as the app "poe2-companion" with its default folders, so this does that, and nothing else:
// no window, no hotkey or input hooks, and nothing written to the app's settings, history, profile, logs or cost file.
// The key is read through the app's own code (src/app/keys.ts) and goes straight to the SDK. It is never printed or written.
// Run with `npm run eval:app -- <options>` (same options as `npm run eval`).
import { app } from "electron";
import path from "node:path";

// Before anything asks for a path: the app's name decides its folders.
app.setName("poe2-companion");
// Tests (npm run test:app) point this at a throwaway folder; otherwise it's the app's own.
app.setPath("userData", process.env.POE2C_USER_DATA ?? path.join(app.getPath("appData"), "poe2-companion"));
app.disableHardwareAcceleration();

const argv = process.argv.slice(2).filter((a) => a !== "--");
const root = process.env.POE2C_ROOT ?? path.resolve(path.dirname(process.argv[1] ?? "."), "..");

void app.whenReady().then(async () => {
  let code = 1;
  try {
    const { loadStoredKeys, keyFor, keyLoadError } = await import("../src/app/keys");
    const { undecryptableKeyMessage, privateCopies } = await import("../src/evals/savedKey");
    const { runCli } = await import("../src/evals/cli");
    if (!argv.includes("--fake") && !argv.includes("--help") && !argv.includes("--list") && !argv.includes("--dry-run")) await loadStoredKeys();
    code = await runCli(argv, {
      root,
      appVersion: app.getVersion(),
      keyFor: (provider) => {
        const key = keyFor(provider);
        const why = keyLoadError(provider);
        if (!key && why) throw new Error(undecryptableKeyMessage(provider, why, privateCopies(process.env.LOCALAPPDATA)));
        return key;
      },
      keyHelp: () => "Save one in the app's Settings (choose the model first), or set an environment variable.",
      print: (line) => console.log(line),
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
  }
  app.exit(code);
});
