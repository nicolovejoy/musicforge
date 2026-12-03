/**
 * #753: the shared print surface. Mount it through `usePrintSurface`, which
 * owns the object URLs, print() and the teardown; this component only lays
 * the content out and says when it has.
 *
 * `target: 'frame'` (the app's own Print, #775): the content is portalled
 * into a hidden same-origin iframe (`preparePrintFrame`), whose document is
 * the whole print, and `onReady` hands back that frame's window to print.
 * React renders the iframe after the content portal, so an unmount removes
 * the content from the frame before the frame itself.
 * `target: 'document'` (a print the browser started): portalled into <body>
 * beside #root, the only thing printed while `body.print-surface-open` is on
 * (index.css).
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  LANDSCAPE_PAGE_RULE,
  PRINT_FRAME_CLASS,
  PRINT_PAGE_RULE,
  PRINT_SURFACE_CLASS,
  preparePrintFrame,
  printSurfacePageClassName,
  type PrintFrame,
  type PrintSurfaceTarget,
} from './printSurfaceLogic';
import { PRINT_FRAME_SIDE_IN } from './printPageConstants';
import type { PrintPageImage } from './renderPdfPages';
import type { PrintOrientation } from '@/lib/songbookGeometry';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export type { PrintSurfaceTarget };

/**
 * On screen the frame is laid out but parked off-screen, never display:none,
 * which lays nothing out.
 *
 * It is a letter sheet's long side square (PRINT_FRAME_SIDE_IN): iPad Safari
 * paginates a frame only up to the frame's own width, so a landscape page
 * (10in wide; a landscape BarStock print's page images, #856) inside an
 * 8.5in frame printed as one sheet (2026-10-19). The frame holds either
 * orientation.
 */
const PRINT_FRAME_STYLE: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: -10000,
  width: `${PRINT_FRAME_SIDE_IN}in`,
  height: `${PRINT_FRAME_SIDE_IN}in`,
  border: 0,
  pointerEvents: 'none',
};

interface PrintSurfaceProps {
  children: ReactNode;
  target: PrintSurfaceTarget;
  /**
   * Called once, a frame after the content mounts (layout done), with the
   * surface root and the window that prints it. A frame that could not be
   * created is reported through `onError` instead.
   */
  onReady?: (root: HTMLDivElement, win: Window) => void;
  onError?: (err: unknown) => void;
}

export function PrintSurface({ children, target, onReady, onError }: PrintSurfaceProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  useEffect(() => { onReadyRef.current = onReady; onErrorRef.current = onError; }, [onReady, onError]);
  const [frame, setFrame] = useState<PrintFrame | null>(null);

  const frameRef = useCallback((el: HTMLIFrameElement | null) => {
    if (!el) return;
    try {
      setFrame(preparePrintFrame(el, document));
    } catch (err) {
      onErrorRef.current?.(err);
    }
  }, []);

  const win = target === 'frame' ? frame?.win ?? null : window;
  useEffect(() => {
    if (!win) return;
    const id = requestAnimationFrame(() => {
      if (rootRef.current) onReadyRef.current?.(rootRef.current, win);
    });
    return () => cancelAnimationFrame(id);
  }, [win]);

  if (target === 'frame') {
    return (
      <>
        {frame && createPortal(
          <div ref={rootRef} className={PRINT_SURFACE_CLASS} data-testid="print-surface">
            {children}
          </div>,
          frame.doc.body,
        )}
        {createPortal(
          <iframe
            ref={frameRef}
            className={PRINT_FRAME_CLASS}
            style={PRINT_FRAME_STYLE}
            title="Print"
            aria-hidden="true"
            tabIndex={-1}
          />,
          document.body,
        )}
      </>
    );
  }

  return createPortal(
    <div ref={rootRef} className={PRINT_SURFACE_CLASS} data-testid="print-surface" aria-hidden="true">
      {/* Scoped page rule: later in the document than index.css's @page, so
          it wins only while the surface is mounted. */}
      <style>{PRINT_PAGE_RULE}</style>
      {children}
    </div>,
    document.body,
  );
}

/**
 * One letter sheet per page image, the image contained in it.
 *
 * With no `orientation` (a PDF chart), a landscape page is contained on the
 * portrait sheet (scaled to fit its width): per-page `@page` orientation is
 * not portable enough to rely on. A BarStock print (#856) is one
 * orientation for the whole job, the way its sheet was laid out: landscape
 * adds the job's landscape page rule and landscape sheet boxes, so the
 * image fills the paper turned its way.
 *
 * `title`, when given, titles the document while the images are up: browsers
 * seed "Save as PDF"'s filename from it (#286). The BarStock print passes the
 * song's (its HTML sheet did this before #856).
 */
export function PrintImagePages({ pages, orientation, title }: {
  pages: readonly PrintPageImage[];
  orientation?: PrintOrientation;
  title?: string;
}) {
  useDocumentTitle(title);
  const className = printSurfacePageClassName(orientation);
  return (
    <>
      {orientation === 'landscape' && <style>{LANDSCAPE_PAGE_RULE}</style>}
      {pages.map(page => (
        <div key={page.url} className={className}>
          <img src={page.url} alt="" />
        </div>
      ))}
    </>
  );
}
