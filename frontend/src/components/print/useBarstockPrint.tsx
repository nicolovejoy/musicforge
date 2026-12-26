/**
 * #753: the BarStock viewer's Print, end to end. No preview screen, no new
 * tab. The viewer wires `handlePrint` to its toolbar button and ⋯ row and
 * renders `status` (its toast) and `surface`.
 *
 * #856: the Print button prints page images, down the PDF chart's path.
 * iPad Safari decides the layout, scale and orientation of printed HTML
 * itself, and every HTML print fix since #753 moved the failure elsewhere
 * (small, cut, or blank); it cannot reflow an image. So one tap:
 *
 * 1. lays out the sheet the paged viewer draws for letter paper
 *    (`BarstockPrintSheet`, #786: the window's orientation, the reader's Your
 *    view barlines and text size) in a hidden host in the top document,
 *    parked off-screen at the page size, and waits for its pages to land
 *    (`useSongbookLayout` measures first, then renders the pages) and a
 *    frame more;
 * 2. draws each page to a PNG at PRINT_DPI (`rasterizeElements`);
 * 3. removes the host and prints the PNGs from the shared print surface
 *    (`PrintImagePages`, on paper turned the sheet's way).
 *
 * The job itself (one at a time, "Preparing…", the failure toast, the print
 * watch) is the runner both viewers share (`usePrintJob`, #862). Closing the
 * viewer, or moving it to another song, aborts it silently. There is no
 * fallback to the HTML print (one path, the #856 ruling).
 *
 * The printed surface lives until the next Print or the viewer closing,
 * past its afterprint (#852; `usePrintSurface`).
 *
 * A print the browser starts itself (Cmd+P, the browser menu) still prints
 * the HTML sheet: on `beforeprint`, with no surface up, the layout is
 * mounted synchronously and torn down on afterprint. Images cannot be drawn
 * inside beforeprint. One that comes while the Print button's images are
 * being drawn takes over, as it took over a frame still preparing (#777):
 * the drawing stops and that job never prints.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PrintChart } from '@/lib/printChartModel';
import type { BarlineStyle } from '@/lib/songbookBarlines';
import { printGeometry, printOrientation, type PrintOrientation } from '@/lib/songbookGeometry';
import { usePrintSurface } from './usePrintSurface';
import { abortError, usePrintJob } from './usePrintJob';
import { BarstockPrintSheet } from './BarstockPrintSheet';
import { PrintImagePages } from './PrintSurface';
import { browserPrintWatch } from './printWatch';
import { rasterizeElements } from './rasterizeSheet';
import { settledWithin } from './barstockPrintLogic';
import { PRINT_DPI, type PrintStatus } from './printSurfaceLogic';

/** Class of the hidden host the Print button lays the sheet out in before drawing it. */
export const PRINT_RASTER_HOST_CLASS = 'print-raster-host';

/** The longest the drawing waits on `document.fonts.ready` (WebKit has stalled on the app's web font, #856). */
const FONTS_WAIT_MS = 3000;
/** The longest the hidden sheet may take to lay out before the print is called failed. */
const LAYOUT_WAIT_MS = 15000;

export interface UseBarstockPrint {
  handlePrint: () => void;
  /** True while the pages are being laid out and drawn. */
  preparing: boolean;
  /** What the viewer's toast shows, or null. */
  status: PrintStatus | null;
  /** Render in the viewer's tree; portals to <body>. */
  surface: ReactNode;
}

function nextFrame(): Promise<void> {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

/**
 * The host's `.print-page` sheets once the layout has rendered them, a frame
 * after they appear (so their final style has applied). `useSongbookLayout`
 * mounts its hidden measuring passes first and renders the pages only once
 * it has measured, so the host is watched until they are there.
 */
function laidOutSheets(host: HTMLElement, signal: AbortSignal): Promise<HTMLElement[]> {
  return new Promise<HTMLElement[]>((resolve, reject) => {
    const sheets = () => Array.from(host.querySelectorAll<HTMLElement>('.print-page'));
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const check = () => {
      if (sheets().length === 0) return;
      finish(() => {
        void nextFrame().then(() => (signal.aborted ? reject(abortError()) : resolve(sheets())));
      });
    };
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => finish(() => reject(new Error('The print sheet did not lay out'))), LAYOUT_WAIT_MS);
    signal.addEventListener('abort', onAbort);
    observer.observe(host, { childList: true, subtree: true });
    check();
  });
}

