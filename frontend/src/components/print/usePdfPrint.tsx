/**
 * #753: the PDF viewer's Print, end to end. Draws the chart's pages at
 * 200 dpi (`renderPdfPages`) and prints them through the shared job runner
 * (`usePrintJob`: one job at a time, the "Preparing…" status, the failure
 * toast). The viewer wires `handlePrint` to its toolbar button and ⋯ row,
 * passes react-pdf's loaded document to `setDocument`, and renders `status`
 * and `surface`.
 *
 * - The pages come from the document the viewer already loaded, so a
 *   presigned S3 URL that expired during a long play still prints; the URL
 *   is loaded only when no document is held.
 * - Closing the viewer, or moving to another chart, aborts the drawing; an
 *   aborted job never reaches the print surface and shows no error.
 */
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { usePrintSurface } from './usePrintSurface';
import { usePrintJob } from './usePrintJob';
import { PrintImagePages } from './PrintSurface';
import { renderPdfPages, type PdfPrintSource } from './renderPdfPages';
import { PRINT_DPI, type PrintStatus } from './printSurfaceLogic';
import type { PageRange } from '@/types/chartRef';

/** The PDF viewer's print status: the shared shape (BarStock's Print shows the same, #856). */
export type PdfPrintStatus = PrintStatus;

export interface UsePdfPrint {
  handlePrint: () => void;
  /** True while the pages are being drawn. */
  preparing: boolean;
  /** What the viewer's toast shows, or null. */
  status: PdfPrintStatus | null;
  /** Render in the viewer's tree; portals to <body>. */
  surface: ReactNode;
  /** react-pdf's loaded document for `pdfUrl` (onLoadSuccess), or null on a load error. */
  setDocument: (doc: PDFDocumentProxy | null) => void;
}

/** `pageRange`: one song of a PDF with many songs prints only its own pages. */
export function usePdfPrint(pdfUrl: string, pageRange?: PageRange): UsePdfPrint {
  const { surface, print, release } = usePrintSurface();
  const { run, abort, preparing, status } = usePrintJob({ print, release });
  /** The viewer's document, tagged with the URL it was loaded from. */
  const docRef = useRef<{ url: string; doc: PDFDocumentProxy } | null>(null);
  const pdfUrlRef = useRef(pdfUrl);
  // Read at the tap, like the URL.
  const pageRangeRef = useRef(pageRange);
  useEffect(() => { pageRangeRef.current = pageRange; }, [pageRange]);

  // A new chart: the drawing in flight belongs to the old one (whose document
  // react-pdf is about to destroy), so stop it.
  useEffect(() => {
    pdfUrlRef.current = pdfUrl;
    return abort;
  }, [pdfUrl, abort]);

  const setDocument = useCallback((doc: PDFDocumentProxy | null) => {
    docRef.current = doc ? { url: pdfUrlRef.current, doc } : null;
  }, []);

  const handlePrint = useCallback(() => {
    void run(
      (signal, onProgress) => {
        // Read at the tap: the runner calls draw before its first await.
        const url = pdfUrlRef.current;
        const held = docRef.current?.url === url ? docRef.current.doc : null;
        const source: PdfPrintSource = held ? { doc: held } : { url };
        return renderPdfPages(source, { dpi: PRINT_DPI, signal, onProgress, pageRange: pageRangeRef.current });
      },
      pages => <PrintImagePages pages={pages} />,
    );
  }, [run]);

  return { handlePrint, preparing, status, surface, setDocument };
}
