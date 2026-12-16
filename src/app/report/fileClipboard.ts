import koffi from "koffi";
import { CF_HDROP, dropEffectBuffer, dropFilesBuffer } from "./dropFiles";

// Put a file on the clipboard as a real file copy, with Win32 calls (no PowerShell), so Discord, browsers and Explorer accept Ctrl+V.
// Small and isolated on purpose: the bytes come from dropFiles.ts (unit-tested); this file only does the calls.
// Never run from a test: `npx tsx scripts/copy-file-try.ts <file>` is for trying it by hand.

const user32 = koffi.load("user32.dll");
const kernel32 = koffi.load("kernel32.dll");
const OpenClipboard = user32.func("bool __stdcall OpenClipboard(void *owner)");
const CloseClipboard = user32.func("bool __stdcall CloseClipboard()");
const EmptyClipboard = user32.func("bool __stdcall EmptyClipboard()");
const SetClipboardData = user32.func("void * __stdcall SetClipboardData(uint32_t format, void *mem)");
const RegisterClipboardFormatW = user32.func("uint32_t __stdcall RegisterClipboardFormatW(str16 name)");
const GetClipboardSequenceNumber = user32.func("uint32_t __stdcall GetClipboardSequenceNumber()");
const GlobalAlloc = kernel32.func("void * __stdcall GlobalAlloc(uint32_t flags, size_t bytes)");
const GlobalLock = kernel32.func("void * __stdcall GlobalLock(void *mem)");
const GlobalUnlock = kernel32.func("bool __stdcall GlobalUnlock(void *mem)");
const GlobalFree = kernel32.func("void * __stdcall GlobalFree(void *mem)");
const RtlMoveMemory = kernel32.func("void __stdcall RtlMoveMemory(void *dest, const uint8_t *source, size_t length)");

const GMEM_MOVEABLE = 0x0002;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The clipboard changes every time anything is put on it; this number says whether it is still what we left. */
export const clipboardSequence = (): number => GetClipboardSequenceNumber() as number;

/** Global memory holding `data`, ready to hand to the clipboard. Undefined when it couldn't be made (nothing is leaked). */
function globalCopy(data: Buffer): unknown {
  const mem = GlobalAlloc(GMEM_MOVEABLE, data.length);
  if (!mem) return undefined;
  const at = GlobalLock(mem);
  if (!at) {
    GlobalFree(mem);
    return undefined;
  }
  try {
    RtlMoveMemory(at, data, data.length);
  } finally {
    GlobalUnlock(mem);
  }
  return mem;
}

/** Another program may hold the clipboard for a moment: try a few times. */
async function open(): Promise<boolean> {
  for (let i = 0; i < 6; i++) {
    if (OpenClipboard(null)) return true;
    await sleep(40);
  }
  return false;
}

/** Copy a file to the clipboard, as copying it in Explorer does. Returns whether it worked. Never throws. */
export async function copyFileToClipboard(file: string): Promise<boolean> {
  let files: unknown;
  let effect: unknown;
  try {
    files = globalCopy(dropFilesBuffer([file]));
    effect = globalCopy(dropEffectBuffer());
    if (!files || !effect || !(await open())) return false;
  } catch {
    if (files) GlobalFree(files);
    if (effect) GlobalFree(effect);
    return false;
  }
  let ok = false;
  try {
    if (EmptyClipboard()) {
      // After a successful SetClipboardData the clipboard owns the memory; only free what it didn't take.
      if (SetClipboardData(CF_HDROP, files)) files = undefined;
      else throw new Error("SetClipboardData failed");
      const format = RegisterClipboardFormatW("Preferred DropEffect");
      if (format && SetClipboardData(format, effect)) effect = undefined;
      ok = true;
    }
  } catch {
    ok = false;
  } finally {
    CloseClipboard();
    if (files) GlobalFree(files);
    if (effect) GlobalFree(effect);
  }
  return ok;
}
