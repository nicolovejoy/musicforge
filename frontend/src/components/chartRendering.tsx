import { choiceClasses } from './ui/choiceClasses';
/* eslint-disable react-refresh/only-export-components */
/**
 * Shared chart rendering components for barstock (BarStock chord chart) songs.
 * Extracted from SongwriterView — used by both the songwriter preview and BarstockViewer.
 *
 * Rendering approach:
 * - Each bars line is a flex row of equal-ish-width measure divs
 * - Lyrics use proportional font (primary read), chords use monospaced (annotations)
 * - "Spacing" slider blends between natural text-width (0%) and equal-width grid (100%)
 * - Trimmed barlines between measures, toggleable
 * - Measure numbers on first measure of each line
 */
import { useRef, useLayoutEffect, useCallback, type RefObject } from 'react';
import type { ParsedChart, ChartLine, Measure } from '@/types/songwriter';
import { prettyChord, transposeChord, validateChord } from '@/lib/chartParser';
import { fitLyricLine } from '@/lib/barstockLineFit';
import { alignLyricToSlots, flowLyricText } from '@/lib/chordLyricAlign';
import { sameKey, withModeOf } from '@/utils/keyMode';

const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

// LilyPond key name → chart display format (ASCII accidentals)
const LILY_TO_CHART: Record<string, string> = {
  c: 'C', cs: 'Db', df: 'Db', d: 'D', ds: 'Eb', ef: 'Eb',
  e: 'E', f: 'F', fs: 'F#', gf: 'Gb', g: 'G', gs: 'Ab',
  af: 'Ab', a: 'A', as: 'Bb', bf: 'Bb', b: 'B',
};

/** Convert any key format to chart display key (e.g. "ef"→"Eb", "ab"→"Ab", "Ab"→"Ab").
 *  Minor-aware (#240): reads now hand this the canonical API form, so "efm"
 *  must render "Ebm" rather than falling through to "Efm". */
