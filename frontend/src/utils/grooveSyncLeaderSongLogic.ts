// What a Groove Sync leader shares (#1073): the whole song state on screen,
// from one function per viewer. For a PDF, the page included, so the page and
// the page count always belong to the document they are written with.
import type { SharedSong } from '@/services/grooveSyncService';
import type { ChartRendition } from '@/types/chartRendition';
import type { ChartLayout } from '@/utils/chartLayout';
import { encodeSharedSong } from '@/types/renditionCodec';
import { pageForOrientation } from '@/components/pdfViewerLogic';

export interface PdfLeaderView {
  rendition: ChartRendition;
  source: 'standard' | 'pdf';
  wire: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'>;
  layout: ChartLayout | undefined;
  /** The 1-indexed left page on screen. */
  page: number;
  /** Pages of the document on screen; 0 while it loads, or when the count belongs to another document. */
  pageCount: number;
  /** Pages the leader would show with no panel docked (#660 ruling 4). */
  broadcastPages: number;
  /** One song of a PDF with many songs: its range in the whole PDF (`7-12`). `page` and `pageCount` stay those of
   *  the view, whose page 1 is the range's first page. */
  pages?: string;
}

/** What a PDF leader shares (#1073): the page pinned as today
 *  (pageForOrientation, 0-indexed); with no count yet, page 0 and no pageCount. */
export function pdfLeaderSong(v: PdfLeaderView): SharedSong {
  const currentPage = v.pageCount > 0 ? pageForOrientation(v.page, v.pageCount, v.broadcastPages) - 1 : 0;
  return encodeSharedSong(v.rendition, {
    source: v.source,
    currentPage,
    pageCount: v.pageCount,
    visiblePageCount: v.broadcastPages,
    ...v.wire,
    pages: v.pages,
    layout: v.layout,
  });
}

/** What a BarStock leader shares (#1073): page 0 and no pageCount, since a
 *  BarStock follower turns its own pages. `view` is 'chords' on the chords view
 *  of a chart (#1087), and absent otherwise. `formVersion` is the version whose form the chords view shows; it goes
 *  out only when it is not the copy's own (`wire.version`), so a follower reads the form on the leader's screen. */
export function barstockLeaderSong(
  rendition: ChartRendition,
  wire: Pick<SharedSong, 'chartId' | 'version' | 'userHeld'>,
  view?: 'chords',
  formVersion?: string,
): SharedSong {
  return encodeSharedSong(rendition, { source: 'barstock', currentPage: 0, pageCount: 0, ...wire, view, formVersion });
}
