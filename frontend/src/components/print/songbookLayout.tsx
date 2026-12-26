/* eslint-disable react-refresh/only-export-components */
/**
 * The songbook layout engine (#258): the paged BarStock viewer's page, on any
 * page shape (geometry: songbookGeometry.ts). It began as a print layout and
 * was extracted so the viewer could run it. Since #786 it is the print again:
 * BarstockPrintSheet.tsx lays it out for letter paper (`printGeometry`), so a
 * chart looks the same on screen and on paper.
 *
 * The look — serif hymnal setting: one page,
 * two columns with a column rule, small-caps section slugs, chords
 * superscript above the lyric. A clean sheet of music, not the player
 * restyled — builds its own markup from the shared PrintChart model
 * (printChartModel.ts), never importing ChartPreview.
 *
 * Page-fit ladder: the two-column area targets one page. Long songs step
 * down through SONGBOOK_SCALE_LADDER (100% / 85% / 72% of nominal type size
 * + line/section spacing — see songbookFit.ts for why those three steps and
 * how a step is judged to fit) before giving up and spilling the remainder
 * onto page 2 at the smallest step.
 *
 * Measuring the fit: for each ladder step we render ALL content once in a
 * hidden single (unsplit) column at that step's real column width and
 * density scale, and measure every block's height. chooseSongbookFit packs
 * those heights into the page's columns to pick a step (or report
 * overflow). Column width itself varies slightly per step
 * because column-gap is part of the density scale too, so a true per-step
 * hidden pass is needed rather than scaling one measurement mathematically —
 * text reflow isn't linear with font-size.
 *
 * If even the smallest step overflows, we re-use the SAME per-block heights
 * (already measured at that step) to run paginateBlocks with the same
 * per-column budget, splitting the remainder onto page 2 (same two-column
 * format, no extra chrome beyond a repeated header — the mockup doesn't
 * specify a page-2 songbook variant, so continuing the same sheet layout was
 * the simplest choice that stays visually consistent).
 *
 * Text step (paged viewer only): the reader can nudge type size up or down
 * from whatever the ladder chose. A non-zero step multiplies the chosen
 * ladder scale by textStepFactor and always paginates, because the ladder's
 * fit no longer applies once the type has been resized.
 *
 * Square rows (the chords view only, #1087): no ladder and no `fitAlsoFor`.
 * One hidden natural pass at scale 1 draws every row square with every bar
 * at its own `max-content` width, all of a row's bars on one line; its block
 * heights and widest bar go to chooseChordsFit (chordsViewFit.ts), which
 * picks the columns, the bars a row and the scale. A second hidden pass draws
 * that choice (the scale times the text step, the bars a row cut, and at one
 * bar a row the scale held, by squareDrawAt if the text step widened a bar
 * past its track) at its real column width, and its measured heights are always paginated, so the page
 * count follows what is drawn, not the arithmetic.
 */
import { useLayoutEffect, useMemo, useRef, useState, Fragment, type CSSProperties, type ReactNode } from 'react';
import { CHORD_MARK_GLYPH, songbookBeatOffsetEm, splitRowIntoMeasures, type PrintCell, type PrintChart, type PrintRow, type PrintChordDisplay } from '@/lib/printChartModel';
import { paginateBlocks, wholeSectionEnds, type PaginationBlock } from '@/lib/printPagination';
import { chooseSongbookFit, keepSectionsWhole, SONGBOOK_SCALE_LADDER, SONGBOOK_SECTION_BREAK_TOLERANCE } from '@/lib/songbookFit';
import {
  LETTER_GEOMETRY,
  SONGBOOK_UNIT_PX,
  STAGE_VPAD,
  columnWidth,
  contentWidth,
  isLandscapePage,
  pageInset,
  type SongbookGeometry,
} from '@/lib/songbookGeometry';
import { barlinesShown, type BarlineStyle } from '@/lib/songbookBarlines';
import { textStepFactor } from '@/lib/songbookTextStep';
import { CHORDS_FIT_MIN_SCALE, CHORDS_FIT_SAFETY, barSqueezes, chooseChordsFit, fitMeasureWidth, squareDrawAt, type ChordsFit } from '@/lib/chordsViewFit';
import { splitNumeralRoot } from '@/lib/chordNumerals';
import { gridRows, runningWords } from '@/lib/chordsViewWords';
import { PAGE_WIDTH_PX } from './printPageConstants';

/** A block's height in the flow: its border box plus its own margins, which
 *  getBoundingClientRect leaves out. Read, not estimated (#864): a fixed 8px
 *  per block ran 276px over Monday's real margins at the 72% step, about a
 *  sixth of a portrait page. Blocks carry bottom margins only, so nothing
 *  collapses away: the sum is what a column stacks. */
function blockHeight(el: HTMLElement): number {
  const style = getComputedStyle(el);
  return el.getBoundingClientRect().height + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
}

export interface SongbookLayout {
  /** Final --sb-scale: the ladder step auto-fit chose, times the text step factor. */
  scale: number;
  /** Block indexes per page. Always at least one page. */
  pages: number[][];
  /** For each page, the measureStart of its first line row, or null when the page has no line row. */
  pageFirstMeasures: (number | null)[];
  /** One column's height the pages were packed into (#864). */
  columnBudget: number;
  /** Each block's measured height at the final scale, margins included, by block index (#864). */
  blockHeights: number[];
  /** Sections that fit one column are kept whole (packed and wrapped whole):
   *  true only when that costs no type step and no page (2026-11-03). */
  wholeSections: boolean;
  /** Square rows only (#1087): the columns the page is laid out in, in place of the geometry's. */
  columns?: number;
  /** Square rows only (#1087): the bars in each grid row. */
  barsPerRow?: number;
  /** Square rows only: by block index, each bar's type factor (1, or under 1
   *  for a crowded bar condensed to its track). Absent for a block with none. */
  squeezes?: (number[] | undefined)[];
}

