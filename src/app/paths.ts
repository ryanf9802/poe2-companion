import { app } from "electron";
import path from "node:path";
import { testUserDataDir } from "./testMode";

const appDir = app.getAppPath();

// The app test (scripts/app-test) runs the app against a throwaway profile, so it never touches the player's
// settings, key, history, gear or captures.
const testUserData = testUserDataDir();
if (testUserData) app.setPath("userData", testUserData);

/**
 * Where the app's files live (decision 0014).
 * Packaged: the app is read-only inside the install, so data and captures go to userData and the
 * release's seed data sits in resources/seed. Development: everything stays in the repo folder.
 */
export const paths = {
  /** The Documents folder, where Path of Building keeps builds (wherever Windows has moved it). The app test has its own. */
  documentsDir: testUserData ? path.join(testUserData, "Documents") : app.getPath("documents"),
  /** %APPDATA%, %PROGRAMDATA% and the temp folder, where Path of Building and its downloaded installer are. The app test has its own. */
  appDataDir: testUserData ? path.join(testUserData, "AppData") : app.getPath("appData"),
  programDataDir: testUserData ? path.join(testUserData, "ProgramData") : (process.env.ProgramData ?? "C:\\ProgramData"),
  tempDir: testUserData ? path.join(testUserData, "temp") : app.getPath("temp"),
  /** Bundled code and assets: `out/`, `assets/`. Readable in both modes. */
  appDir,
  /** Game data and wiki index, writable. */
  dataDir: app.isPackaged ? path.join(app.getPath("userData"), "data") : path.join(appDir, "data"),
  capturesDir: app.isPackaged || testUserData ? path.join(app.getPath("userData"), "captures") : path.join(appDir, "captures"),
  /** Seed data shipped with the installer; undefined in development. */
  seedDir: app.isPackaged ? path.join(process.resourcesPath, "seed") : undefined,
};