export function useBarstockPrint({ chart, title, updatedAt, barlineStyle = 'full', textStep = 0, phone = false }: {
  chart: PrintChart;
  title: string;
  updatedAt?: string;
  /** The reader's "Your view" barline style; it carries into the print (#786). */
  barlineStyle?: BarlineStyle;
  /** The reader's "Your view" text size step; it carries into the print (#786). */
  textStep?: number;
  /** The viewer is in its phone layout: the print is portrait whatever the window or pointer (#786). */
  phone?: boolean;
}): UseBarstockPrint {
  const { surface, print, release, adoptBrowserPrint } = usePrintSurface();
  const { run, abort, preparing, status } = usePrintJob({ print, release });
  /** The hidden layout the Print button draws from, while it is drawn. */
  const [host, setHost] = useState<{ el: HTMLDivElement; content: ReactNode } | null>(null);
  /** True from the tap until print() is called: a browser print then takes over. */
  const drawingRef = useRef(false);

  // The paper turns the window's way on a touch tablet only; a PC prints
  // portrait. Read when the print starts (#786, ruled 2026-12-26).
  // `withTitle`: the browser-started print's sheet titles the document; the
  // hidden host's does not (the printed images do, PrintImagePages' title).
  const sheet = useCallback(
    (orientation: PrintOrientation, withTitle: boolean) => (
      <BarstockPrintSheet
        chart={chart}
        title={withTitle ? title : undefined}
        updatedAt={updatedAt}
        orientation={orientation}
        barlineStyle={barlineStyle}
        textStep={textStep}
      />
    ),
    [chart, title, updatedAt, barlineStyle, textStep],
  );
  // No `matchMedia` (an old browser, jsdom) counts as a PC: portrait.
  const orientationNow = useCallback(
    () => printOrientation(
      window.innerWidth,
      window.innerHeight,
      phone,
      window.matchMedia?.('(pointer: coarse)').matches ?? false,
    ),
    [phone],
  );

  useEffect(() => {
    const onBeforePrint = () => {
      // A takeover of the app's own frame job is a finding (printWatch.ts).
      // Over a kept printed frame it is the watch's late row (#856); an adopt
      // that kept nothing is a print of its own and never reaches a finished job.
      const adopted = adoptBrowserPrint(sheet(orientationNow(), true));
      if (!adopted) return;
      browserPrintWatch().mark('adopted', { overKeptFrame: adopted === 'kept' });
      // The browser is printing the top document: the images being drawn
      // would replace its sheet when they reached print(), so they stop.
      if (drawingRef.current) abort();
    };
    window.addEventListener('beforeprint', onBeforePrint);
    return () => window.removeEventListener('beforeprint', onBeforePrint);
  }, [adoptBrowserPrint, sheet, orientationNow, abort]);

  // Another song in the same viewer: the drawing in flight is the old one's
  // (its hidden host lays out the old chart), so stop it, as usePdfPrint does.
  useEffect(() => abort, [chart, title, abort]);

  const handlePrint = useCallback(() => {
    const orientation = orientationNow();
    void run(
      async (signal, onProgress) => {
        drawingRef.current = true;
        const geometry = printGeometry(orientation);
        // Parked off-screen at the page size, laid out (a display:none host
        // measures as zero), inert, and outside a browser print (index.css
        // hides every body child but the surface).
        const el = document.createElement('div');
        el.className = PRINT_RASTER_HOST_CLASS;
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = `position:fixed;top:0;left:-10000px;width:${geometry.pageWidth}px;height:${geometry.pageHeight}px;pointer-events:none;`;
        document.body.appendChild(el);
        setHost({ el, content: sheet(orientation, false) });
        try {
          const sheets = await laidOutSheets(el, signal);
          await settledWithin(document.fonts?.ready, FONTS_WAIT_MS);
          if (signal.aborted) throw abortError();
          return await rasterizeElements(sheets, { dpi: PRINT_DPI, signal, onProgress });
        } finally {
          // Drawn or stopped: the layout has done its job and is not kept through the print.
          setHost(current => (current?.el === el ? null : current));
          el.remove();
          drawingRef.current = false;
        }
      },
      pages => <PrintImagePages pages={pages} orientation={orientation} title={title} />,
    );
  }, [run, sheet, orientationNow, title]);

  return {
    handlePrint,
    preparing,
    status,
    surface: (
      <>
        {surface}
        {host && createPortal(host.content, host.el)}
      </>
    ),
  };
}
