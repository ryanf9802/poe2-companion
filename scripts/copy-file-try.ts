// By hand only, with the owner's consent: puts one file on the REAL clipboard as a file copy (CF_HDROP), as Explorer does,
// so you can press Ctrl+V in Explorer, Discord or a browser and see it pasted. It replaces whatever is on the clipboard now.
//   npx tsx scripts/copy-file-try.ts <file>
// Tests and the app test never run this.
import { existsSync } from "node:fs";
import path from "node:path";
import { copyFileToClipboard, clipboardSequence } from "../src/app/report/fileClipboard";

const file = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
if (!file || !existsSync(file)) {
  console.error("Usage: npx tsx scripts/copy-file-try.ts <existing file>");
  process.exit(2);
}
const before = clipboardSequence();
const ok = await copyFileToClipboard(file);
console.log(ok ? `Copied ${file}. Clipboard change number ${before} -> ${clipboardSequence()}. Try Ctrl+V in Explorer or Discord.` : "Copying failed (the clipboard may be held by another program).");
process.exit(ok ? 0 : 1);
