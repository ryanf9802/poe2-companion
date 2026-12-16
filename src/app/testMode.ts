import { app } from "electron";

/**
 * Is the app running under the app test? Only when POE2C_APP_TEST is set and the app is not packaged: an installed app never enters test mode,
 * whatever its environment says. This is the one place the variable is read. The release build also replaces it with `undefined` (scripts/build-app.mjs --release), so the variable can't be read at all in a shipped build. The simulated platform stays in the bundle: it is imported statically in several places.
 */
export const isTestMode = (env: { POE2C_APP_TEST?: string }, packaged: boolean): boolean => !packaged && !!env.POE2C_APP_TEST;

// Spelled out as `process.env.NAME` so the release build can replace each with `undefined`.
export const testMode = (): boolean => isTestMode({ POE2C_APP_TEST: process.env.POE2C_APP_TEST }, app.isPackaged);

/** The throwaway userData folder of the app test, in test mode only. */
export const testUserDataDir = (): string | undefined => (testMode() ? process.env.POE2C_USER_DATA : undefined);
