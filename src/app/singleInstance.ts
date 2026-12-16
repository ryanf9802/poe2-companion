import { app } from "electron";
import { testMode } from "./testMode";
import "./paths"; // sets the test profile's userData first: the lock is per userData folder

/**
 * One copy at a time (#94). The second start exits at once, and the copy that is already running opens its panel.
 * The lock depends on the userData folder, so the app test (its own throwaway folder) never meets an installed copy.
 * Development runs (`npm start`) take no lock: they share the installed app's userData folder, and would otherwise
 * either lock out the installed copy or be shut out by it.
 */
const wantsLock = app.isPackaged && !testMode();

if (wantsLock && !app.requestSingleInstanceLock()) app.exit(0);

let onSecond: (() => void) | undefined;
app.on("second-instance", () => onSecond?.());

/** What the running copy does when another start is attempted. */
export const onSecondStart = (cb: () => void): void => void (onSecond = cb);
