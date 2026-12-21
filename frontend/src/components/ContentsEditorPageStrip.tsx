// The contents editor's page pictures: one page (`PageThumb`), and from 1024 px every page of the PDF as a strip
// beside the songs table (`PageStrip`). A picture does nothing when tapped. Only the pictures near the viewport hold a
// canvas, so a 400-page PDF holds a handful.
import { memo, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import copy from '@/content/manySongsPdf.json';
import { useNearViewport } from '@/hooks/useNearViewport';
import type { drawPageThumb, ThumbDoc } from '@/services/pdfPageThumb';
import { fill, thumbHeight, type EditorSong } from '@/utils/contentsEditorLogic';

const text = copy.editor;

export interface PageSize { widthPt: number; heightPt: number }

/** The strip's picture width; the pictures under a row are narrower, so three fit a 390 px phone. */
const STRIP_THUMB_WIDTH = 120;

interface PageThumbProps {
  doc: ThumbDoc;
  page: number;
  /** Page 1's size, taken until this page's own is known, so the layout is right before anything is drawn. */
  base: PageSize;
  width: number;
  /** The scrolling box the picture sits in. */
  rootRef: RefObject<HTMLElement | null>;
  /** A song starts on this page. */
  starts: boolean;
  drawThumb: typeof drawPageThumb;
}

export const PageThumb = memo(function PageThumb({ doc, page, base, width, rootRef, starts, drawThumb }: PageThumbProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const near = useNearViewport(boxRef, rootRef);
  const [size, setSize] = useState<PageSize | null>(null);
  const [failed, setFailed] = useState(false);
  const own = size ?? base;
  const height = thumbHeight(width, own.widthPt, own.heightPt);

  useEffect(() => {
    if (!near || size) return;
    let stale = false;
    doc.pageSize(page).then((s) => { if (!stale) setSize(s); }).catch(() => {});
    return () => { stale = true; };
  }, [near, size, doc, page]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!near || failed || !canvas) return;
    let stale = false;
    const draw = drawThumb(doc, page, canvas, width, Math.min(window.devicePixelRatio || 1, 2));
    draw.done.catch(() => { if (!stale) setFailed(true); });
    return () => {
      stale = true;
      draw.cancel();
      // Free the backing store now, not at garbage collection.
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [near, failed, doc, page, width, height, drawThumb]);

  return (
    <div ref={boxRef} data-page={page} className="space-y-1">
      <div
        data-thumb style={{ width, height }}
        className={`max-w-full overflow-hidden border-2 bg-surface ${starts ? 'border-accent' : 'border-line'}`}
      >
        {near && !failed && <canvas ref={canvasRef} className="block" />}
      </div>
      <p className={`text-sm ${starts ? 'font-medium' : 'text-ink-muted'}`}>{fill(text.pageLabel, { page })}</p>
      {failed && <p className="text-sm text-ink-muted">{text.pageFailed}</p>}
    </div>
  );
});

interface PageStripProps {
  doc: ThumbDoc;
  base: PageSize;
  numPages: number;
  /** Every song, left-out ones flagged, in page order. */
  songs: readonly (EditorSong & { leftOut?: true })[];
  drawThumb: typeof drawPageThumb;
}

/** Every page, with the titles of the songs that start on it. */
export function PageStrip({ doc, base, numPages, songs, drawThumb }: PageStripProps) {
  const stripRef = useRef<HTMLDivElement>(null);
  const startsOn = new Map<number, (EditorSong & { leftOut?: true })[]>();
  for (const song of songs) {
    const on = startsOn.get(song.first);
    if (on) on.push(song); else startsOn.set(song.first, [song]);
  }
  return (
    <div ref={stripRef} data-page-strip className="min-h-0 w-[44%] shrink-0 overflow-y-auto border-l-2 border-line">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2 p-2">
        {Array.from({ length: numPages }, (_, i) => i + 1).map((page) => {
          const here = startsOn.get(page) ?? [];
          return (
            <div key={page} className="min-w-0">
              <PageThumb
                doc={doc} page={page} base={base} width={STRIP_THUMB_WIDTH} rootRef={stripRef} starts={here.length > 0}
                drawThumb={drawThumb}
              />
              {here.map((song) => (
                <p key={song.key} className={`truncate text-sm ${song.leftOut ? 'text-ink-muted line-through' : ''}`}>
                  {song.title || text.titlePlaceholder}
                </p>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
