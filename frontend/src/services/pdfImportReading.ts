// Reads one PDF on the device for import: its page count, Title and Author, and page 1's text runs.
// Nothing here leaves the device. pdfjs is loaded on first use, so code that never reads a file never loads it.
import { sha256HexOfBlob } from '@/utils/bundleHash';
import type { PdfInfo } from '@/utils/importGuessLogic';
import type { FirstPageText, PageTextItem } from '@/utils/pageTextGuessLogic';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';

export interface PdfReading {
  pages: number | null;
  info: PdfInfo;
  firstPage: FirstPageText | null;
  /** Hex SHA-256 of the file's bytes; null when it cannot be computed. */
  sha256: string | null;
  /** The PDF's bookmarks, pages resolved; null when it has none or they could not be read. */
  outline: OutlineNode[] | null;
}

/** One bookmark as pdfjs hands it over: `dest` is a named destination, an explicit one, or null. */
export interface RawOutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items: RawOutlineItem[];
}

export interface ImportPdfPage {
  view: number[];
  getTextContent(): Promise<{ items: unknown[] }>;
}
export interface ImportPdfDoc {
  numPages: number;
  getMetadata(): Promise<{ info: unknown }>;
  getPage(n: number): Promise<ImportPdfPage>;
  getOutline?(): Promise<RawOutlineItem[] | null>;
  getDestination?(id: string): Promise<unknown[] | null>;
  getPageIndex?(ref: unknown): Promise<number>;
}
export type ImportGetDocument = (src: { data: Uint8Array }) => {
  promise: Promise<ImportPdfDoc>;
  destroy(): Promise<void>;
};

const DEFAULT_TIMEOUT_MS = 15000;
/** An outline is read to this many nodes; the rest are left out. */
const MAX_OUTLINE_NODES = 2000;

async function defaultGetDocument(): Promise<ImportGetDocument> {
  const pdfjs = await import('pdfjs-dist');
  // measureCrop.ts's worker guard: set the worker only when unset.
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  }
  return pdfjs.getDocument as unknown as ImportGetDocument;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function infoOf(raw: unknown): PdfInfo {
  const record = (raw ?? {}) as Record<string, unknown>;
  const info: PdfInfo = {};
  const title = nonEmptyString(record.Title);
  const author = nonEmptyString(record.Author);
  if (title !== undefined) info.title = title;
  if (author !== undefined) info.author = author;
  return info;
}

function textItemsOf(rawItems: readonly unknown[], view: readonly number[]): PageTextItem[] {
  const items: PageTextItem[] = [];
  for (const raw of rawItems) {
    const item = raw as { str?: unknown; transform?: number[]; width?: number; height?: number; fontName?: string };
    if (typeof item.str !== 'string') continue;
    const t = item.transform ?? [0, 0, 0, 0, 0, 0];
    items.push({
      str: item.str,
      x: t[4] - view[0],
      top: view[3] - t[5],
      size: Math.hypot(t[2], t[3]) || item.height || 0,
      width: item.width ?? 0,
      font: item.fontName ?? '',
    });
  }
  return items;
}

/** One page's text runs and size, as the guessers take them. Rejects when the page's text cannot be read. */
export async function pageTextOf(page: ImportPdfPage): Promise<FirstPageText> {
  const view = page.view;
  const content = await page.getTextContent();
  return { width: view[2] - view[0], height: view[3] - view[1], items: textItemsOf(content.items, view) };
}

async function readPage(doc: ImportPdfDoc): Promise<FirstPageText | null> {
  try {
    return await pageTextOf(await doc.getPage(1));
  } catch {
    return null;
  }
}

