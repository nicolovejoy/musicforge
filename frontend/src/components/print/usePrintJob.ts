/**
 * #862: one print job, the part both viewers' Print share (`usePdfPrint`,
 * `useBarstockPrint`). A job frees the last print's kept surface (#852),
 * draws its page images with `draw`, shows "Preparing…" meanwhile, prints
 * them from the shared surface (`usePrintSurface`) and marks the print watch
 * (printWatch.ts) on the way.
 *
 * - One job at a time: a run while one is in flight is ignored (`preparing`
 *   also disables the buttons).
 * - An abort (`abort()`, the caller unmounting) or an AbortError from the
 *   draw or from print() (a browser print taking the frame over, #777) ends
 *   the job silently. An aborted draw never reaches the surface; pages it
 *   returned anyway are revoked.
 * - Any other failure shows the failure toast (PRINT_COPY.failed).
 * - An abort while the frame is still decoding the images cancels that
 *   frame job too (`PrintJob.signal`, #867): the old song's print dialog
 *   never opens over the new one.
 * - "Preparing…" always clears when the job ends: an abort while print() is
 *   pending (the frame decoding the images) used to leave it up, and both
 *   Print controls disabled, until the viewer remounted.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { UsePrintSurface } from './usePrintSurface';
import type { PrintPageImage } from './renderPdfPages';
import { browserPrintWatch } from './printWatch';
import { PRINT_COPY, PRINT_ERROR_TOAST_MS, preparingPrintLabel, type PrintStatus } from './printSurfaceLogic';

/** Draws the job's page images; `onProgress(0, total)` first, then after each page. */
export type PrintDraw = (signal: AbortSignal, onProgress: (done: number, total: number) => void) => Promise<PrintPageImage[]>;

export interface UsePrintJob {
  /** Runs one job: `draw` its pages, then print `content(pages)`. Ignored while a job runs. */
  run: (draw: PrintDraw, content: (pages: readonly PrintPageImage[]) => ReactNode) => Promise<void>;
  /** Stops the job in flight, silently. */
  abort: () => void;
  /** True while a job runs. */
  preparing: boolean;
  /** What the viewer's toast shows, or null. */
  status: PrintStatus | null;
}

/** The error an aborted print job ends with (`name: 'AbortError'`); the BarStock drawing throws it too. */
export function abortError(): Error {
  const err = new Error('Print preparation was cancelled');
  err.name = 'AbortError';
  return err;
}

export function usePrintJob({ print, release }: Pick<UsePrintSurface, 'print' | 'release'>): UsePrintJob {
  const [status, setStatus] = useState<PrintStatus | null>(null);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
  }, []);

  const abort = useCallback(() => { abortRef.current?.abort(); }, []);

  const run = useCallback(async (draw: PrintDraw, content: (pages: readonly PrintPageImage[]) => ReactNode) => {
    if (busyRef.current) return;
    busyRef.current = true;
    // The print watch: one report naming the slow phase (printWatch.ts).
    const watch = browserPrintWatch();
    watch.begin();
    requestAnimationFrame(() => watch.mark('frame'));
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    // The last print's surface is kept past its afterprint (#852); free its
    // page images before drawing new ones, so two jobs are never held at once.
    release();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus({ kind: 'preparing', text: preparingPrintLabel(null) });
    try {
      const pages = await draw(controller.signal, (done, total) => {
        if (done === 0) watch.mark('doc', { pages: total }); else watch.mark('page', { n: done });
        setStatus({ kind: 'preparing', text: preparingPrintLabel(total) });
      });
      if (controller.signal.aborted) {
        for (const page of pages) URL.revokeObjectURL(page.url);
        throw abortError();
      }
      await print({
        content: content(pages),
        objectUrls: pages.map(p => p.url),
        onPhase: (phase, extra) => watch.mark(phase, extra),
        // #867: an abort while the frame decodes must keep its print() from running.
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        watch.mark('abort');
        return;
      }
      watch.mark('fail', { reason: err instanceof Error ? err.message || err.name : String(err) });
      console.error('Print preparation failed', err);
      setStatus({ kind: 'error', text: PRINT_COPY.failed });
      errorTimerRef.current = setTimeout(() => setStatus(null), PRINT_ERROR_TOAST_MS);
    } finally {
      // Whatever ended the job, it is no longer preparing (the error toast stays).
      setStatus(current => (current?.kind === 'preparing' ? null : current));
      busyRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [print, release]);

  return { run, abort, preparing: status?.kind === 'preparing', status };
}
