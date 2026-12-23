import copy from '@/content/pdfDetails.json';
import { guessFromFileName } from '@/utils/importGuessLogic';
import { sameBytesLine, titleHeldLine, type UploadHold } from '@/utils/duplicateBookLogic';

export function validatePdfFile(file: Pick<File, 'size' | 'type' | 'name'>, maxBytes: number): { ok: true } | { ok: false; reason: string } {
  // Trust an explicit MIME type; only fall back to the filename extension
  // when the browser reports none (some file pickers/drag sources leave
  // `type` empty even for a real PDF).
  const isPdf = file.type ? file.type === 'application/pdf' : /\.pdf$/i.test(file.name);
  if (!isPdf) return { ok: false, reason: 'Choose a PDF file' };
  if (file.size > maxBytes) return { ok: false, reason: 'PDF must be 20 MB or smaller' };
  return { ok: true };
}

/** How long a picked PDF holds Add while its read looks for an outline of many songs (plan call 13). After it, Add
 *  uploads the file as one chart, so a PDF that cannot be read is never stuck. */
export const OUTLINE_WAIT_MS = 5000;

/** Where the picked file's read stands: still running, settled (resolved or failed), or waited out (OUTLINE_WAIT_MS). */
export type FileReadState = 'pending' | 'settled' | 'waited';

/** Whether Add can be pressed: a file, a title, no upload running, the read no longer holding it, and the file not
 *  refused at the read (the same bytes as a PDF already held). */
export function canAddFile(s: { hasFile: boolean; title: string; busy: boolean; read: FileReadState; refused?: boolean }): boolean {
  return s.hasFile && s.title.trim().length > 0 && !s.busy && s.read !== 'pending' && !s.refused;
}

/** Whether a read that found many songs hands the file to the import list now: only while no upload runs (a failed
 *  upload settles and asks again; a successful one closes the dialog). */
export function handOffNow(s: { manySongs: boolean; busy: boolean }): boolean {
  return s.manySongs && !s.busy;
}

/** What the dialog does with a file once it is read (`hold` is `uploadHold` on the file's own title and hash): refuse
 *  it (the same bytes as a held PDF, even one that holds many songs), hand it to the import list (a PDF with many songs,
 *  a held title or a near match: its remove flow lives there), or keep the one-file dialog. While an upload runs nothing
 *  is decided here: the Add recheck and the store's refusal cover it. */
export type ReadAction = 'refuse' | 'handOff' | 'proceed';

export function readAction(s: { hold: UploadHold | null; manySongs: boolean; busy: boolean }): ReadAction {
  if (s.busy) return 'proceed';
  if (s.hold?.kind === 'sameBytes') return 'refuse';
  if (s.manySongs || s.hold) return 'handOff';
  return 'proceed';
}

/** The sentence shown when the read refuses the file: the same bytes only. */
export function readHoldLine(hold: UploadHold | null): string | null {
  return hold?.kind === 'sameBytes' ? sameBytesLine(hold.title) : null;
}

/** The recheck when Add is pressed, on the title as typed: the same bytes, or a held title, refuses; a typed near
 *  match is not checked (ruled 2026-12-22). */
export function addHoldLine(hold: UploadHold | null): string | null {
  if (!hold || hold.kind === 'looksLike') return null;
  return hold.kind === 'sameBytes' ? sameBytesLine(hold.title) : titleHeldLine(hold.book);
}

/** The file's own title, as the one-file dialog fills it in: what the read guessed, else the file name's. */
export function ownTitle(guessTitle: string | undefined, fileName: string): string {
  const read = guessTitle?.trim();
  return read ? read : guessFromFileName(fileName).title;
}

/** The error line for an upload that failed. An error that crossed `mutate` is matched by name. */
export function uploadFailureLine(e: unknown, typedTitle: string): string {
  const err = (typeof e === 'object' && e !== null ? e : {}) as { name?: string; title?: string };
  if (err.name === 'DuplicateBytesError') return sameBytesLine(err.title ?? '');
  // A title clash is always the same labels (findPdfClash), so a DuplicateTitleError always names them.
  if (err.name === 'DuplicateTitleError') return copy.import.duplicateSameLabels.replace('{title}', () => err.title ?? typedTitle.trim());
  return copy.import.uploadFailed;
}
