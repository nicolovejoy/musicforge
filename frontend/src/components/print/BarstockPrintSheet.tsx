/**
 * What a BarStock Print puts in the print surface (#786, Nico 2026-10-19):
 * the sheet the paged viewer draws (`songbookLayout.tsx`), laid out fresh for
 * US Letter rather than the screen's pages scaled down. The paper turns the
 * window's way on a touch tablet and stays portrait on a PC
 * (`printOrientation`, ruled 2026-12-26), the viewer's type-size rules apply (the
 * fit ladder), and the reader's "Your view" settings carry over: barline style
 * and text size. One way to see a chart, on screen and on paper: the Modern
 * minimal print layout is gone (this reverses #772).
 *
 * Each page is the area inside the browser's 0.5in page margin
 * (`printGeometry`, PRINT_PAGE_RULE), never a full sheet: iPad Safari ignores
 * the `@page` margin and prints inside its own, and a full-sheet box spilled
 * onto a second sheet (#785). A landscape print adds its own `@page` size
 * rule, later in the document than the surface's, so it wins.
 *
 * It also titles the document after the song while it is mounted, since
 * browsers seed the "Save as PDF" filename from `document.title` (#286).
 */
import type { PrintChart } from '@/lib/printChartModel';
import { printGeometry, type PrintOrientation } from '@/lib/songbookGeometry';
import { barlinesShown, type BarlineStyle } from '@/lib/songbookBarlines';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { SongbookSheet, useSongbookLayout } from './songbookLayout';
import { LANDSCAPE_PAGE_RULE } from './printSurfaceLogic';
import './printLayouts.css';

export function BarstockPrintSheet({ chart, title, updatedAt, orientation, barlineStyle, textStep }: {
  chart: PrintChart;
  /**
   * The song title, for the document title. Left out by the hidden layout the
   * Print button draws its images from (#856): the printed images carry it.
   */
  title?: string;
  updatedAt?: string;
  orientation: PrintOrientation;
  barlineStyle: BarlineStyle;
  textStep: number;
}) {
  useDocumentTitle(title);
  const geometry = printGeometry(orientation);
  const { measurers, layout } = useSongbookLayout(chart, {
    geometry, textStep, showBarlines: barlinesShown(barlineStyle), updatedAt,
  });
  return (
    <>
      {orientation === 'landscape' && <style>{LANDSCAPE_PAGE_RULE}</style>}
      {measurers}
      {layout && layout.pages.map((_, pageIdx) => (
        <div className="print-page-wrap" key={pageIdx} style={{ width: geometry.pageWidth, height: geometry.pageHeight }}>
          <SongbookSheet
            className="print-page"
            chart={chart}
            layout={layout}
            pageIndex={pageIdx}
            geometry={geometry}
            barlineStyle={barlineStyle}
            updatedAt={updatedAt}
            style={{ width: geometry.pageWidth, height: geometry.pageHeight }}
          />
        </div>
      ))}
    </>
  );
}