export interface SongbookLayoutOptions {
  geometry: SongbookGeometry;
  /** Paged viewer only (#665): the geometry this device will have after it
   *  rotates. The ladder step is chosen for both and the stricter one wins,
   *  so type does not change size on rotation. Pagination uses `geometry`. */
  fitAlsoFor?: SongbookGeometry;
  /** Default 0. */
  textStep?: number;
  /** Default false. */
  showBarlines?: boolean;
  updatedAt?: string;
  /** Default true. Off (the phone page, #728): the chart is laid out at the
   *  ladder's full size and paginated, never shrunk to fit one page. */
  ladder?: boolean;
  /** Class names the hidden measuring passes share with the sheet, so a
   *  class-scoped style (the phone header, `.sbv-phone`) measures as it draws. */
  measureClass?: string;
  /** Default false. The chords view (#1087): square rows, fitted by
   *  chooseChordsFit in place of the ladder; `ladder` and `fitAlsoFor` are
   *  not read. The layout then carries `columns` and `barsPerRow`. */
  squareRows?: boolean;
}

/** What the natural square pass measured and chose, and for which inputs. */
interface SquareChoice {
  blocks: SbFlatBlock[];
  geometry: SongbookGeometry;
  showBarlines?: boolean;
  fit: ChordsFit;
  measureWidth: number;
  columnBudget: number;
  /** By block index: each bar's width at scale 1, barline and margins included. */
  barWidths: number[][];
}

type SbFlatBlock =
  | { kind: 'label'; text: string }
  | { kind: 'row'; row: Exclude<PrintRow, { kind: 'break' }> }
  | { kind: 'gap' };

function flattenSongbookBlocks(chart: PrintChart): SbFlatBlock[] {
  const blocks: SbFlatBlock[] = [];
  for (const section of chart.sections) {
    blocks.push({ kind: 'label', text: section.label });
    for (const row of section.rows) {
      blocks.push(row.kind === 'break' ? { kind: 'gap' } : { kind: 'row', row });
    }
  }
  return blocks;
}

/** Splits a chord's root into its letter and accidental so the accidental
 *  can render at a slightly reduced size (mockup's `.acc`, e.g. "D♭"). */
function splitAccidental(root: string): [string, string] {
  const m = root.match(/^([A-G])([♭♯]?)$/);
  return m ? [m[1], m[2] ?? ''] : [root, ''];
}

/** A slash chord is set on the diagonal, as a hand-written lead sheet sets it
 *  (Nico, 2026-12-03): the chord raised a little, a slash at about 45 degrees,
 *  the bass note smaller and dropped below the baseline (`.sb-slash-*`,
 *  printLayouts.css). The text is unchanged ("E♭/B♭"). */
function sbSlashChord(upper: ReactNode, bass: string): ReactNode {
  const [letter, acc] = splitAccidental(bass);
  return (
    <>
      <span className="sb-slash-upper">{upper}</span>
      <span className="sb-slash-mark">/</span>
      <span className="sb-slash-bass">
        {letter}
        {acc && <span className="sb-acc">{acc}</span>}
      </span>
    </>
  );
}

function sbChordNode(chord: PrintChordDisplay): ReactNode {
  // A bare "/" is a beat the chord before it is held for, not a chord: drawn
  // light so it is not read as a slash chord missing its notes (Nico, 2026-12-03).
  if (chord.root === '/' && !chord.quality && !chord.bass) return <span className="sb-beat-slash">/</span>;
  // #1074: a numeral root carries its accidental in front ("♭VII"), drawn at
  // the same reduced size as a letter root's.
  const numeral = splitNumeralRoot(chord.root);
  const [letter, acc] = numeral ? [numeral[1], numeral[0]] : splitAccidental(chord.root);
  const upper = (
    <>
      {numeral && acc && <span className="sb-acc">{acc}</span>}
      {letter}
      {!numeral && acc && <span className="sb-acc">{acc}</span>}
      {chord.quality && <sup>{chord.quality}</sup>}
    </>
  );
  return chord.bass ? sbSlashChord(upper, chord.bass) : upper;
}

/** A cell's chord with its mark (push, stop, hold) before it, inside the
 *  chord's own box, so every pass that measures a chord measures the mark. */
function sbMarkedChord(cell: PrintCell): ReactNode {
  if (!cell.chord) return null;
  return (
    <>
      {cell.annotation && <span className="sb-mark" data-mark={cell.annotation}>{CHORD_MARK_GLYPH[cell.annotation]}</span>}
      {sbChordNode(cell.chord)}
    </>
  );
}

/** Whether `next` continues the previous cell's word: no space before it and
 *  a letter first (#746). Undefined (the row's last cell) never joins. */
function joinsNext(next: { text: string; noLeadingSpace?: boolean } | undefined): boolean {
  return !!next && !!next.noLeadingSpace && /^\p{L}/u.test(next.text);
}

const cqwContext = {
  position: 'absolute' as const,
  visibility: 'hidden' as const,
  left: -99999,
  top: 0,
  width: PAGE_WIDTH_PX,
  containerType: 'inline-size' as const,
};

export interface SongbookRowMark {
  measureStart: number;
  kind: 'playing' | 'armed';
}

interface RowInteraction {
  markedRow?: SongbookRowMark | null;
  onRowTap?: (measureStart: number) => void;
}

/** A grid row's words (the chords view). Words that run past the row wrap,
 *  and a wrapped line is drawn smaller (Nico, 2026-12-04: "the font should go
 *  down a bit in size for those lines"). Whether a line wraps is known only
 *  after layout, so each line marks itself, before its parent measures the
 *  block; the natural pass never wraps and is never marked. */
