import { app } from "electron";
import path from "node:path";

const appDir = app.getAppPath();

// The app test (scripts/app-test) runs the app against a throwaway profile, so it never touches the player's
// settings, key, history, gear or captures.
const testUserData = process.env.POE2C_USER_DATA;
if (testUserData) app.setPath("userData", testUserData);

/**
 * Where the app's files live (decision 0014).
 * Packaged: the app is read-only inside the install, so data and captures go to userData and the
 * release's seed data sits in resources/seed. Development: everything stays in the repo folder.
 */
export const paths = {
  /** Bundled code and assets: `out/`, `assets/`. Readable in both modes. */
  appDir,
  /** Game data and wiki index, writable. */
  dataDir: app.isPackaged ? path.join(app.getPath("userData"), "data") : path.join(appDir, "data"),
  capturesDir: app.isPackaged || testUserData ? path.join(app.getPath("userData"), "captures") : path.join(appDir, "captures"),
  /** Seed data shipped with the installer; undefined in development. */
  seedDir: app.isPackaged ? path.join(process.resourcesPath, "seed") : undefined,
};
