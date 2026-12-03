/**
 * #1094: what a copy button needs to say "Copied!" honestly. The word shows
 * only when the clipboard write resolved, for COPIED_MS, as Copy invite link
 * always did.
 */

/** How long "Copied!" stays up after a tap. */
export const COPIED_MS = 2000;

type ClipboardWrite = (text: string) => Promise<void> | void;

/**
 * Writes `text` and says whether it landed. A refused write (no permission,
 * an insecure page, no clipboard at all) is false, never a throw.
 */
export async function copyText(text: string, write: ClipboardWrite | undefined): Promise<boolean> {
  if (!write) return false;
  try {
    await write(text);
    return true;
  } catch {
    return false;
  }
}