/** The 1-based page a destination points at; null when it cannot be resolved. Never rejects. */
async function pageOfDestination(doc: ImportPdfDoc, dest: unknown): Promise<number | null> {
  try {
    let explicit: unknown = dest;
    if (typeof dest === 'string') explicit = doc.getDestination ? await doc.getDestination(dest) : null;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const target: unknown = explicit[0];
    if (typeof target === 'number') return Number.isInteger(target) && target >= 0 ? target + 1 : null;
    if (target === null || typeof target !== 'object' || !doc.getPageIndex) return null;
    const index = await doc.getPageIndex(target);
    return Number.isInteger(index) && index >= 0 ? index + 1 : null;
  } catch {
    return null;
  }
}

/** The bookmarks of a document, pages resolved, at most MAX_OUTLINE_NODES of them in outline order. Never rejects:
 *  a document without the methods, with no bookmarks or whose outline cannot be read gives null. */
async function readOutline(doc: ImportPdfDoc): Promise<OutlineNode[] | null> {
  if (!doc.getOutline || !doc.getDestination || !doc.getPageIndex) return null;
  try {
    const raw = await doc.getOutline();
    if (!raw || raw.length === 0) return null;
    let budget = MAX_OUTLINE_NODES;
    const convert = async (items: readonly RawOutlineItem[]): Promise<OutlineNode[]> => {
      const nodes: OutlineNode[] = [];
      for (const item of items) {
        if (budget <= 0) break;
        budget -= 1;
        const page = await pageOfDestination(doc, item.dest);
        const children = await convert(item.items ?? []);
        nodes.push({ title: typeof item.title === 'string' ? item.title : '', page, children });
      }
      return nodes;
    };
    const nodes = await convert(raw);
    return nodes.length > 0 ? nodes : null;
  } catch {
    return null;
  }
}

/** Page count, Title and Author, page 1's text runs and the outline. Never rejects: what cannot be read is null or empty. The
 *  whole read, loading pdfjs included, has `timeoutMs`; past it the file counts as unreadable, keeping its page count
 *  when that was read, and its hash when that is ready. The document is destroyed, never waited on. */
export async function readPdfForImport(
  file: Blob,
  deps: { getDocument?: ImportGetDocument; loadGetDocument?: () => Promise<ImportGetDocument>; timeoutMs?: number } = {},
): Promise<PdfReading> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timedOut'>((resolve) => {
    timer = setTimeout(() => resolve('timedOut'), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  });
  // The hash as far as it got: undefined while it runs.
  let hashed: string | null | undefined;
  const sha256 = sha256HexOfBlob(file).then(
    (hex) => (hashed = hex),
    () => (hashed = null),
  );
  let pages: number | null = null;
  // Set together once page 1 is read, so a timeout in the outline read keeps both.
  let readInfo: PdfInfo = {};
  let readFirstPage: FirstPageText | null = null;
  let task: ReturnType<ImportGetDocument> | null = null;
  let over = false;

  const body = async (): Promise<PdfReading> => {
    try {
      const getDocument = deps.getDocument ?? (await (deps.loadGetDocument ?? defaultGetDocument)());
      const data = new Uint8Array(await file.arrayBuffer());
      if (over) throw new Error('timed out'); // never open a document no one will destroy
      task = getDocument({ data });
      const doc = await task.promise;
      pages = doc.numPages;
      const info = await doc.getMetadata().then(
        (meta) => infoOf(meta.info),
        () => ({}) as PdfInfo,
      );
      const firstPage = await readPage(doc);
      readInfo = info;
      readFirstPage = firstPage;
      const outline = await readOutline(doc);
      return { pages, info, firstPage, sha256: await sha256, outline };
    } catch {
      return { pages: null, info: {}, firstPage: null, sha256: await sha256, outline: null };
    }
  };

  const result = await Promise.race([body(), timedOut]);
  over = true;
  if (timer !== undefined) clearTimeout(timer);
  const opened = task as ReturnType<ImportGetDocument> | null;
  if (opened) void opened.destroy().catch(() => undefined);
  if (result !== 'timedOut') return result;
  return { pages, info: readInfo, firstPage: readFirstPage, sha256: hashed ?? null, outline: null };
}
