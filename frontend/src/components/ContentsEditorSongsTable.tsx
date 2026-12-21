// The contents editor's songs table: the column heads and one row per song, windowed so a 246-song PDF mounts the rows
// near the screen and a gap of the right height for the rest (windowRows). The scrolling box is the body's.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import copy from '@/content/manySongsPdf.json';
import type { drawPageThumb, ThumbDoc } from '@/services/pdfPageThumb';
import type { SongStartsSource } from '@/services/pdfSongStartsReading';
import { windowRows, type EditorNote, type EditorSong, type SongMark } from '@/utils/contentsEditorLogic';
import type { PageSize } from './ContentsEditorPageStrip';
import { ROW_COLUMNS_NARROW, ROW_COLUMNS_WIDE, SongRow, type SongRowHandlers } from './ContentsEditorSongRow';

/** A row's height before it is measured: one line of 44 px fields, its padding and border. */
const ROW_ESTIMATE = 61;
/** How far past the screen rows stay mounted, each way. */
const OVERSCAN = 800;
/** Rows mounted before the table has a height (the first paint; a test DOM). */
const FIRST_ROWS = 40;

export interface TableRow { mark: SongMark; song: EditorSong; leftOut: boolean }

interface SongsTableProps {
  rows: readonly TableRow[];
  notes: ReadonlyMap<string, readonly EditorNote[]>;
  guessFrom: SongStartsSource;
  openKey: string | null;
  draft: { key: string; text: string } | null;
  /** The pages a song starts on, for "A song starts here" under the pages a row shows. */
  startPages: ReadonlySet<number>;
  /** Rows mounted wherever they are: the one with the focus, the one about to take it. */
  pinned: readonly string[];
  numPages: number;
  busy: boolean;
  wide: boolean;
  doc: ThumbDoc;
  base: PageSize;
  drawThumb: typeof drawPageThumb;
  scrollRef: RefObject<HTMLDivElement | null>;
  on: SongRowHandlers;
}

export function SongsTable({
  rows, notes, guessFrom, openKey, draft, startPages, pinned, numPages, busy, wide, doc, base, drawThumb, scrollRef, on,
}: SongsTableProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const read = () => {
      const top = scroller.scrollTop - (listRef.current?.offsetTop ?? 0);
      const height = scroller.clientHeight;
      setView((was) => (was.top === top && was.height === height ? was : { top, height }));
    };
    read();
    scroller.addEventListener('scroll', read, { passive: true });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    resize?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', read);
      resize?.disconnect();
    };
  }, [scrollRef]);

  const observer = useMemo(() => (typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
    setHeights((was) => {
      let next: Map<string, number> | null = null;
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        const key = row.dataset.songKey;
        const height = row.offsetHeight;
        if (!key || height <= 0 || (next ?? was).get(key) === height) continue;
        next ??= new Map(was);
        next.set(key, height);
      }
      return next ?? was;
    });
  })), []);
  useEffect(() => () => observer?.disconnect(), [observer]);
  const observe = useCallback((row: HTMLElement) => {
    if (!observer) return () => {};
    observer.observe(row);
    return () => observer.unobserve(row);
  }, [observer]);

  const pieces = useMemo(() => {
    const rowHeights = rows.map((r) => heights.get(r.mark.key) ?? ROW_ESTIMATE);
    const pinnedAt = pinned.map((key) => rows.findIndex((r) => r.mark.key === key));
    return windowRows(rowHeights, view, OVERSCAN, FIRST_ROWS, pinnedAt);
  }, [rows, view, pinned, heights]);

  return (
    <>
      <div
        className={`${wide ? ROW_COLUMNS_WIDE : ROW_COLUMNS_NARROW} sticky top-0 z-10 border-b-2 border-line bg-panel px-3 py-1 text-xs text-ink-muted`}
        aria-hidden="true"
      >
        <span>{copy.entryColumns.title}</span>
        <span className="text-center">{copy.entryColumns.first}</span>
        <span className="text-center">{copy.entryColumns.last}</span>
        {wide && <span />}
        <span />
        <span />
      </div>
      <ul ref={listRef}>
        {pieces.map((piece) => {
          if (piece.kind === 'gap') return <li key={`gap-${piece.from}`} role="none" aria-hidden="true" style={{ height: piece.height }} />;
          const { mark, song, leftOut } = rows[piece.index];
          return (
            <SongRow
              key={mark.key} mark={mark} song={song} leftOut={leftOut} notes={notes.get(mark.key)} guessFrom={guessFrom}
              open={openKey === mark.key} draft={draft?.key === mark.key ? draft.text : null}
              startPages={openKey === mark.key ? startPages : undefined} numPages={numPages}
              busy={busy} wide={wide} doc={doc} base={base} drawThumb={drawThumb} scrollRef={scrollRef} observe={observe} on={on}
            />
          );
        })}
      </ul>
    </>
  );
}
