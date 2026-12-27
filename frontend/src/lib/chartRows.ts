/**
 * Source-row space for a parsed barstock chart (2026-08-16 scroll-follow
 * redesign, §3) — every row the renderer draws, numbered 1..N in document
 * order: section headers, chord+lyric pairs, bars-only lines, lyric-only
 * lines and stanza breaks alike.
 *
 * This is the coordinate the Groove Sync leader broadcasts. The older
 * `data-line-num` numbering counts only MEASURE-BEARING lines, which is why a
 * chart with a long chordless run (Monday Comes Too Early's six `[Verse]`
 * sections) has dozens of rendered rows sitting between two consecutive line
 * numbers. Row space has no such gaps, so it is not touched by that bug and
 * deliberately does not replace `data-line-num` — the playhead ball,
 * tap-to-jump and auto-scroll keep it.
 *
 * `computeChartRows` is a pure mirror of the render walk, which it must stay identical to:
 *   - web  — `renderLines` / `renderPairs` / the section-header test in
 *            `components/chartRendering.tsx` (which stamp `data-row-num`)
 *   (the retired iOS app had a second walk, `BarstockRenderItems.compute`)
 * The drift guard is the `rowNumbering` block of
 * `tests/fixtures/groove-sync-contracts.json`, driven by the
 * suite: chart source in, expected row kinds out.
 *
 * One caveat on what those tests actually exercise: web's PRODUCTION parser is
 * the vendored Rust core (`parseChart` = `parseChartCore(...) ?? parseChartTs(...)`,
 * `chartParser.ts:360`), while the suites here only ever reach the TS fallback.
 * The load-bearing link between the two is `frontend/scripts/barstock-parity.ts`,
 * which diffs both parsers over the whole corpus — including the structural
 * fields row space reads (section names, line types, `inherited_chords`). If
 * that harness ever stops running, row numbering can drift in production
 * without a single test here going red.
 */
import type { ParsedChart, ChartLine } from '@/types/songwriter';

export type ChartRowKind =
  | 'sectionHeader'
  | 'chordLyricPair'
  | 'barsOnly'
  | 'lyric'
  | 'lineBreak';

export interface ChartRow {
  /** 1-based ordinal in document order. */
  row: number;
  kind: ChartRowKind;
}

/** A section header renders only when its name carries a letter — "[1]" and an
 *  unnamed leading section draw nothing, and an invisible row must not consume
 *  an ordinal. Same test as the render walk. */
function hasHeader(name: string): boolean {
  return /[a-zA-Z]/.test(name);
}

/** Normal section: a bars line swallows an immediately following lyric line. */
function walkLines(lines: ChartLine[], out: ChartRowKind[]): void {
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.type === 'bars') {
      if (lines[i + 1]?.type === 'lyrics') {
        out.push('chordLyricPair');
        i += 2;
      } else {
        out.push('barsOnly');
        i += 1;
      }
    } else if (line.type === 'break') {
      out.push('lineBreak');
      i += 1;
    } else {
      out.push('lyric');
      i += 1;
    }
  }
}

/** Inherited-chords section: chord line i pairs with content line i, and the
 *  longer of the two decides how many rows there are. */
function walkPairs(chordLines: ChartLine[], contentLines: ChartLine[], out: ChartRowKind[]): void {
  const n = Math.max(chordLines.length, contentLines.length);
  for (let i = 0; i < n; i++) {
    const cl = chordLines[i];
    const ll = contentLines[i];
    if (cl?.type === 'bars' && ll?.type === 'lyrics') {
      out.push('chordLyricPair');
    } else if (cl?.type === 'bars') {
      out.push('barsOnly');
    } else if (ll) {
      if (ll.type === 'break') out.push('lineBreak');
      else if (ll.type === 'bars') out.push('barsOnly');
      else out.push('lyric');
    }
  }
}

/** Flatten a parsed chart into its numbered row sequence. */
export function computeChartRows(chart: ParsedChart): ChartRow[] {
  const kinds: ChartRowKind[] = [];
  for (const section of chart.sections) {
    if (hasHeader(section.name)) kinds.push('sectionHeader');
    if (section.inheritedChords) {
      walkPairs(section.inheritedChords, section.lines, kinds);
    } else {
      walkLines(section.lines, kinds);
    }
  }
  return kinds.map((kind, i) => ({ row: i + 1, kind }));
}
