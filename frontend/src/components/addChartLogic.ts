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

/** Whether Add can be pressed: a file, a title, no upload running, and the read no longer holding it. */
export function canAddFile(s: { hasFile: boolean; title: string; busy: boolean; read: FileReadState }): boolean {
  return s.hasFile && s.title.trim().length > 0 && !s.busy && s.read !== 'pending';
}

/** Whether a read that found many songs hands the file to the import list now: only while no upload runs (a failed
 *  upload settles and asks again; a successful one closes the dialog). */
export function handOffNow(s: { manySongs: boolean; busy: boolean }): boolean {
  return s.manySongs && !s.busy;
}
