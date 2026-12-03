// @vitest-environment happy-dom
//
// Scroll-follow row space (2026-08-16 redesign, §3): EVERY rendered chart row
// carries `data-row-num`, numbered 1..N in document order — section headers and
// chordless lyric lines included, which is exactly what the measure-bearing
// `data-line-num` numbering leaves out. Task 3's DOM reader queries
// `[data-row-num]`, so a missed row here is an off-by-N in the leader's
// broadcast, not a cosmetic gap.

import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ChartPreview } from './chartRendering';
import { parseChart } from '@/lib/chartParser';
import { computeChartRows } from '@/lib/chartRows';
import contracts from '../../../tests/fixtures/groove-sync-contracts.json';

const MONDAY = contracts.rowNumbering.cases[0];

const rowNums = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-row-num]')).map((el) =>
    Number(el.getAttribute('data-row-num')),
  );

describe('data-row-num stamping', () => {
  it('the fixture case this spec relies on is the chordless-run shape', () => {
    expect(MONDAY.expectedKinds).toContain('lyric');
    expect(MONDAY.chartSource).toContain('Drive wherever');
  });

  it('stamps 1..N in document order, one per computed row', () => {
    const chart = parseChart(MONDAY.chartSource);
    const rows = computeChartRows(chart);
    const { container } = render(<ChartPreview chart={chart} />);

    const stamped = rowNums(container);
    expect(stamped).toHaveLength(rows.length);
    expect(stamped).toEqual(rows.map((r) => r.row));
  });

  it('numbers the chordless verse lines the measure numbering skips', () => {
    const chart = parseChart(MONDAY.chartSource);
    const rows = computeChartRows(chart);
    const { container } = render(<ChartPreview chart={chart} />);

    const firstVerseRow = rows.findIndex((r) => r.kind === 'lyric') + 1;
    const el = container.querySelector(`[data-row-num="${firstVerseRow}"]`);
    expect(el?.textContent).toContain('Drive wherever');
  });

  it('stamps section headers and stanza breaks too', () => {
    const chart = parseChart('[Verse]\n| C | F |\n;\n| G | C |\n');
    const rows = computeChartRows(chart);
    const { container } = render(<ChartPreview chart={chart} />);

    expect(rows.map((r) => r.kind)).toEqual([
      'sectionHeader',
      'barsOnly',
      'lineBreak',
      'barsOnly',
    ]);
    expect(rowNums(container)).toEqual([1, 2, 3, 4]);
    expect(container.querySelector('[data-row-num="1"]')?.textContent).toBe('Verse');
  });

  it('keeps measure-bearing data-line-num numbering untouched', () => {
    const chart = parseChart(MONDAY.chartSource);
    const { container } = render(<ChartPreview chart={chart} />);
    // Two bars-bearing lines in the Monday shape; row space has eight rows.
    expect(
      Array.from(container.querySelectorAll('[data-line-num]')).map((el) =>
        el.getAttribute('data-line-num'),
      ),
    ).toEqual(['1', '2']);
  });
});
