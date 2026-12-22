import { app } from "electron";
import path from "node:path";
import { FilterSource } from "../engine/filter";
import { testGameFolder } from "./testPlatform";

// The game's settings folder (decision 0033): Documents\My Games\Path of Exile 2. Documents is asked of Windows, so a redirected one
// (OneDrive, another drive) is found. The app reads the filter files there when a question asks and never writes anything.

export const realGameFolder = (): string => path.join(app.getPath("documents"), "My Games", "Path of Exile 2");

/** The app test points this at a throwaway folder; with none set it finds nothing, so a test never reads the player's own files. */
export const filterSource = (simulated: boolean): FilterSource => new FilterSource(() => (simulated ? testGameFolder() : realGameFolder()));
