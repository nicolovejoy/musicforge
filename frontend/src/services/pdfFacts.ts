// What an uploaded PDF's bytes say about it: its page count and its hash.
// Both are read on the device; nothing here leaves it.
import * as pdfjs from 'pdfjs-dist';
import { sha256HexOfBlob } from '@/utils/bundleHash';

/** Pages by pdfjs (document only, no page drawn; measureCrop.ts's worker guard; destroy() after). Null on any failure. */
export async function countPdfPages(file: Blob): Promise<number | null> {
  try {
    if (!pdfjs.GlobalWorkerOptions.workerSrc) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    try {
      return doc.numPages;
    } finally {
      void doc.destroy();
    }
  } catch {
    return null;
  }
}

/** Never rejects: a failed hash or count is null. */
export async function readPdfFacts(
  file: Blob,
  deps: { countPages?: (b: Blob) => Promise<number | null> } = {},
): Promise<{ sha256: string | null; pages: number | null }> {
  const countPages = deps.countPages ?? countPdfPages;
  const [sha256, pages] = await Promise.all([
    sha256HexOfBlob(file).catch(() => null),
    countPages(file).catch(() => null),
  ]);
  return { sha256, pages };
}
