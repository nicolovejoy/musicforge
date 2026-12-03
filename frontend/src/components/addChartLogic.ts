export function validatePdfFile(file: Pick<File, 'size' | 'type' | 'name'>, maxBytes: number): { ok: true } | { ok: false; reason: string } {
  // Trust an explicit MIME type; only fall back to the filename extension
  // when the browser reports none (some file pickers/drag sources leave
  // `type` empty even for a real PDF).
  const isPdf = file.type ? file.type === 'application/pdf' : /\.pdf$/i.test(file.name);
  if (!isPdf) return { ok: false, reason: 'Choose a PDF file' };
  if (file.size > maxBytes) return { ok: false, reason: 'PDF must be 20 MB or smaller' };
  return { ok: true };
}
