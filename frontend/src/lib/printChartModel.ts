/**
 * Print chart model (#258) — flattens a ParsedChart into a layout-agnostic
 * row/cell shape that the songbook layout engine turns into markup, for the
 * paged viewer and for print (#786). Deliberately reuses the same
 * transposition, chord-display, and chord/lyric alignment logic the
 * interactive ChartPreview uses (chartParser.ts / chordLyricAlign.ts) so
 * print output can never drift from what's on screen.
 */
import type { ParsedChart, ChartLine, Measure, Annotation } from '@/types/songwriter';
import { prettyChord, transposeChord } from './chartParser';
import { alignLyricToSlots } from './chordLyricAlign';
import { toMeasures } from '@/components/chartRendering';
import { sameKey } from '@/utils/keyMode';
import { numeralChordDisplay, parseNumeralKey, type ChordNames } from './chordNumerals';

export interface PrintChordDisplay {
  root: string;
  quality: string;
  bass?: string;
}

/** The glyph drawn before a marked chord, the same three the SongForge
 *  preview draws (chartRendering.tsx, SlotChordContent): a stop "^", a push
 *  ">", a hold "\u25C7". However the hold was typed (three prefixes parse to
 *  it), it is drawn as the one diamond. */
export const CHORD_MARK_GLYPH: Record<Annotation, string> = { stop: '^', push: '>', hold: '\u25C7' };

export interface PrintCell {
  /** null when this cell is a lyric fragment with no chord above it (the
   *  "leading" text before a caret-aligned lyric's first chord). */
  chord: PrintChordDisplay | null;
  /** The slot's mark as written before its chord (">Em7" is a push): drawn
   *  before the chord, never part of `chord`, so a key change or numerals
   *  leave it alone. Absent on an unmarked chord and on a cell with no chord. */
  annotation?: Annotation;
  /** '' for a chord with no lyric under it (trailing chord-only cell, or a
   *  whole instrumental line — see PrintRow.instrumentalOnly). */
  text: string;
  /** True when this cell continues directly from the previous cell (or the
   *  line's leading text) with no space — a caret split landing mid-word
   *  ("at^tention") or immediately before punctuation ("alone^, ^there").
   *  Renderers must omit the separating space they'd otherwise insert
   *  before such a cell (#258). Undefined/false = normal spacing. */
  noLeadingSpace?: boolean;
  /** Beat-offset marker count from a caret dot marker ("^. words") — mirrors
   *  AlignedLyricSlot.dots (chordLyricAlign.ts). 0/undefined when the
   *  fragment carries no marker. Renderers that overlay the chord above the
   *  lyric (the songbook sheet) apply a proportional offset so the lyric
   *  visibly sits later in the bar, matching the player's beatPadding
   *  (chartRendering.tsx) — see songbookBeatOffsetEm below. Trailing dots
   *  that are lyric punctuation, not a marker ("day ..."), never set this:
   *  alignLyricToSlots only recognizes dots immediately after a caret. */
  dots?: number;
  /** True on the first chord cell of every measure except the first measure
   *  of its row — where a barline would be drawn. Never set on a cell whose
   *  chord is null (a leading lyric fragment). Print does not draw it; the
   *  paged BarStock viewer does, optionally. */
  barBefore?: boolean;
}

export type PrintRow =
  | {
      kind: 'line';
      cells: PrintCell[];
      instrumentalOnly: boolean;
      /** 0-indexed measure this row starts on, counted across the whole chart
       *  in reading order — same convention as engineMeasureStart in
       *  chartRendering.tsx. */
      measureStart: number;
      /** Number of measures on this row. */
      measureCount: number;
    }
  | { kind: 'note'; text: string }
  | { kind: 'break' };

export interface PrintSection {
  label: string;
  rows: PrintRow[];
}

export interface PrintChart {
  title: string;
  composer: string | null;
  /** Display-formatted key, e.g. "C", "D♭m" — caller formats via formatKey(). */
  key: string;
  tempoBpm: number | null;
  timeSignature: string | null;
  sections: PrintSection[];
}

/** A slot's chord as the page draws it: letters (transposed to the view key) or numerals (#1074). */
type ChordCellFn = (chord: string) => PrintChordDisplay;

/**
 * Raw (structural) pairing of a section's lines — which bars line goes with
 * which lyrics line, before any chord-display/transposition is applied.
 * Exported (via pairChartSections below) so a test can walk the exact same
 * row-for-row structure printChartModel uses and render the player's own
 * ChordLyricPair against the identical (measures, lyric) input for a
 * print/player consistency check (#258) — without duplicating this pairing
 * logic a second time in the test.
 */
export type PairedEntry =
  | { kind: 'pair'; measures: Measure[]; lyric: string }
  | { kind: 'chordOnly'; measures: Measure[] }
  | { kind: 'note'; content: string }
  | { kind: 'break' };

/** Mirrors chartRendering.tsx's renderLines: walks a section's own lines,
 *  pairing a 'bars' line with an immediately-following 'lyrics' line. */