export function lilyToChartKey(key: string): string {
  const lower = key.toLowerCase();
  if (LILY_TO_CHART[lower]) return LILY_TO_CHART[lower];
  if (lower.length > 1 && lower.endsWith('m')) {
    const root = LILY_TO_CHART[lower.slice(0, -1)];
    if (root) return `${root}m`;
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// --- Defaults & exports ---

/** Text scale steps: index is the scale level (0-6), value is the CSS font-size multiplier. */
const TEXT_SCALES = [0.85, 0.95, 1.0, 1.1, 1.3, 1.6, 2.0] as const;
const COLUMN_WIDTHS = [360, 400, 420, 480, 560, 680, 840] as const;

export const TEXT_SCALE_DEFAULT = 6; // index into TEXT_SCALES (2.0x) — the same 2× default the retired iOS app used for barstock
export const TEXT_SCALE_MIN = 0;
export const TEXT_SCALE_MAX = TEXT_SCALES.length - 1;
export const SPACING_DEFAULT = 40;   // 0-100, blends text-flow ↔ equal grid
export const BARLINES_DEFAULT = true;

// --- Atomic rendering components ---

export function PrettyChordSpan({ displayed }: { displayed: string }) {
  const { root, quality, bass } = prettyChord(displayed);

  // Every quality renders the same shape — root, then the whole quality as a
  // superscript ("Dmin" matches "Gmaj7"). As in the retired iOS app's PrettyChordView, which
  // has no minor special case; the old web-only minor split rendered "Dm"
  // with a stray superscript "in".
  return (
    <>
      <span>{root}</span>
      {quality && <sup className="text-[0.65em]">{quality}</sup>}
      {bass && <span>/{bass}</span>}
    </>
  );
}

export function LyricLine({ content, className, rowNum }: { content: string; className?: string; rowNum?: number }) {
  return (
    <p
      className={className ?? "text-chart-lead text-base print:text-gray-800"}
      {...(rowNum != null ? { 'data-row-num': rowNum } : {})}
    >
      {content.replace(/\^/g, '')}
    </p>
  );
}

/** Convert legacy chords[] to measures structure for backward compat.
 *  Exported for the print renderers (#258), which build their own row model
 *  from the same ParsedChart shape. */
export function toMeasures(line: { measures?: Measure[]; chords?: string[] }): Measure[] {
  return line.measures ?? line.chords?.map(c => ({ slots: [{ chord: c }] }) as Measure) ?? [];
}

function SlotChordContent({ chord, annotation, displayChord, onFixChord }: {
  chord: string;
  annotation?: string;
  displayChord: (c: string) => string;
  onFixChord?: (o: string, r: string) => void;
}) {
  const warning = onFixChord ? validateChord(chord) : null;
  const isSlash = chord === '/';
  return (
    <div className="font-mono font-semibold text-[0.75em] text-chart-chord whitespace-nowrap mb-px min-h-[1.1em] print:text-black">
      {annotation === 'stop' && <span className="text-[0.7em] text-amber-500 mr-px print:text-gray-700">^</span>}
      {annotation === 'push' && <span className="text-[0.7em] text-amber-500 mr-px print:text-gray-700">{'>'}</span>}
      {/* The hold diamond is an outline, too faint in a lighter ink: no colour of its own, so it is the chord's (ruled 2026-12-26). */}
      {annotation === 'hold' && <span className="text-[0.7em] mr-px">{'\u25C7'}</span>}
      {isSlash
        ? <span className="text-chart-slash print:text-gray-700">/</span>
        : <PrettyChordSpan displayed={displayChord(chord)} />
      }
      {warning?.suggestions[0] && onFixChord && (
        <span className="flex items-center text-[10px] text-yellow-500 normal-case font-normal print:hidden">
          → {warning.suggestions[0]}
          <button onClick={() => onFixChord(chord, warning.suggestions[0])}
            className="text-[10px] text-yellow-400 underline cursor-pointer ml-1">fix</button>
        </span>
      )}
    </div>
  );
}

export function BarsLine({
  measures: measuresProp,
  chords,
  displayChord,
  onFixChord,
  lineNum,
  rowNum,
  measureStart,
  engineMeasureStart,
  isActive,
  onLineClick,
}: {
  measures?: Measure[];
  chords?: string[];
  displayChord: (chord: string) => string;
  onFixChord?: (original: string, replacement: string) => void;
  lineNum?: number;
  /** Scroll-follow source-row ordinal (2026-08-16 redesign §3), stamped as
   *  data-row-num. Independent of lineNum, which counts only measure-bearing
   *  lines — see lib/chartRows.ts. */
  rowNum?: number;
  measureStart?: number;
  /** #186 A2: 0-indexed engine-measure offset of this line's first measure
   *  (MetronomeEngine.songMeasure convention), stamped as data-measure-start
   *  so BarstockViewer can map a playing measure back to a rendered line
   *  without re-deriving the chart's line/measure structure. */
  engineMeasureStart?: number;
  /** #186 A2: true while the metronome's ball is on this line. */
  isActive?: boolean;
  onLineClick?: (measureStart: number) => void;
}) {
  const measures = measuresProp ?? chords?.map(c => ({ slots: [{ chord: c }] }) as Measure) ?? [];
  return (
    <div
      className="bs-chart-line flex mb-1 break-inside-avoid"
      {...(lineNum != null ? { 'data-line-num': lineNum } : {})}
      {...(rowNum != null ? { 'data-row-num': rowNum } : {})}
      {...(engineMeasureStart != null ? { 'data-measure-start': engineMeasureStart } : {})}
      {...(onLineClick && engineMeasureStart != null
        ? { onClick: () => onLineClick(engineMeasureStart), style: { cursor: 'pointer' } }
        : {})}
    >
      {/* Red-dot gutter: the leader renders it on every line (onLineClick set,
          for consistent tap targets); a follower has no onLineClick, so render
          the gutter only on the active line — the dot itself is zero-width and
          absolutely positioned, so a missing gutter shifts nothing (#186 A4). */}
      {(onLineClick || isActive) && (
        <span className="relative w-0 shrink-0 print:hidden" aria-hidden="true">
          {isActive && <span className="absolute -left-2.5 top-1.5 w-2 h-2 rounded-full bg-red-500" />}
        </span>
      )}
      {measureStart != null && <span className="bs-measure-num">{measureStart}</span>}
      {measures.map((measure, mi) => (
        <div key={mi} className="bs-measure">
          {measure.slots.map((slot, si) => (
            <div key={si} className="bs-slot">
              <SlotChordContent chord={slot.chord} annotation={slot.annotation} displayChord={displayChord} onFixChord={onFixChord} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ChordLyricPair({
  measures: measuresProp, chords, lyric, displayChord, onFixChord, lineNum, rowNum, measureStart,
  engineMeasureStart, isActive, onLineClick,
}: {
  measures?: Measure[];
  chords?: string[];
  lyric: string;
  displayChord: (chord: string) => string;
  onFixChord?: (original: string, replacement: string) => void;
  lineNum?: number;
  /** #271 rebuild: see BarsLine.rowNum. */
  rowNum?: number;
  measureStart?: number;
  /** #186 A2: see BarsLine.engineMeasureStart. */
  engineMeasureStart?: number;
  isActive?: boolean;
  onLineClick?: (measureStart: number) => void;
}) {
  const measures = measuresProp ?? chords?.map(c => ({ slots: [{ chord: c }] }) as Measure) ?? [];
  const totalSlots = measures.reduce((sum, m) => sum + m.slots.length, 0);
  const hasCarets = lyric.includes('^');

  // Alignment (caret pinning vs. even word-split, #129 overflow merge) lives
  // in the pure chordLyricAlign helper, shared with the print renderers.
  const { leading, slots: alignedSlots } = alignLyricToSlots(measures, lyric);
  const aligned = alignedSlots.map(s => s.fragment);
  const dotCounts = alignedSlots.map(s => s.dots);

  // Map flat aligned array into per-measure groups
  let slotIdx = 0;

  return (
    <div
      className="bs-chart-line flex mb-1 pt-1 break-inside-avoid"
      {...(lineNum != null ? { 'data-line-num': lineNum } : {})}
      {...(rowNum != null ? { 'data-row-num': rowNum } : {})}
      {...(engineMeasureStart != null ? { 'data-measure-start': engineMeasureStart } : {})}
      {...(onLineClick && engineMeasureStart != null
        ? { onClick: () => onLineClick(engineMeasureStart), style: { cursor: 'pointer' } }
        : {})}
    >
      {/* Red-dot gutter: the leader renders it on every line (onLineClick set,
          for consistent tap targets); a follower has no onLineClick, so render
          the gutter only on the active line — the dot itself is zero-width and
          absolutely positioned, so a missing gutter shifts nothing (#186 A4). */}
      {(onLineClick || isActive) && (
        <span className="relative w-0 shrink-0 print:hidden" aria-hidden="true">
          {isActive && <span className="absolute -left-2.5 top-1.5 w-2 h-2 rounded-full bg-red-500" />}
        </span>
      )}
      {measureStart != null && <span className="bs-measure-num">{measureStart}</span>}
      {/* Pickup words sit on the lyric baseline: pb-1 mirrors .bs-measure's
          4px bottom padding and leading-snug matches the lyric line-height,
          so bottom-alignment (self-end) lands the glyphs on the same line.
          The reflow scales .bs-lead with its line's .bs-lyric shrink. */}
      {leading && <span className="bs-lead text-chart-lead self-end pb-1 leading-snug shrink-0 print:text-gray-700 text-[0.85em]">{leading}</span>}
      {measures.map((measure, mi) => (
        <div key={mi} className="bs-measure">
          {measure.slots.map((slot, si) => {
            const fragment = aligned[slotIdx] ?? '';
            const dots = dotCounts[slotIdx] ?? 0;
            const globalIdx = slotIdx;
            slotIdx++;
            // Beat-offset padding: each dot = one beat of offset within the bar
            // Default small padding (2px) for all caret-aligned lyrics so chords
            // sit slightly before text, not directly on the first letter
            // Each dot = ~12px offset (subtle but visible gap between chord and text)
            const beatPadding = hasCarets ? `${2 + dots * 12}px` : undefined;
            return (
              <div key={si} className="bs-slot">
                <SlotChordContent chord={slot.chord} annotation={slot.annotation} displayChord={displayChord} onFixChord={onFixChord} />
                <div className="bs-lyric text-chart-lyric leading-snug print:text-gray-900 text-[0.85em]" style={beatPadding ? { paddingLeft: beatPadding } : undefined}>
                  {fragment}{!hasCarets && globalIdx < totalSlots - 1 ? ' ' : ''}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {/* #267 lyrics-only: the same line as one flowing text row. Hidden in
          chords mode (CSS .bs-flow); in .bs-lyrics-only it replaces the slot
          layout entirely — sizing lyrics against slots whose chords are
          invisible is what produced ragged per-line fonts. Deliberately NOT
          .bs-lyric, so the shrink reflow never touches it. */}
      {(() => {
        const flow = flowLyricText(leading, alignedSlots);
        return flow ? <div className="bs-flow leading-snug text-chart-lyric">{flow}</div> : null;
      })()}
    </div>
  );
}

// --- Layout helpers ---

type DisplayChordFn = (c: string) => string;
type FixChordFn = ((o: string, r: string) => void) | undefined;

/** #186 A2: ball-tracking props threaded down to BarsLine/ChordLyricPair.
 *  Optional and undefined for every existing caller (SongwriterView) — only
 *  BarstockViewer wires these, so nothing else changes behavior. */
interface BallProps {
  activeLineNum?: number | null;
  onLineClick?: (measureStart: number) => void;
}

function renderLines(lines: ChartLine[], df: DisplayChordFn, ff: FixChordFn, startLine = 0, startMeasure = 0, ball: BallProps = {}, startRow = 0): [React.ReactNode[], number, number, number] {
  const out = [];
  let lineNum = startLine;
  let measureCount = startMeasure;
  let rowNum = startRow;
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.type === 'bars') {
      lineNum++;
      rowNum++;
      const measures = toMeasures(l);
      const ms = measureCount + 1;
      const engineMeasureStart = measureCount;
      measureCount += measures.length;
      const isActive = ball.activeLineNum === lineNum;
      const next = lines[i + 1];
      if (next?.type === 'lyrics') {
        out.push(<ChordLyricPair key={i} measures={measures} lyric={next.content} displayChord={df} onFixChord={ff} lineNum={lineNum} rowNum={rowNum} measureStart={ms} engineMeasureStart={engineMeasureStart} isActive={isActive} onLineClick={ball.onLineClick} />);
        i += 2;
      } else {
        out.push(<BarsLine key={i} measures={measures} displayChord={df} onFixChord={ff} lineNum={lineNum} rowNum={rowNum} measureStart={ms} engineMeasureStart={engineMeasureStart} isActive={isActive} onLineClick={ball.onLineClick} />);
        i += 1;
      }
    } else if (l.type === 'break') {
      rowNum++;
      out.push(<div key={i} className="h-3" data-row-num={rowNum} />);
      i += 1;
    } else {
      rowNum++;
      out.push(<LyricLine key={i} content={l.content} rowNum={rowNum} />);
      i += 1;
    }
  }
  return [out, lineNum, measureCount, rowNum];
}

function renderPairs(chordLines: ChartLine[], contentLines: ChartLine[], df: DisplayChordFn, ff: FixChordFn, startLine = 0, startMeasure = 0, ball: BallProps = {}, startRow = 0): [React.ReactNode[], number, number, number] {
  let lineNum = startLine;
  let measureCount = startMeasure;
  let rowNum = startRow;
  const n = Math.max(chordLines.length, contentLines.length);
  const out = Array.from({ length: n }, (_, i) => {
    const cl = chordLines[i];
    const ll = contentLines[i];
    const clHasBars = cl?.type === 'bars';
    if (clHasBars && ll?.type === 'lyrics') {
      lineNum++;
      rowNum++;
      const measures = toMeasures(cl);
      const ms = measureCount + 1;
      const engineMeasureStart = measureCount;
      measureCount += measures.length;
      return <ChordLyricPair key={i} measures={measures} lyric={ll.content} displayChord={df} onFixChord={ff} lineNum={lineNum} rowNum={rowNum} measureStart={ms} engineMeasureStart={engineMeasureStart} isActive={ball.activeLineNum === lineNum} onLineClick={ball.onLineClick} />;
    }
    if (clHasBars) {
      lineNum++;
      rowNum++;
      const measures = toMeasures(cl);
      const ms = measureCount + 1;
      const engineMeasureStart = measureCount;
      measureCount += measures.length;
      return <BarsLine key={`c${i}`} measures={measures} displayChord={df} onFixChord={ff} lineNum={lineNum} rowNum={rowNum} measureStart={ms} engineMeasureStart={engineMeasureStart} isActive={ball.activeLineNum === lineNum} onLineClick={ball.onLineClick} />;
    }
    if (ll) {
      if (ll.type === 'break') {
        rowNum++;
        return <div key={`l${i}`} className="h-3" data-row-num={rowNum} />;
      }
      if (ll.type === 'bars') {
        lineNum++;
        rowNum++;
        const measures = toMeasures(ll);
        const ms = measureCount + 1;
        const engineMeasureStart = measureCount;
        measureCount += measures.length;
        return <BarsLine key={`l${i}`} measures={measures} displayChord={df} onFixChord={ff} lineNum={lineNum} rowNum={rowNum} measureStart={ms} engineMeasureStart={engineMeasureStart} isActive={ball.activeLineNum === lineNum} onLineClick={ball.onLineClick} />;
      }
      rowNum++;
      return <LyricLine key={`l${i}`} content={ll.content} rowNum={rowNum} />;
    }
    return null;
  }).filter(Boolean);
  return [out, lineNum, measureCount, rowNum];
}

// --- Spacing reflow hook ---

function useSpacingReflow(containerRef: RefObject<HTMLDivElement | null>, spacing: number, deps: unknown[]) {
  const reflow = useCallback(() => {
    if (!containerRef.current) return;
    const balance = spacing / 100;
    const lines = containerRef.current.querySelectorAll<HTMLElement>('.bs-chart-line');

    // Shared pickup gutter: every line reserves the chart's widest pickup
    // (.bs-lead) so measure 1 starts at the same x on every line — otherwise
    // each pickup shoves its own line's barline grid right by its width.
    // Pickups right-align in the gutter, flush against their barline. Widths
    // are taken at nominal font (reset first) so a shrunk line's gutter
    // matches its neighbors'.
    const allLeads = Array.from(containerRef.current.querySelectorAll<HTMLElement>('.bs-lead'));
    allLeads.forEach(el => { el.style.fontSize = ''; el.style.minWidth = ''; });
    const leadGutter = allLeads.reduce((m, el) => Math.max(m, el.offsetWidth), 0);
    allLeads.forEach(el => {
      el.style.minWidth = `${leadGutter}px`;
      el.style.textAlign = 'right';
    });

    // Lyrics-only flow rows: ONE chart-wide scale so every row keeps the
    // same size (the whole point of flow mode) while the longest row still
    // fits on one line. Per-row scaling would reintroduce ragged fonts;
    // fixed 1.3em let long rows wrap. Inline base must be 1.3 (the
    // .bs-lyrics-only stylesheet base) — same inline-vs-stylesheet trap as
    // the lyric shrink. Below the floor, rows wrap rather than clip.
    const visibleFlows = Array.from(containerRef.current.querySelectorAll<HTMLElement>('.bs-flow'))
      .filter(el => el.offsetParent !== null);
    if (visibleFlows.length > 0) {
      const FLOW_FLOOR = 0.6; // parity with the lyric fit floor (#129)
      visibleFlows.forEach(el => { el.style.fontSize = ''; el.style.whiteSpace = 'nowrap'; });

      // Converge on the scale instead of computing it in one shot: text
      // width doesn't scale perfectly linearly with font-size (glyph
      // advances get hinted/rounded per size, and a webfont mid-swap has
      // different metrics than whatever fallback was active a moment
      // earlier), so a ratio computed once from the nominal width can
      // land scrollWidth exactly ON clientWidth with zero margin — fine on
      // the font that produced the ratio, overflowing by a few px on any
      // other. Re-measuring the REAL rendered width after each guess and
      // correcting catches that regardless of which font is active.
      let scale = 1;
      for (let i = 0; i < 6; i++) {
        let worst = 1;
        visibleFlows.forEach(el => {
          if (el.scrollWidth > el.clientWidth && el.scrollWidth > 0) {
            worst = Math.min(worst, el.clientWidth / el.scrollWidth);
          }
        });
        if (worst >= 1 || scale <= FLOW_FLOOR) break;
        scale = Math.max(scale * worst, FLOW_FLOOR);
        visibleFlows.forEach(el => { el.style.fontSize = `${(1.3 * scale).toFixed(3)}em`; });
      }
      // Below the floor, wrap rather than clip — but only if the floor
      // genuinely isn't enough; last measurement above already reflects it.
      const wraps = visibleFlows.some(el => el.scrollWidth > el.clientWidth);
      visibleFlows.forEach(el => {
        if (scale >= 1) el.style.fontSize = '';
        el.style.whiteSpace = wraps ? 'normal' : 'nowrap';
      });
    }

    lines.forEach(line => {
      const measures = line.querySelectorAll<HTMLElement>(':scope > .bs-measure');
      const n = measures.length;
      if (n === 0) return;

      // Reset lyrics to nominal (and unwrapped) before measuring so a
      // previous pass's shrink doesn't skew the natural widths. The pickup
      // span (.bs-lead) isn't a fit input — it has no slot — but it scales
      // with the line, or it renders larger than the words beside it.
      // (Lead font reset already happened in the gutter pass above.)
      const lyricEls = Array.from(line.querySelectorAll<HTMLElement>('.bs-lyric'));
      const leadEls = Array.from(line.querySelectorAll<HTMLElement>('.bs-lead'));
      lyricEls.forEach(el => {
        el.style.fontSize = '';
        el.style.whiteSpace = 'nowrap';
        el.style.overflow = '';
      });

      // Lines without a pickup pad by the gutter so their grid still aligns.
      const syntheticPad = leadEls.length === 0 ? leadGutter : 0;
      line.style.paddingLeft = syntheticPad ? `${syntheticPad}px` : '';

      // Reset to auto to measure natural widths
      measures.forEach(m => { m.style.width = 'auto'; m.style.flex = 'none'; });

      const naturalWidths = Array.from(measures).map(m => m.scrollWidth);
      // Subtract non-measure children (leading text, measure numbers) from available width
      const nonMeasureWidth = Array.from(line.children)
        .filter(c => !c.classList.contains('bs-measure'))
        .reduce((sum, c) => sum + (c as HTMLElement).offsetWidth, 0);
      // clientWidth includes our synthetic padding — subtract it back out.
      const lineWidth = line.clientWidth - syntheticPad - nonMeasureWidth;
      const equalWidth = lineWidth / n;

      // Blend: 0% = natural (packed left), 100% = equal (fills line)
      measures.forEach((m, i) => {
        const w = naturalWidths[i] * (1 - balance) + equalWidth * balance;
        m.style.flex = 'none';
        m.style.width = `${w}px`;
      });

      // #129 (as in the retired iOS app's BarstockLineFit): never wrap mid-performance.
      // Shrink the whole line's lyric font uniformly (floor 0.6x), then
      // hard-clip a few trailing letters, wrap only as a last resort.
      // scrollWidth includes the beat-offset paddingLeft, as the retired iOS app did when
      // folding dot padding into the width estimate.
      if (lyricEls.length === 0) return;
      const fit = fitLyricLine(lyricEls.map(el => ({
        fragmentWidth: el.scrollWidth,
        slotWidth: el.parentElement?.clientWidth ?? 0,
        charCount: (el.textContent ?? '').length,
      })));
      lyricEls.forEach(el => {
        if (fit.scale < 1) el.style.fontSize = `${(0.85 * fit.scale).toFixed(3)}em`;
        el.style.whiteSpace = fit.mode === 'scaledWrapped' ? 'normal' : 'nowrap';
        el.style.overflow = fit.mode === 'scaledClipped' ? 'hidden' : '';
      });
      leadEls.forEach(el => {
        if (fit.scale < 1) el.style.fontSize = `${(0.85 * fit.scale).toFixed(3)}em`;
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, spacing, ...deps]);

  useLayoutEffect(() => {
    reflow();
  }, [reflow]);

  // Re-run on resize
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(reflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [containerRef, reflow]);
}

// --- Composite components ---

export function ChartPreview({
  chart, viewKey, defaultKey, onFixChord, textScale, spacing, showBarlines, singleColumn,
  lyricsOnly, activeLineNum, onLineClick,
}: {
  chart: ParsedChart;
  viewKey?: string;
  defaultKey?: string;
  onFixChord?: (original: string, replacement: string) => void;
  textScale?: number;
  spacing?: number;
  showBarlines?: boolean;
  singleColumn?: boolean;
  /** #267 P3: show each line as one flowing lyric row at a uniform size —
   *  CSS (.bs-lyrics-only in index.css) swaps the slot layout for the
   *  always-rendered .bs-flow row; chord-only lines collapse. */
  lyricsOnly?: boolean;
  /** #186 A2: line number (matches data-line-num) the metronome's ball is
   *  currently on — renders a small red dot at that line. Omit entirely
   *  (as SongwriterView does) for no ball tracking. */
  activeLineNum?: number | null;
  /** #186 A2: fires with a line's 0-indexed engine measure when tapped —
   *  BarstockViewer uses this to jump/queue the ball there. */
  onLineClick?: (measureStart: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const ball: BallProps = { activeLineNum, onLineClick };

  const fromKey = chart.key || defaultKey || 'C';
  const activeKey = viewKey || fromKey;
  // Form-insensitive (#275): 'am' and 'Am' are the same key, so neither is a
  // transpose of the other.
  const shouldTranspose = !sameKey(activeKey, fromKey) && !!chart.key;
  const displayChord = (chord: string) =>
    shouldTranspose ? transposeChord(chord, fromKey, activeKey) : chord;

  const scaleIdx = textScale ?? TEXT_SCALE_DEFAULT;
  const scale = TEXT_SCALES[scaleIdx];
  const colWidth = COLUMN_WIDTHS[scaleIdx];
  const sectionGap = `${Math.round(40 * scale)}px`;
  const spacingVal = spacing ?? SPACING_DEFAULT;
  const barlines = showBarlines ?? BARLINES_DEFAULT;

  const sectionElements: React.ReactNode[] = [];
  let lineCount = 0;
  let measureCount = 0;
  // Scroll-follow row space (2026-08-16 redesign §3): every rendered row gets
  // an ordinal, header rows included, threaded across sections. Mirrored by
  // lib/chartRows.ts — the walk here is
  // the one it must agree with.
  let rowCount = 0;
  for (let si = 0; si < chart.sections.length; si++) {
    const section = chart.sections[si];
    // The header row is numbered before its section's lines because that is
    // where it renders. A name with no letters ("[1]", or an unnamed leading
    // section) draws nothing and must not consume an ordinal.
    let headerRow: number | null = null;
    if (/[a-zA-Z]/.test(section.name)) {
      rowCount++;
      headerRow = rowCount;
    }
    let content: React.ReactNode[];
    if (section.inheritedChords) {
      [content, lineCount, measureCount, rowCount] = renderPairs(section.inheritedChords, section.lines, displayChord, onFixChord, lineCount, measureCount, ball, rowCount);
    } else {
      [content, lineCount, measureCount, rowCount] = renderLines(section.lines, displayChord, onFixChord, lineCount, measureCount, ball, rowCount);
    }
    sectionElements.push(
      <div key={si} className="break-inside-avoid" style={{ marginBottom: sectionGap }}>
        {headerRow != null && (
          <h3 className="text-sm font-semibold text-chart-section uppercase tracking-wide mb-1 print:text-gray-900" data-row-num={headerRow}>
            {section.name}
          </h3>
        )}
        {content}
      </div>
    );
  }

  useSpacingReflow(containerRef, spacingVal, [scaleIdx, chart, lyricsOnly]);

  return (
    <div
      ref={containerRef}
      style={{ fontSize: `${scale}rem` }}
      className={`print:!text-base ${barlines ? 'bs-barlines' : ''} ${lyricsOnly ? 'bs-lyrics-only' : ''}`}
    >
      <div
        className="gap-x-6 print:!columns-1"
        style={
          singleColumn
            // #67: single column — cap to a readable width and centre it in the
            // window rather than hugging the left edge full-bleed.
            ? { columns: 1, maxWidth: `${colWidth}px`, marginLeft: 'auto', marginRight: 'auto' }
            : { columns: `${colWidth}px` }
        }
      >
        {sectionElements}
      </div>
      {chart.sections.length === 0 && (
        <p className="text-ink-dim text-sm italic mt-4">Start typing to see a preview</p>
      )}
    </div>
  );
}

/**
 * SongForge authoring key picker. Pitches only — the song's authored `Key:`
 * header supplies the mode (#275 parity), so a minor song's buttons read
 * (and emit) 'Cm', not 'C'. `defaultKey` is the chart's own authored key
 * (`chart.key`); comparisons go through `sameKey` so a spelling mismatch
 * ('cm' vs 'Cm') still highlights correctly.
 */
export function KeyPicker({ viewKey, defaultKey, onChange }: { viewKey: string; defaultKey?: string; onChange: (k: string) => void }) {
  // No authored key yet (new draft): fall back to viewKey's own mode so a
  // freshly-typed minor key still gets minor-labeled buttons.
  const modeReference = defaultKey || viewKey;
  return (
    <div className="flex flex-wrap gap-1">
      {KEYS.map((pitch) => {
        const k = withModeOf(pitch, modeReference);
        const isSelected = sameKey(viewKey, k);
        const isDefault = !!defaultKey && sameKey(defaultKey, k);
        return (
          <button
            key={k}
            onClick={() => onChange(k)}
            className={`px-2 py-0.5 text-xs rounded-none border-2 transition-colors ${
              isSelected
                ? choiceClasses(true)
                : isDefault
                ? 'bg-accent-tint border-accent-line text-ink-strong hover:border-accent'
                : 'border-line text-ink-muted hover:border-line-hover hover:text-ink-strong'
            }`}
          >
            {k}
          </button>
        );
      })}
    </div>
  );
}
