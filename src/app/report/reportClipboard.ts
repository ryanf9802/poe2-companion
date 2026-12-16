// Keeps the report on the clipboard through the app's own item copy.
// The item copy saves the clipboard's text and writes it back afterwards; a file list isn't text, so it would be lost.
// This remembers the report we put there, notices (by the clipboard's change number) that it is still the last thing copied,
// and puts it back once the item copy is done. Pure: the clipboard calls are passed in, so it is tested with a simulated one.

export interface FileClipboardDeps {
  /** Put the file on the clipboard as a file copy. True when it worked. */
  copyFile(file: string): Promise<boolean>;
  /** The clipboard's change number. */
  sequence(): number;
}

export interface ReportClipboard {
  /** The report was copied (by the player's click). */
  copy(file: string): Promise<boolean>;
  /** Before the item copy: does the clipboard still hold our report? Pass the answer to `restore`. */
  holds(): string | undefined;
  /** After the item copy has put the clipboard back: copy the report again if it was there before. */
  restore(held: string | undefined): Promise<void>;
}

export function makeReportClipboard(deps: FileClipboardDeps): ReportClipboard {
  let file: string | undefined;
  let seq = -1;
  return {
    async copy(f) {
      const ok = await deps.copyFile(f);
      file = ok ? f : undefined;
      seq = ok ? deps.sequence() : -1;
      return ok;
    },
    holds: () => (file && deps.sequence() === seq ? file : undefined),
    async restore(held) {
      if (!held || held !== file) return;
      if (await deps.copyFile(held)) seq = deps.sequence();
      else file = undefined;
    },
  };
}