function pairLinesFromLines(lines: ChartLine[]): PairedEntry[] {
  const out: PairedEntry[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.type === 'bars') {
      const measures = toMeasures(l);
      const next = lines[i + 1];
      if (next?.type === 'lyrics') {
        out.push({ kind: 'pair', measures, lyric: next.content });
        i += 2;
      } else {
        out.push({ kind: 'chordOnly', measures });
        i += 1;
      }
    } else if (l.type === 'break') {
      out.push({ kind: 'break' });
      i += 1;
    } else {
      out.push({ kind: 'note', content: l.content });
      i += 1;
    }
  }
  return out;
}

/** Mirrors chartRendering.tsx's renderPairs: pairs an inherited chord line
 *  (from a prior same-label section) with this section's own content lines
 *  by index — used when a section repeats a label with no bar lines of its
 *  own (e.g. "[1.1]" inheriting from "[1]"). */
function pairLinesFromPairs(chordLines: ChartLine[], contentLines: ChartLine[]): PairedEntry[] {
  const n = Math.max(chordLines.length, contentLines.length);
  const out: PairedEntry[] = [];
  for (let i = 0; i < n; i++) {
    const cl = chordLines[i];
    const ll = contentLines[i];
    const clHasBars = cl?.type === 'bars';

    if (clHasBars && ll?.type === 'lyrics') {
      out.push({ kind: 'pair', measures: toMeasures(cl), lyric: ll.content });
      continue;
    }
    if (clHasBars) {
      out.push({ kind: 'chordOnly', measures: toMeasures(cl) });
      continue;
    }
    if (ll) {
      if (ll.type === 'break') { out.push({ kind: 'break' }); continue; }
      if (ll.type === 'bars') { out.push({ kind: 'chordOnly', measures: toMeasures(ll) }); continue; }
      out.push({ kind: 'note', content: ll.content });
    }
  }
  return out;
}

/**
 * The same section filtering/pairing buildPrintChart uses, exposed
 * independently of chord display — for the print/player consistency test
 * (#258) and any other caller that needs the raw structure.
 */
export function pairChartSections(chart: ParsedChart): { label: string; entries: PairedEntry[] }[] {
  return chart.sections
    .filter(section => section.lines.length > 0 || !!section.inheritedChords)
    .map(section => ({
      label: section.name,
      entries: section.inheritedChords
        ? pairLinesFromPairs(section.inheritedChords, section.lines)
        : pairLinesFromLines(section.lines),
    }));
}

function chordLyricRow(measures: Measure[], lyric: string, chordCell: ChordCellFn, measureStart: number): PrintRow {
  const { leading, slots } = alignLyricToSlots(measures, lyric);
  const cells: PrintCell[] = [];
  const trimmedLeading = leading.trim();
  if (trimmedLeading) cells.push({ chord: null, text: trimmedLeading });

  let slotIdx = 0;
  for (const [measureIdx, measure] of measures.entries()) {
    for (const [slotIdxInMeasure, slot] of measure.slots.entries()) {
      const fragment = slots[slotIdx]?.fragment ?? '';
      const noLeadingSpace = slots[slotIdx]?.noLeadingSpace ?? false;
      const dots = slots[slotIdx]?.dots ?? 0;
      cells.push({
        chord: chordCell(slot.chord),
        ...(slot.annotation && { annotation: slot.annotation }),
        text: fragment,
        noLeadingSpace,
        dots,
        barBefore: measureIdx > 0 && slotIdxInMeasure === 0,
      });
      slotIdx++;
    }
  }
  return { kind: 'line', cells, instrumentalOnly: false, measureStart, measureCount: measures.length };
}

/**
 * Print-side equivalent of the player's beat-offset `beatPadding`
 * (chartRendering.tsx: `2 + dots * 12`px, applied as `.bs-lyric`'s
 * padding-left). Expressed in `em` — relative to `.sb-lyric`'s own
 * font-size — rather than a fixed pixel value, so the offset scales
 * automatically with the songbook's density ladder (SONGBOOK_SCALE_LADDER)
 * instead of becoming disproportionate at the smallest print step the way a
 * fixed px value borrowed from the on-screen player would. The exact
 * constants aren't a px-for-px port of the player's — they only need to
 * preserve the same visual relationship: no offset at dots === 0, and a
 * measurably larger rightward push for each additional beat.
 *
 * Applied as `margin-left`, not `padding-left`, on the print side: `.sb-lyric`
 * is a plain inline `<span>` (no border/background, so the two are visually
 * identical there) and, unlike padding, a margin actually shifts an inline
 * element's own layout box — the mechanism getBoundingClientRect measures —
 * where padding only shifts the glyphs drawn *inside* an unmoved box.
 *
 * Returns undefined (no inline style) at dots <= 0.
 */
export function songbookBeatOffsetEm(dots: number): string | undefined {
  if (dots <= 0) return undefined;
  return `${(0.15 + dots * 0.9).toFixed(2)}em`;
}

