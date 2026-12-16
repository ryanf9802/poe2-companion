import { clipboardSequence, copyFileToClipboard } from "./fileClipboard";
import { makeReportClipboard } from "./reportClipboard";

/** The report on the real clipboard, and the memory that puts it back after an item copy (see reportClipboard.ts). */
export const reportClipboard = makeReportClipboard({ copyFile: copyFileToClipboard, sequence: clipboardSequence });
