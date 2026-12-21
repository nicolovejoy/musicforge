// One song of the contents editor's table: its title, the page it starts on, the page it ends on, a button that shows
// three pages around its start, and Remove. A thin shell: the body decides what each change does.
import { memo, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import copy from '@/content/manySongsPdf.json';
import type { drawPageThumb, ThumbDoc } from '@/services/pdfPageThumb';
import type { SongStartsSource } from '@/services/pdfSongStartsReading';
import { contextPages, draftPage, fill, type EditorNote, type EditorSong, type SongMark } from '@/utils/contentsEditorLogic';
import { PageThumb, StartHereButton, type PageSize } from './ContentsEditorPageStrip';

const text = copy.editor;

export const BUTTON = 'min-h-11 min-w-11 px-3 border-2 border-line text-ink-strong disabled:opacity-50';
export const INPUT = 'min-h-11 w-full px-3 bg-surface border-2 border-line text-ink-strong rounded-none disabled:opacity-50';
/** Title, From page, To page, Pages, Remove; from 1024 px the Guess tag has a column before Pages. The column heads
 *  use the same grid. */
export const ROW_COLUMNS_NARROW = 'grid grid-cols-[minmax(0,1fr)_3.5rem_2rem_2.75rem_2.75rem] items-center gap-2';
/** At 1024 px the narrower fixed columns leave the title room for about 24 characters; from 1280 px they widen. */
export const ROW_COLUMNS_WIDE = 'grid grid-cols-[minmax(0,1fr)_4rem_3.5rem_3.5rem_4.5rem_2.75rem] xl:grid-cols-[minmax(0,1fr)_5rem_4rem_4rem_5rem_2.75rem] items-center gap-2';
/** Three of these and two gaps fit a 390 px phone. */
const ROW_THUMB_WIDTH = 104;

/** Which control of a row to put the focus in. */
export type RowField = 'title' | 'page' | 'pages' | 'remove' | 'earlier' | 'later';

export interface SongRowHandlers {
  setTitle: (key: string, title: string) => void;
  typePage: (key: string, value: string) => void;
  /** The page box was left (`enter` false; `to` is where the focus went) or Enter was pressed. */
  commitPage: (key: string, enter: boolean, to: Element | null) => void;
  stepPage: (key: string, delta: -1 | 1) => void;
  togglePages: (key: string) => void;
  remove: (key: string) => void;
  focusIn: (key: string) => void;
  /** Its title or page box took the focus: the strip shows its page. */
  follow: (key: string) => void;
  /** "A song starts here" under a page with no start. */
  startHere: (page: number) => void;
  focusOut: (key: string) => void;
}

interface SongRowProps {
  mark: SongMark;
  song: EditorSong;
  leftOut: boolean;
  notes: readonly EditorNote[] | undefined;
  guessFrom: SongStartsSource;
  /** Its pages are shown under it. */
  open: boolean;
  /** What is typed in its page box and not committed; null shows its page. */
  draft: string | null;
  /** The pages a song starts on; given only while its pages are shown. */
  startPages?: ReadonlySet<number>;
  numPages: number;
  busy: boolean;
  wide: boolean;
  doc: ThumbDoc;
  base: PageSize;
  drawThumb: typeof drawPageThumb;
  scrollRef: RefObject<HTMLElement | null>;
  /** Watches the row's height, for the windowing; returns the unwatch. */
  observe: (row: HTMLElement) => () => void;
  on: SongRowHandlers;
}

export const SongRow = memo(function SongRow({
  mark, song, leftOut, notes, guessFrom, open, draft, startPages, numPages, busy, wide, doc, base, drawThumb, scrollRef, observe, on,
}: SongRowProps) {
  const rowRef = useRef<HTMLLIElement>(null);
  useEffect(() => (rowRef.current ? observe(rowRef.current) : undefined), [observe]);
  const name = song.title || text.titlePlaceholder;
  const key = mark.key;
  // The steps start from the page typed in the box, if it is one: so are they offered.
  const page = (draft === null ? null : draftPage(draft, numPages)) ?? mark.page;

  return (
    <li
      ref={rowRef} data-song-key={key} data-left-out={leftOut ? '' : undefined} aria-label={name}
      className={`px-3 py-2 ${open ? 'border-2 border-accent' : 'border-b border-line'}`}
      onFocus={() => on.focusIn(key)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) on.focusOut(key); }}
    >
      <div className={wide ? ROW_COLUMNS_WIDE : ROW_COLUMNS_NARROW}>
        <input
          type="text" data-field="title" value={mark.title} disabled={busy}
          aria-label={fill(text.titleName, { page: mark.page })} placeholder={text.titlePlaceholder}
          onChange={(e) => on.setTitle(key, e.target.value)} onFocus={() => on.follow(key)}
          className={`${INPUT} ${leftOut ? 'text-ink-muted line-through' : ''}`}
        />
        <input
          type="text" inputMode="numeric" data-field="page" disabled={busy}
          aria-label={fill(text.pageWhere, { title: name })}
          value={draft ?? String(mark.page)}
          onChange={(e) => on.typePage(key, e.target.value)} onFocus={() => on.follow(key)}
          onBlur={(e) => on.commitPage(key, false, e.relatedTarget)}
          onKeyDown={(e) => { if (e.key === 'Enter') on.commitPage(key, true, e.currentTarget); }}
          className={`${INPUT} px-1 text-center`}
        />
        <span className="text-center text-sm text-ink-muted">
          <span className="sr-only">{copy.entryColumns.last} </span><span data-field="last">{song.last}</span>
        </span>
        {wide && <span data-field="guess" className="text-center text-sm text-ink-muted">{mark.guessed ? text.guessTag : ''}</span>}
        <button
          type="button" data-field="pages" disabled={busy} aria-expanded={open}
          aria-label={fill(open ? text.hidePages : text.showPages, { title: name })}
          onClick={() => on.togglePages(key)}
          className={`${BUTTON} px-0 ${open ? 'border-accent' : ''}`}
        >
          {wide ? text.pages : <span aria-hidden="true">{open ? '▴' : '▾'}</span>}
        </button>
        <button
          type="button" data-field="remove" disabled={busy} aria-label={fill(text.removeStart, { page: mark.page })}
          onClick={() => on.remove(key)}
          className={`${BUTTON} px-0 text-danger`}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      {mark.guessed && !wide && <p data-field="guess" className="text-xs text-ink-muted">{text.guessTag}</p>}
      {leftOut && <p className="mt-1 text-sm font-medium text-ink-strong">{text.leftOut.note}</p>}
      {notes?.map((note) => (
        <p key={note} className="mt-1 text-sm text-danger">{note === 'noTitle' ? copy.notes.noTitle : text.notes.sameSong}</p>
      ))}
      {open && (
        <div className="mt-2 space-y-2">
          <div className="flex gap-2">
            {contextPages(mark.page, numPages).map((p) => (
              <div key={p} className="space-y-1" style={{ width: ROW_THUMB_WIDTH }}>
                <PageThumb
                  doc={doc} page={p} base={base} width={ROW_THUMB_WIDTH} rootRef={scrollRef}
                  starts={p === mark.page || startPages?.has(p) === true} drawThumb={drawThumb}
                />
                {startPages && !startPages.has(p) && <StartHereButton page={p} busy={busy} onPress={on.startHere} />}
              </div>
            ))}
          </div>
          <div className="flex max-w-md gap-2">
            <button
              type="button" data-field="earlier" disabled={busy || page <= 1} onClick={() => on.stepPage(key, -1)}
              className={`${BUTTON} flex-1`}
            >
              {text.pageEarlier}
            </button>
            <button
              type="button" data-field="later" disabled={busy || page >= numPages} onClick={() => on.stepPage(key, 1)}
              className={`${BUTTON} flex-1`}
            >
              {text.pageLater}
            </button>
          </div>
          {mark.guessed && (
            <p className="text-sm text-ink-muted">{guessFrom === 'contents' ? text.guess.labelFromContents : text.guess.label}</p>
          )}
        </div>
      )}
    </li>
  );
});