/**
 * A line row's cells grouped one group per bar (#1087, the chords view's
 * square rows): a new bar starts at each cell with `barBefore`, and the row's
 * first cell always starts the first bar, so a leading lyric fragment (no
 * chord, never `barBefore`) rides in the first bar. Every cell lands in
 * exactly one group, in order. An empty row gives [].
 */
export function splitRowIntoMeasures(cells: PrintCell[]): PrintCell[][] {
  const groups: PrintCell[][] = [];
  for (const [i, cell] of cells.entries()) {
    if (i === 0 || cell.barBefore) groups.push([cell]);
    else groups[groups.length - 1].push(cell);
  }
  return groups;
}

function chordOnlyRow(measures: Measure[], chordCell: ChordCellFn, measureStart: number): PrintRow {
  const cells: PrintCell[] = [];
  for (const [measureIdx, measure] of measures.entries()) {
    for (const [slotIdxInMeasure, slot] of measure.slots.entries()) {
      cells.push({
        chord: chordCell(slot.chord),
        ...(slot.annotation && { annotation: slot.annotation }),
        text: '',
        barBefore: measureIdx > 0 && slotIdxInMeasure === 0,
      });
    }
  }
  return { kind: 'line', cells, instrumentalOnly: true, measureStart, measureCount: measures.length };
}

function noteRow(content: string): PrintRow {
  return { kind: 'note', text: content.replace(/\^/g, '') };
}

function entryToRow(entry: PairedEntry, chordCell: ChordCellFn, measureStart: number): PrintRow {
  switch (entry.kind) {
    case 'pair': return chordLyricRow(entry.measures, entry.lyric, chordCell, measureStart);
    case 'chordOnly': return chordOnlyRow(entry.measures, chordCell, measureStart);
    case 'note': return noteRow(entry.content);
    case 'break': return { kind: 'break' };
  }
}

export interface BuildPrintChartOptions {
  title: string;
  composer: string | null;
  /** Currently-displayed key (chart format, e.g. "Db") — same value ChartPreview
   *  receives as `viewKey`. */
  viewKey: string;
  /** Fallback key when the chart has no Key: header (chart format). */
  defaultKey: string;
  /** #197: the concert key, chart form, when `viewKey` is a WRITTEN key (the
   *  BarStock viewer drawing written pitch for a transposing instrument).
   *  Given and not the same key as `viewKey`, the header reads
   *  "Key of D (Concert C)"; absent, "Key of D" as before. The chords are
   *  transposed to `viewKey` either way. */
  concertKey?: string;
  tempoBpm: number | null;
  timeSignature: string | null;
  /** Display-formats a key for the header (project's formatKey from types/catalog). */
  formatKey: (key: string) => string;
  /** #1074: the reader's per-song choice from Your view. `numerals` draws each
   *  root (and slash bass) as a numeral of the chart's header key, the same in
   *  every view key; a chart with no usable `Key:` header stays in letters.
   *  Absent: letters. */
  chordNames?: ChordNames;
  /** 2026-12-24: the reader's personal setting. With numerals, minor, diminished
   *  and half-diminished chords draw a lower-case numeral (iim7). No effect in
   *  letters. Absent: upper case. */
  lowercaseMinorNumerals?: boolean;
}

/**
 * Build the layout-agnostic print model from a parsed chart, applying the
 * same transpose-on-view-key logic as ChartPreview (chartRendering.tsx).
 */
export function buildPrintChart(chart: ParsedChart, opts: BuildPrintChartOptions): PrintChart {
  const fromKey = chart.key || opts.defaultKey || 'C';
  const activeKey = opts.viewKey || fromKey;
  const shouldTranspose = activeKey !== fromKey && !!chart.key;
  // #1074: numerals count the chart as written against its header key, so
  // they are the same in every view key (and never depend on how the
  // transposer spells a chromatic root in the new key).
  const numeralKey = opts.chordNames === 'numerals' ? parseNumeralKey(chart.key) : null;
  const chordCell: ChordCellFn = numeralKey
    ? (chord) => numeralChordDisplay(chord, numeralKey, { lowercaseMinor: opts.lowercaseMinorNumerals })
    : (chord) => prettyChord(shouldTranspose ? transposeChord(chord, fromKey, activeKey) : chord);

  // One running measure counter across every section, never reset — matches
  // ChartPreview, which threads measureCount through renderLines/renderPairs.
  let measureCount = 0;
  const sections: PrintSection[] = pairChartSections(chart).map(({ label, entries }) => {
    const rows: PrintRow[] = [];
    for (const entry of entries) {
      rows.push(entryToRow(entry, chordCell, measureCount));
      if (entry.kind === 'pair' || entry.kind === 'chordOnly') measureCount += entry.measures.length;
    }
    return { label, rows };
  });

  return {
    title: opts.title,
    composer: opts.composer,
    key: opts.concertKey && !sameKey(opts.concertKey, activeKey)
      ? `${opts.formatKey(activeKey)} (Concert ${opts.formatKey(opts.concertKey)})`
      : opts.formatKey(activeKey),
    tempoBpm: opts.tempoBpm,
    timeSignature: opts.timeSignature,
    sections,
  };
}
