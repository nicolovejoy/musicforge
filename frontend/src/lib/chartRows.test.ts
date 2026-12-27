/**
 * Source-row numbering (2026-08-16 scroll-follow redesign, §3).
 *
 * The `rowNumbering` block of tests/fixtures/groove-sync-contracts.json is the
 * shared contract: each case's `chartSource` is parsed by THIS
 * platform's parser and must flatten to exactly `expectedKinds`. The retired iOS suite drove the
 * same cases through BarstockRenderItems.compute, so a divergence in either
 * parser or either walk becomes a failing test rather than two devices
 * disagreeing about what row N is at a gig.
 */
import { describe, it, expect } from 'vitest';
import { parseChart } from './chartParser';
import { computeChartRows, type ChartRowKind } from './chartRows';
import contracts from '../../../tests/fixtures/groove-sync-contracts.json';

const FIXTURE = contracts.rowNumbering;

describe('rowNumbering contract fixture', () => {
  it('is present and non-empty — a silently dropped block would pass everything', () => {
    expect(FIXTURE.cases.length).toBeGreaterThanOrEqual(4);
  });

  for (const c of FIXTURE.cases) {
    it(c.name, () => {
      const rows = computeChartRows(parseChart(c.chartSource));
      expect(rows.map((r) => r.kind)).toEqual(c.expectedKinds);
      // Ordinals are 1..N in document order, with no gaps: the whole point of
      // row space is that a row's number is its position on the page.
      expect(rows.map((r) => r.row)).toEqual(c.expectedKinds.map((_, i) => i + 1));
    });
  }
});

/** Build a ParsedChart from bare source — headers are irrelevant to row space. */
function rowKinds(source: string): ChartRowKind[] {
  return computeChartRows(parseChart(source)).map((r) => r.kind);
}

describe('computeChartRows', () => {
  it('groups each bars line with an immediately following lyric line', () => {
    expect(rowKinds('[Verse]\n| C | F |\nwords under the changes\n| G | C |\nmore words here\n')).toEqual([
      'sectionHeader',
      'chordLyricPair',
      'chordLyricPair',
    ]);
  });

  it('emits barsOnly for a bars line with no lyric under it', () => {
    expect(rowKinds('[Intro]\n| C | F |\n| G | C |\n')).toEqual([
      'sectionHeader',
      'barsOnly',
      'barsOnly',
    ]);
  });

  it('numbers every line of a chordless run', () => {
    const rows = computeChartRows(parseChart('[Verse]\nfirst line\nsecond line\nthird line\n'));
    expect(rows).toEqual([
      { row: 1, kind: 'sectionHeader' },
      { row: 2, kind: 'lyric' },
      { row: 3, kind: 'lyric' },
      { row: 4, kind: 'lyric' },
    ]);
  });

  it('counts a stanza break as its own row', () => {
    expect(rowKinds('[Verse]\n| C | F |\n;\n| G | C |\n')).toEqual([
      'sectionHeader',
      'barsOnly',
      'lineBreak',
      'barsOnly',
    ]);
  });

  it('emits no header row for a section name with no letters', () => {
    expect(rowKinds('[1]\n| C | G |\nnumbers alone make no header\n')).toEqual(['chordLyricPair']);
  });

  it('emits no header row for an unnamed leading section', () => {
    expect(rowKinds('| C | G |\nno section marker at all\n')).toEqual(['chordLyricPair']);
  });

  it('pairs inherited chord lines against the repeating section content', () => {
    const source =
      '[Verse A]\n| G | C |\nfirst time through\n| Em | A7 |\nturn around again\n\n[Verse A]\nsecond verse rides the same chords\n';
    const chart = parseChart(source);
    // Guard the precondition: without inheritance this case tests nothing.
    expect(chart.sections[1].inheritedChords).toBeDefined();
    expect(rowKinds(source)).toEqual([
      'sectionHeader',
      'chordLyricPair',
      'chordLyricPair',
      'sectionHeader',
      // Inherited walk: chord line 1 pairs with the lone lyric, chord line 2
      // has nothing left to pair with and stands alone.
      'chordLyricPair',
      'barsOnly',
    ]);
  });

  it('returns no rows for an empty chart', () => {
    expect(computeChartRows(parseChart(''))).toEqual([]);
  });
});