function SquareWords({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  // No dependency list: the row's width and type size change without this
  // component's props changing.
  useLayoutEffect(() => {
    const el = ref.current;
    const inner = el?.firstElementChild as HTMLElement | null | undefined;
    if (!el || !inner) return;
    el.classList.remove('sb-square-words-wrapped');
    const line = parseFloat(getComputedStyle(el).lineHeight);
    // offsetHeight is in layout pixels, so the page's screen scale does not enter.
    if (line > 0 && inner.offsetHeight > line * 1.5) el.classList.add('sb-square-words-wrapped');
  });
  return <span ref={ref} className="sb-square-words"><span className="sb-square-words-text">{text}</span></span>;
}

function SongbookLine({ row, showBarlines, interaction, square, squeeze, barsPerRow }: {
  row: Extract<PrintRow, { kind: 'line' }>;
  showBarlines?: boolean;
  interaction?: RowInteraction;
  /** The chords view only (#1087): each bar is one `[data-measure]` wrapper,
   *  a grid cell of the row (`.sb-square`, printLayouts.css). Off, the row's
   *  markup is exactly what it was before square rows existed. */
  square?: boolean;
  /** Square rows only: each bar's type factor; under 1 condenses a crowded bar. */
  squeeze?: number[];
  /** Square rows only: the bars in a grid row, so a row's words are cut where
   *  the grid wraps. Absent (the natural pass), the row's words are one line. */
  barsPerRow?: number;
}) {
  const mark = interaction?.markedRow && interaction.markedRow.measureStart === row.measureStart ? interaction.markedRow.kind : null;
  const tap = interaction?.onRowTap;
  const rowProps = tap
    ? { onClick: () => tap(row.measureStart), style: { cursor: 'pointer' } as CSSProperties }
    : {};
  const dot = mark && <span className={`sb-dot sb-dot-${mark}`} data-dot={mark} aria-hidden="true" />;
  const instrumental = row.instrumentalOnly;
  // `first`: the row's first cell, or in square rows a bar's first cell. No
  // space goes before it: in square rows the grid separates the bars, and the
  // barline is then its bar's first child.
  const renderCell = (cell: PrintCell, i: number, first: boolean) => instrumental ? (
    <Fragment key={i}>
      {!first && ' '}
      {showBarlines && cell.barBefore && <span className="sb-bar" aria-hidden="true" />}
      <span className="sb-cell">
        {cell.chord && <span className="sb-chord sb-chord-static">{sbMarkedChord(cell)}</span>}
      </span>
    </Fragment>
  ) : (
    <Fragment key={i}>
      {/* Skipped when this cell continues the previous one with no
          space — a caret split mid-word or right before punctuation
          (#258 bug: "at tention", "alone , there"). */}
      {!first && !cell.noLeadingSpace && ' '}
      {/* Paged viewer only: a bar changes wrap width, so the hidden
          measuring passes render it too (same showBarlines value). */}
      {showBarlines && cell.barBefore && <span className="sb-bar" aria-hidden="true" />}
      <span className={cell.text ? 'sb-cell' : 'sb-cell sb-cell-chord-only'}>
        {cell.chord && <span className="sb-chord">{sbMarkedChord(cell)}</span>}
        {/* A cell with no chord and no lyric can't happen. A chord with
            no lyric under it (mid-row like Monday's "^ ^to yourself",
            or trailing like "^going ^") gets sb-cell-chord-only: the
            default scheme absolutely positions the chord over an
            in-flow lyric, so a lyric-less cell would collapse to a
            zero-width padding-only box whose vertical-align: bottom
            drops the chord to the LYRIC baseline, colliding with the
            next cell's text (#316). The modifier puts the chord
            in-flow at the top so it holds the chord line and real
            width. Since #740 a cell with a lyric holds real width too:
            it is a two-row grid, chord over lyric (printLayouts.css),
            so a long chord no longer runs into the next bar. */}
        {/* Beat-offset marker ("^. words") pushes the lyric right of its
            chord, matching the player's beatPadding (#258 defect B —
            print previously dropped `dots` entirely, rendering an
            offset lyric flush under its chord like an unoffset one). */}
        {/* #746: the cell is at least as wide as its chord (above), so a
            caret mid-word under a wide chord ("at^tention") opens a gap
            inside the word. A lyric extender, the line engraving draws
            under a held syllable, fills the lyric from the end of its
            text to the cell's right edge, a stroke that straddles the
            baseline: zero width, so invisible, when the lyric governs
            the width. Only when the next cell continues
            the word with a letter; "alone^, ^there" gets nothing. */}
        {cell.text && (
          <span
            className={joinsNext(row.cells[i + 1]) ? 'sb-lyric sb-lyric-joins' : 'sb-lyric'}
            style={cell.dots ? { marginLeft: songbookBeatOffsetEm(cell.dots) } : undefined}
          >
            {cell.text}
            {joinsNext(row.cells[i + 1]) && <span className="sb-join" aria-hidden="true" />}
          </span>
        )}
      </span>
    </Fragment>
  );
  // Square rows (the chords view): every bar is a beat grid of its chords, at
  // one size whether or not the row has words, and a row's words read beneath
  // each grid row as one running line (`.sb-square-words`), never under their
  // chords and never condensed (Nico, 2026-12-03).
  const squareBar = (bar: PrintCell[], b: number) => (
    <span
      key={`m${b}`}
      className="sb-square-measure"
      data-measure=""
      style={squeeze && squeeze[b] < 1 ? { ['--sb-squeeze' as string]: squeeze[b] } : undefined}
    >
      {/* A bar with no barline of its own (a row's first) keeps the
          barline's room, unseen, so its chords start where every other
          bar's do: the bars of one track line up when a row wraps. */}
      {showBarlines && !bar.some(c => c.barBefore) && <span className="sb-square-lead" aria-hidden="true" />}
      {/* Every chord takes an equal share of the bar, so a chord on beat 3
          stands under the beat 3 of the bar above (`.sb-square-beats`).
          The barline stays outside the grid, as the bar's first child. */}
      {showBarlines && bar.some(c => c.barBefore) && <span className="sb-bar" aria-hidden="true" />}
      <span className="sb-square-beats" data-beats={bar.filter(c => c.chord).length}>
        {bar.map((cell, j) => cell.chord && (
          <span key={j} className="sb-cell">
            <span className="sb-chord sb-chord-static">{sbMarkedChord(cell)}</span>
          </span>
        ))}
      </span>
    </span>
  );
  let content: ReactNode;
  if (square) {
    const bars = splitRowIntoMeasures(row.cells);
    let b = 0;
    content = gridRows(bars, barsPerRow).map((run, r) => {
      const words = instrumental ? '' : runningWords(run);
      return (
        <Fragment key={`r${r}`}>
          {run.map(bar => squareBar(bar, b++))}
          {words && <SquareWords text={words} />}
        </Fragment>
      );
    });
  } else {
    content = row.cells.map((cell, i) => renderCell(cell, i, i === 0));
  }
  return (
    <div className={instrumental || square ? 'sb-interlude-row' : 'sb-line'} data-block data-measure-start={row.measureStart} {...rowProps}>
      {dot}
      {content}
    </div>
  );
}

function renderSongbookBlock(block: SbFlatBlock, key: number, showBarlines?: boolean, interaction?: RowInteraction, square?: boolean, squeeze?: number[], barsPerRow?: number): ReactNode {
  switch (block.kind) {
    case 'label':
      return <div key={key} className="sb-slug" data-block>{block.text}</div>;
    case 'gap':
      return <div key={key} className="sb-gap" data-block />;
    case 'row':
      if (block.row.kind === 'note') {
        return <div key={key} className="sb-note" data-block>{block.row.text}</div>;
      }
      return <SongbookLine key={key} row={block.row} showBarlines={showBarlines} interaction={interaction} square={square} squeeze={squeeze} barsPerRow={barsPerRow} />;
  }
}

/**
 * A page's blocks, wrapped in `.sb-keep` (break-inside: avoid) so the browser
 * breaks columns where the packing did:
 *
 * - A section (label up to the next label) that fits one column is wrapped
 *   whole, so it moves to the next column rather than leave its label and a
 *   line at a column's foot (Nico, 2026-11-03, Monday on the iPad). Only
 *   when the layout kept sections whole (`wholeSections`: free of any type
 *   step or page); otherwise `wholeEnds` is empty and every section splits.
 * - A taller section must split; its label is wrapped with its first line
 *   only, so no browser leaves a label alone at a column's foot (#869).
 *   `break-after: avoid` on the label did that in Chromium, but WebKit ignores
 *   it inside CSS columns.
 *
 * "Fits one column" is `wholeSectionEnds` against the layout's own
 * `columnBudget` and the block heights it packed with, the very numbers
 * `paginateBlocks` and `chooseSongbookFit` judged the page by. A wrapper
 * decided on any other height (say the stage's drawn height) could disagree
 * with the packing at the margin: the browser would then hold whole a section
 * the fit had split, or the reverse, and the page count would no longer
 * predict the drawing. Balanced columns no taller than the budget hold every
 * wrapped section, since each is at most one budget tall.
 *
 * The wrapper has no box of its own (no margin, border or padding), so every
 * block measures and draws as before. Only the blocks on this page are
 * wrapped; a label whose next block is not on this page stays unwrapped.
 */
function renderKeptBlocks(
  idxs: number[],
  blocks: SbFlatBlock[],
  wholeEnds: ReadonlyMap<number, number>,
  showBarlines?: boolean,
  interaction?: RowInteraction,
  square?: boolean,
  squeezes?: (number[] | undefined)[],
  barsPerRow?: number,
): ReactNode[] {
  const out: ReactNode[] = [];
  for (let k = 0; k < idxs.length; k++) {
    const i = idxs[k];
    if (blocks[i].kind === 'label' && idxs[k + 1] === i + 1) {
      // The run of this page's blocks the wrapper takes: the whole section
      // when it fits a column, else the label and its first line.
      const end = wholeEnds.get(i) ?? i + 2;
      let last = k + 1;
      while (last + 1 < idxs.length && idxs[last + 1] === idxs[last] + 1 && idxs[last + 1] < end) last++;
      out.push(
        <div key={`keep-${i}`} className="sb-keep">
          {idxs.slice(k, last + 1).map(j => renderSongbookBlock(blocks[j], j, showBarlines, interaction, square, squeezes?.[j], barsPerRow))}
        </div>,
      );
      k = last;
    } else {
      out.push(renderSongbookBlock(blocks[i], i, showBarlines, interaction, square, squeezes?.[i], barsPerRow));
    }
  }
  return out;
}

function SongbookHeader({ title, metaParts }: { title: string; metaParts: string[] }) {
  return (
    <>
      <div className="sb-head">
        <h1>{title}</h1>
        <div className="sb-meta">
          {metaParts.map((part, i) => (
            <Fragment key={i}>
              {i > 0 && <span className="sb-sep">&middot;</span>}
              {part}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="sb-head-rule" />
    </>
  );
}

function SongbookFooter({ text }: { text: string }) {
  return <div className="sb-foot">{text}</div>;
}

function songbookFooterText(updatedAt?: string): string {
  return `Forged on MusicForge${
    updatedAt ? ` · ${new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''
  }`;
}

function songbookMetaParts(chart: PrintChart): string[] {
  return [
    chart.key && `Key of ${chart.key}`,
    chart.tempoBpm != null && `♩ = ${chart.tempoBpm}`, // quarter note glyph, matches the approved mockup
    chart.timeSignature,
  ].filter((v): v is string => !!v);
}

/** One column's height on `g`. Every page budgets the footer, though only the
 *  last draws it: which page is last is not known before paginating. */
function columnBudgetFor(g: SongbookGeometry, header: HTMLElement | null, footer: HTMLElement | null): number {
  const headerH = header?.getBoundingClientRect().height ?? 0;
  const footerH = footer?.getBoundingClientRect().height ?? 0;
  return Math.max(g.pageHeight - pageInset(g).top - pageInset(g).bottom - STAGE_VPAD * 2 - headerH - footerH, 0);
}

/** The first line row's measureStart on each page, null for a page with none. */
function firstMeasuresOf(pages: number[][], blocks: SbFlatBlock[]): (number | null)[] {
  return pages.map(page => {
    for (const i of page) {
      const b = blocks[i];
      if (b?.kind === 'row' && b.row.kind === 'line') return b.row.measureStart;
    }
    return null;
  });
}

export function useSongbookLayout(chart: PrintChart, opts: SongbookLayoutOptions): {
  /** Hidden measuring passes. The caller must render this node. */
  measurers: ReactNode;
  /** null until the first measurement. */
  layout: SongbookLayout | null;
} {
  const { textStep = 0, showBarlines, updatedAt, ladder = true, measureClass, squareRows: square = false } = opts;
  const { pageWidth, pageHeight, columns } = opts.geometry;
  const { top: insetTop, side: insetSide, bottom: insetBottom } = pageInset(opts.geometry);
  // Compared by value: callers may hand a fresh object every render.
  const geometry = useMemo<SongbookGeometry>(
    () => ({ pageWidth, pageHeight, columns, inset: { top: insetTop, side: insetSide, bottom: insetBottom } }),
    [pageWidth, pageHeight, columns, insetTop, insetSide, insetBottom],
  );

  const altW = opts.fitAlsoFor?.pageWidth;
  const altH = opts.fitAlsoFor?.pageHeight;
  const altC = opts.fitAlsoFor?.columns;
  // The alternate page's margins count too: its capacity is budgeted with them (#740).
  const altInset = opts.fitAlsoFor ? pageInset(opts.fitAlsoFor) : null;
  const altTop = altInset?.top;
  const altSide = altInset?.side;
  const altBottom = altInset?.bottom;
  const alt = useMemo<SongbookGeometry | null>(
    () => (altW !== undefined && altH !== undefined && altC !== undefined && altTop !== undefined && altSide !== undefined && altBottom !== undefined
      ? { pageWidth: altW, pageHeight: altH, columns: altC, inset: { top: altTop, side: altSide, bottom: altBottom } }
      : null),
    [altW, altH, altC, altTop, altSide, altBottom],
  );
  const altRefs = useRef<(HTMLDivElement | null)[]>([]);

  const footerText = songbookFooterText(updatedAt);
  const blocks = useMemo(() => flattenSongbookBlocks(chart), [chart]);
  const metaParts = useMemo(() => songbookMetaParts(chart), [chart]);

  const factor = textStepFactor(textStep);
  const stepped = factor !== 1;

  const headerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const measureRefs = useRef<(HTMLDivElement | null)[]>([]);
  const steppedRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [layout, setLayout] = useState<SongbookLayout | null>(null);

  // Square rows (#1087): the natural pass, the choice made from it, and the
  // pass drawn at that choice.
  const naturalRef = useRef<HTMLDivElement>(null);
  const fittedRef = useRef<HTMLDivElement>(null);
  const [squareChoice, setSquareChoice] = useState<SquareChoice | null>(null);
  // A smaller scale found from the drawn heights, when the fit's own spilled
  // onto a second page that a legible size avoids. Tried once per choice.
  const [squareRefine, setSquareRefine] = useState<{ choice: SquareChoice; scale: number } | null>(null);
  // The most bars in any row: the natural pass lays every row out on one line.
  const widestRow = useMemo(
    () => Math.max(1, ...blocks.map(b => (b.kind === 'row' && b.row.kind === 'line' ? splitRowIntoMeasures(b.row.cells).length : 0))),
    [blocks],
  );
  // The choice applies only to the inputs it was measured from; for one
  // commit after they change it is stale and nothing is drawn from it.
  const choice = square && squareChoice && squareChoice.blocks === blocks && squareChoice.geometry === geometry && squareChoice.showBarlines === showBarlines
    ? squareChoice
    : null;
  const drawn = choice
    ? squareDrawAt({
        columns: choice.fit.columns,
        barsPerRow: choice.fit.barsPerRow,
        measureWidth: choice.measureWidth,
        contentWidth: contentWidth(geometry),
        scale: (squareRefine && squareRefine.choice === choice ? squareRefine.scale : choice.fit.scale) * factor,
      })
    : null;
  const squareScale = drawn?.scale ?? null;
  const squareColumns = choice?.fit.columns ?? null;
  const squareBars = drawn?.barsPerRow ?? null;
  const squeezes = useMemo(
    () => (choice && squareScale !== null && squareColumns !== null && squareBars !== null
      ? barSqueezes(
          choice.barWidths,
          columnWidth({ ...geometry, columns: squareColumns }, squareScale) / squareBars,
          squareScale,
          // The barline's room (`.sb-bar`: 0.7em of margins and a 1px rule at the row's 2 units), drawn or unseen.
          showBarlines ? 0.7 * 2 * SONGBOOK_UNIT_PX + 1 : 0,
        )
      : undefined),
    [choice, squareScale, squareColumns, squareBars, geometry, showBarlines],
  );

  useLayoutEffect(() => {
    if (!square) return;
    const natural = naturalRef.current;
    if (!natural) return;
    const columnBudget = columnBudgetFor(geometry, headerRef.current, footerRef.current);
    const els = Array.from(natural.querySelectorAll<HTMLElement>('[data-block]'));
    const fitBlocks = blocks.map((b, i) => ({
      height: els[i] ? blockHeight(els[i]) : 0,
      measures: els[i]?.querySelectorAll(':scope > [data-measure]').length ?? 0,
      keepWithNext: b.kind === 'label',
    }));
    // Each bar at its max-content width (`.sb-square-natural`), barline and margins included.
    const barWidths = blocks.map((_, i) =>
      els[i] ? Array.from(els[i].querySelectorAll<HTMLElement>(':scope > [data-measure]')).map(m => m.getBoundingClientRect().width) : []);
    // The width the type is sized to: a few crowded bars condense to it.
    const measureWidth = fitMeasureWidth(barWidths.flat());
    // Full rows on the phone page (`ladder` off) and on any landscape page:
    // four bars a row whenever four fit one page at a legible size, and when
    // the chart pages; two where only two fit one page. A portrait full-size
    // page also takes two where that makes the type clearly larger.
    const fit = chooseChordsFit({ blocks: fitBlocks, measureWidth, contentWidth: contentWidth(geometry), columnBudget, maxColumns: geometry.columns, preferFullRows: !ladder || isLandscapePage(geometry) });
    // Measured from the DOM after layout, so this cannot be derived during render.
    setSquareChoice({ blocks, geometry, showBarlines, fit, measureWidth, columnBudget, barWidths });
  }, [square, blocks, geometry, showBarlines, ladder]);

  useLayoutEffect(() => {
    if (!choice || squareScale === null || squareColumns === null || squareBars === null) return;
    const fitted = fittedRef.current;
    if (!fitted) return;
    const heights = Array.from(fitted.querySelectorAll<HTMLElement>('[data-block]')).map(blockHeight);
    const labels = blocks.map(b => b.kind === 'label');
    const paginationBlocks: PaginationBlock[] = blocks.map((_, i) => ({
      height: heights[i] ?? 0,
      keepWithNext: labels[i],
      preferBreakBefore: labels[i],
    }));
    // Always paginated from the real heights: a chart that fits is one page.
    const packOpts = { columns: squareColumns, preferredBreakTolerance: SONGBOOK_SECTION_BREAK_TOLERANCE };
    const wholeSections = keepSectionsWhole(paginationBlocks, choice.columnBudget, packOpts);
    const pages = paginateBlocks(paginationBlocks, [choice.columnBudget], { ...packOpts, wholeSections });
    // The fit's arithmetic said this chart pages, or fits, at this scale; the
    // drawn heights are the truth. Two pages where a smaller legible size
    // gives one: draw again at the largest such size, judged from these
    // heights (type only shrinks from here, so heights only shrink with it).
    if (pages.length > 1 && factor === 1 && !(squareRefine && squareRefine.choice === choice)) {
      const onePageAt = (t: number) =>
        paginateBlocks(paginationBlocks.map(b => ({ ...b, height: b.height * (t / squareScale) })), [choice.columnBudget], packOpts).length === 1;
      if (squareScale > CHORDS_FIT_MIN_SCALE && onePageAt(CHORDS_FIT_MIN_SCALE)) {
        let lo = CHORDS_FIT_MIN_SCALE;
        let hi = squareScale;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2;
          if (onePageAt(mid)) lo = mid;
          else hi = mid;
        }
        // Found from the DOM's measured heights, so this cannot be derived during render.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSquareRefine({ choice, scale: Math.max(CHORDS_FIT_MIN_SCALE, lo * CHORDS_FIT_SAFETY) });
        return;
      }
    }
    setLayout({
      scale: squareScale,
      pages,
      pageFirstMeasures: firstMeasuresOf(pages, blocks),
      columnBudget: choice.columnBudget,
      blockHeights: heights,
      wholeSections,
      columns: squareColumns,
      barsPerRow: squareBars,
      squeezes,
    });
  }, [choice, squareScale, squareColumns, squareBars, blocks, squeezes, factor, squareRefine]);

  useLayoutEffect(() => {
    if (square) return;
    const headerH = headerRef.current?.getBoundingClientRect().height ?? 0;
    const footerH = footerRef.current?.getBoundingClientRect().height ?? 0;
    // One column's height. Every page budgets the footer, though only the
    // last draws it: which page is last is not known before paginating.
    const columnBudgetOf = (g: SongbookGeometry) =>
      Math.max(g.pageHeight - pageInset(g).top - pageInset(g).bottom - STAGE_VPAD * 2 - headerH - footerH, 0);
    const columnBudget = columnBudgetOf(geometry);

    const heightsIn = (refs: (HTMLDivElement | null)[]) => SONGBOOK_SCALE_LADDER.map((_, si) => {
      const container = refs[si];
      if (!container) return [] as number[];
      return Array.from(container.querySelectorAll<HTMLElement>('[data-block]'))
        .map(blockHeight);
    });
    const perScaleHeights = heightsIn(measureRefs.current);

    // Labels stay with their first line across a column break (#869).
    const labels = blocks.map(b => b.kind === 'label');
    // Ladder off: full size, always paginated (a one-page chart paginates to one page).
    const own = ladder ? chooseSongbookFit(perScaleHeights, columnBudget, geometry.columns, labels) : { scaleIndex: 0, overflows: true };
    const scaleIndex = ladder && alt
      ? Math.max(own.scaleIndex, chooseSongbookFit(heightsIn(altRefs.current), columnBudgetOf(alt), alt.columns, labels).scaleIndex)
      : own.scaleIndex;
    // A stricter step than this geometry needed still fits it (smaller type
    // never overflows where larger did), so `overflows` stays this geometry's.
    const overflows = own.overflows;
    // A text step re-measures at the resized scale (the ladder choice above
    // came from the step-0 passes, exactly as before) and always paginates.
    const scale = SONGBOOK_SCALE_LADDER[scaleIndex] * factor;
    const chosenHeights = (stepped ? heightsIn(steppedRefs.current) : perScaleHeights)[scaleIndex] ?? [];
    const paginationBlocks: PaginationBlock[] = blocks.map((_, i) => ({
      height: chosenHeights[i] ?? 0,
      keepWithNext: labels[i],
      preferBreakBefore: labels[i],
    }));
    // Pages are packed column by column, the same rule chooseSongbookFit
    // judged the fit by (#864), so a page holds what its columns hold.
    const paginate = overflows || stepped;
    const packOpts = { columns: geometry.columns, preferredBreakTolerance: SONGBOOK_SECTION_BREAK_TOLERANCE };
    // Whole sections only when free: the step is already chosen, and a fit
    // page must stay one page, a paginated one no longer.
    const wholeSections = keepSectionsWhole(paginationBlocks, columnBudget, packOpts, paginate ? undefined : 1);
    const pages = paginate
      ? paginateBlocks(paginationBlocks, [columnBudget], { ...packOpts, wholeSections })
      : [blocks.map((_, i) => i)];

    // Measured from the DOM after layout, so this cannot be derived during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLayout({ scale, pages, pageFirstMeasures: firstMeasuresOf(pages, blocks), columnBudget, blockHeights: chosenHeights, wholeSections });
  }, [blocks, geometry, alt, factor, stepped, showBarlines, ladder, square]);

  // BUG FIX (#258, round 1): every songbook size is a `cqw` value, which
  // resolves against the nearest ancestor with `container-type: inline-size`
  // — falling back to the *viewport* width when there isn't one at all. That
  // first fix gave each hidden measuring pass an explicit query container —
  // but it put `containerType: inline-size` directly on the SAME div whose
  // `width` was narrowed to simulate wrap width (columnWidth(step) for the
  // ladder steps, the content width for header/footer). On the real page, `cqw`
  // resolves against `.sb-sheet` at the FULL page width (PAGE_WIDTH_PX,
  // 816px) — `.sb-columns`/`.sb-head`/`.sb-foot` are plain descendants with
  // no container-type of their own, so their narrower rendered width never
  // becomes the query basis. Measuring at ~350-730px instead of 816px
  // under-sized every cqw font/margin by up to ~2.3x, so chooseSongbookFit
  // concluded "fits fine at full size" for content that actually overflowed
  // once rendered at the real (larger) size — reproduced with the real
  // "Monday Comes too Early" chart: content bled off the sheet, overprinting
  // the header and running past the bottom edge, because the fit engine
  // never saw an overflow to paginate. (The prior fix's own repro, "Every
  // Morning", happened to still read as one comfortably-filled page under
  // the under-measurement, so it didn't catch this.)
  //
  // Round 2 fix: split the query-container concern from the wrap-width
  // concern into two nested divs — an OUTER wrapper at the true
  // PAGE_WIDTH_PX establishes the same cqw basis as `.sb-sheet`, and an
  // INNER div (no container-type of its own, so its descendants' cqw still
  // queries the outer 816px container) is narrowed to the width being
  // simulated. That matches exactly how the real page works: `.sb-columns`
  // is narrower than `.sb-sheet` but never changes what cqw resolves
  // against.
  //
  // Any page shape: the measurers keep this 816px query container whatever
  // the geometry, and SongbookSheet pins --sb-unit to the same 8.16px on
  // non-letter pages, so type measures and renders identically everywhere.
  const chartTitle = chart.title;
  // Ladder off: only the full-size step is measured (the others would never be chosen).
  // Square rows: none (the square passes below replace them).
  const steps = useMemo(
    () => (square ? [] : ladder ? SONGBOOK_SCALE_LADDER : SONGBOOK_SCALE_LADDER.slice(0, 1)),
    [ladder, square],
  );
  // `sb-measure` marks every hidden measuring pass. In print they are not
  // displayed (printLayouts.css): parked off-page, their full height still
  // extended the printed document by blank sheets (#786).
  const measureClassName = measureClass ? `sb-measure ${measureClass}` : 'sb-measure';
  const measurers = useMemo(() => (
    <>
      <div ref={headerRef} aria-hidden="true" className={measureClassName} style={cqwContext}>
        <div style={{ width: contentWidth(geometry) }}>
          <SongbookHeader title={chartTitle} metaParts={metaParts} />
        </div>
      </div>
      <div ref={footerRef} aria-hidden="true" className={measureClassName} style={cqwContext}>
        <div style={{ width: contentWidth(geometry) }}>
          <SongbookFooter text={footerText} />
        </div>
      </div>
      {steps.map((step, si) => (
        <div
          key={si}
          ref={el => { measureRefs.current[si] = el; }}
          aria-hidden="true"
          className={measureClassName}
          style={cqwContext}
        >
          <div style={{ width: columnWidth(geometry, step), ['--sb-scale' as string]: step }}>
            {blocks.map((b, i) => renderSongbookBlock(b, i, showBarlines))}
          </div>
        </div>
      ))}
      {!square && ladder && alt && SONGBOOK_SCALE_LADDER.map((step, si) => (
        <div
          key={`alt-${si}`}
          data-measurer="alt"
          ref={el => { altRefs.current[si] = el; }}
          aria-hidden="true"
          style={cqwContext}
        >
          <div style={{ width: columnWidth(alt, step), ['--sb-scale' as string]: step }}>
            {blocks.map((b, i) => renderSongbookBlock(b, i, showBarlines))}
          </div>
        </div>
      ))}
      {stepped && steps.map((step, si) => (
        <div
          key={`step-${si}`}
          ref={el => { steppedRefs.current[si] = el; }}
          aria-hidden="true"
          className={measureClassName}
          style={cqwContext}
        >
          <div style={{ width: columnWidth(geometry, step * factor), ['--sb-scale' as string]: step * factor }}>
            {blocks.map((b, i) => renderSongbookBlock(b, i, showBarlines))}
          </div>
        </div>
      ))}
      {square && (
        // The natural pass: scale 1, every bar at its max-content width and
        // every row on one line (`.sb-square-natural`, printLayouts.css). The
        // width only wraps labels and notes; the rows overflow it unclipped.
        <div ref={naturalRef} aria-hidden="true" className={`${measureClassName} sb-square`} style={cqwContext}>
          <div
            className="sb-square-pass sb-square-natural"
            style={{ width: columnWidth(geometry, 1), ['--sb-scale' as string]: 1, ['--sb-bars-per-row' as string]: widestRow }}
          >
            {blocks.map((b, i) => renderSongbookBlock(b, i, showBarlines, undefined, true))}
          </div>
        </div>
      )}
      {square && squareScale !== null && squareColumns !== null && squareBars !== null && (
        // The chosen layout at its real column width: the heights paginated.
        <div ref={fittedRef} aria-hidden="true" className={`${measureClassName} sb-square`} style={cqwContext}>
          <div
            className="sb-square-pass"
            style={{
              width: columnWidth({ ...geometry, columns: squareColumns }, squareScale),
              ['--sb-scale' as string]: squareScale,
              ['--sb-bars-per-row' as string]: squareBars,
            }}
          >
            {blocks.map((b, i) => renderSongbookBlock(b, i, showBarlines, undefined, true, squeezes?.[i], squareBars))}
          </div>
        </div>
      )}
    </>
  ), [blocks, geometry, alt, showBarlines, factor, stepped, chartTitle, metaParts, footerText, steps, ladder, measureClassName, square, widestRow, squareScale, squareColumns, squareBars, squeezes]);

  return { measurers, layout };
}

export function SongbookSheet({ chart, layout, pageIndex, geometry, showBarlines, barlineStyle, markedRow, onRowTap, squareRows, updatedAt, className, style }: {
  chart: PrintChart;
  layout: SongbookLayout;
  pageIndex: number;
  geometry: SongbookGeometry;
  showBarlines?: boolean;
  /** Paged viewer only. Overrides `showBarlines`; `chords` adds `.sb-bars-chords`. Print never sets it. */
  barlineStyle?: BarlineStyle;
  /** Paged viewer only: the row that gets the metronome dot. Print never sets it. */
  markedRow?: SongbookRowMark | null;
  /** Paged viewer only: tap a row to arm / start from it. Print never sets it. */
  onRowTap?: (measureStart: number) => void;
  /** The chords view only (#1087): square rows, each bar a grid cell of equal
   *  width, `barsPerRow` to a row, laid out in `columns` columns in place of
   *  `geometry.columns`. Print never sets it; unset, the markup is unchanged. */
  squareRows?: { barsPerRow: number; columns: number };
  updatedAt?: string;
  /** Extra class names for the `.sb-sheet` element. */
  className?: string;
  /** Merged after the sheet's own inline variables (the paged viewer sizes the page here). */
  style?: CSSProperties;
}): ReactNode {
  const bars = barlineStyle ? barlinesShown(barlineStyle) : !!showBarlines;
  const sheetClass = [className, 'sb-sheet', barlineStyle === 'chords' ? 'sb-bars-chords' : '', squareRows ? 'sb-square' : '']
    .filter(Boolean)
    .join(' ');
  const blocks = useMemo(() => flattenSongbookBlocks(chart), [chart]);
  const metaParts = useMemo(() => songbookMetaParts(chart), [chart]);
  // For one render after the chart changes, `layout` can still describe the
  // previous chart; a block index this chart no longer has is skipped.
  const pageBlockIdxs = (layout.pages[pageIndex] ?? []).filter(i => blocks[i] !== undefined);
  // Sections that fit one column, judged as the packing judged them; none
  // when the layout split sections to keep its type step and page count.
  const wholeEnds = useMemo(
    () => layout.wholeSections
      ? wholeSectionEnds(
          blocks.map((b, i) => ({ height: layout.blockHeights[i] ?? 0, keepWithNext: b.kind === 'label' })),
          layout.columnBudget,
        )
      : new Map<number, number>(),
    [blocks, layout.blockHeights, layout.columnBudget, layout.wholeSections],
  );
  const isLetter =
    geometry.pageWidth === LETTER_GEOMETRY.pageWidth &&
    geometry.pageHeight === LETTER_GEOMETRY.pageHeight &&
    geometry.columns === LETTER_GEOMETRY.columns;

  const columnsStyle: Record<string, string | number> = { '--sb-scale': layout.scale };
  // The page shape (`isLetter`, the margins) stays the geometry's; only the
  // column count is the square layout's own.
  const columnCount = squareRows ? squareRows.columns : geometry.columns;
  if (columnCount !== 2) columnsStyle['--sb-column-count'] = columnCount;
  if (squareRows) columnsStyle['--sb-bars-per-row'] = squareRows.barsPerRow;
  // A page with its own margins (the phone page, #728) sets them here; the
  // stylesheet's defaults are the fixed letter/iPad values.
  const insetStyle: Record<string, string> = geometry.inset
    ? {
        '--sb-inset-top': `${geometry.inset.top}px`,
        '--sb-inset-side': `${geometry.inset.side}px`,
        '--sb-inset-bottom': `${geometry.inset.bottom}px`,
      }
    : {};

  return (
    // Non-letter pages pin the unit to what 1cqw is on the letter page, so
    // type is the same size on every page shape.
    <div
      className={sheetClass}
      style={isLetter && !style ? undefined : { ...(isLetter ? {} : { ['--sb-unit' as string]: `${SONGBOOK_UNIT_PX}px` }), ...insetStyle, ...style }}
    >
      <div className="sb-sheet-inner">
        <SongbookHeader title={chart.title} metaParts={metaParts} />
        {/* Continuation pages top-align — a sparse spill page floats
            mid-sheet under the single-page centered setting. */}
        <div className={pageIndex === 0 ? 'sb-stage' : 'sb-stage sb-stage-continuation'}>
          {/* The numbers this page was packed with (#864), so a browser test
              can check that every page break was needed. */}
          <div
            className="sb-columns"
            style={columnsStyle}
            data-column-budget={layout.columnBudget}
            data-block-heights={pageBlockIdxs.map(i => layout.blockHeights[i] ?? 0).join(',')}
            data-whole-sections={layout.wholeSections ? 'true' : 'false'}
          >
            {renderKeptBlocks(pageBlockIdxs, blocks, wholeEnds, bars, { markedRow, onRowTap }, !!squareRows, squareRows ? layout.squeezes : undefined, squareRows?.barsPerRow)}
          </div>
        </div>
        {pageIndex === layout.pages.length - 1 && <SongbookFooter text={songbookFooterText(updatedAt)} />}
      </div>
    </div>
  );
}
