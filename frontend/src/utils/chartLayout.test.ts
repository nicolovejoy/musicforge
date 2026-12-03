import { describe, it, expect } from 'vitest';
import { layoutToOptions, layoutFromOptions, mergeRenderParams, resolveLayout, type ChartLayout, type RenderParams } from './chartLayout';

const LEVELS: ChartLayout[] = ['spacious', 'compact', 'extraCompact'];

describe('layoutToOptions', () => {
  it('maps Spacious to all three keys false', () => {
    expect(layoutToOptions('spacious')).toEqual({
      noManualBreaks: false,
      noManualPageBreaks: false,
      noSectionBreaks: false,
    });
  });

  it('maps Compact to the two manual-break keys true and section breaks false', () => {
    expect(layoutToOptions('compact')).toEqual({
      noManualBreaks: true,
      noManualPageBreaks: true,
      noSectionBreaks: false,
    });
  });

  it('maps Extra compact to all three keys true', () => {
    expect(layoutToOptions('extraCompact')).toEqual({
      noManualBreaks: true,
      noManualPageBreaks: true,
      noSectionBreaks: true,
    });
  });
});

describe('layoutFromOptions', () => {
  it('round-trips every level through layoutToOptions', () => {
    for (const l of LEVELS) {
      expect(layoutFromOptions(layoutToOptions(l))).toBe(l);
    }
  });

  it('returns undefined when no explicit choice is stored', () => {
    expect(layoutFromOptions(undefined)).toBeUndefined();
    expect(layoutFromOptions({ hideLyrics: true })).toBeUndefined();
  });

  it('reads a single present key tolerantly', () => {
    expect(layoutFromOptions({ noSectionBreaks: true })).toBe('extraCompact');
    expect(layoutFromOptions({ noManualPageBreaks: true })).toBe('compact');
    expect(layoutFromOptions({ noManualBreaks: false })).toBe('spacious');
  });

  it('reads noManualBreaks alone as Compact, and a false noSectionBreaks beside it does not lift it', () => {
    expect(layoutFromOptions({ noManualBreaks: true })).toBe('compact');
    expect(layoutFromOptions({ noSectionBreaks: false, noManualBreaks: true })).toBe('compact');
  });

  it('treats a string value as not true', () => {
    expect(layoutFromOptions({ noManualBreaks: 'yes' })).toBe('spacious');
  });

  it('counts a key whose value is undefined as absent', () => {
    expect(layoutFromOptions({ noManualBreaks: undefined } as unknown as RenderParams)).toBeUndefined();
  });
});

describe('mergeRenderParams', () => {
  const compact = { noManualBreaks: true, noManualPageBreaks: true };
  const extra = { ...compact, noSectionBreaks: true };

  it('passes the personal params through when the chart has none', () => {
    expect(mergeRenderParams(compact, undefined)).toEqual(compact);
  });

  it('lets a chart layout replace the personal layout', () => {
    expect(mergeRenderParams(extra, layoutToOptions('compact'))).toEqual(compact);
  });

  it('sends an explicit Spacious on the chart as absent, beating a Compact preference', () => {
    expect(mergeRenderParams(compact, layoutToOptions('spacious'))).toEqual({});
  });

  it("replaces the personal layout whole with the chart's set", () => {
    expect(mergeRenderParams(extra, { noManualBreaks: true })).toEqual({ noManualBreaks: true });
  });

  it('removes a two-level name that resolves to false', () => {
    expect(mergeRenderParams({ hideLyrics: true }, { hideLyrics: false })).toEqual({});
  });

  it('keeps personal hideLyrics under an unrelated chart param', () => {
    expect(mergeRenderParams({ hideLyrics: true }, { alternateChords: 'billevans' })).toEqual({
      hideLyrics: true,
      alternateChords: 'billevans',
    });
  });

  it('strips only the two-level names', () => {
    expect(mergeRenderParams({ printNoteNames: true }, { noIntro: false })).toEqual({
      printNoteNames: true,
      noIntro: false,
    });
  });

  it('counts a chart layout key set to undefined as absent', () => {
    expect(
      mergeRenderParams(compact, { noManualBreaks: undefined } as unknown as RenderParams),
    ).toEqual(compact);
  });

  it('does not mutate its arguments', () => {
    const personal = { ...extra, hideLyrics: true };
    const chart = { ...layoutToOptions('spacious'), hideLyrics: false };
    mergeRenderParams(personal, chart);
    expect(personal).toEqual({ ...extra, hideLyrics: true });
    expect(chart).toEqual({ ...layoutToOptions('spacious'), hideLyrics: false });
  });
});

describe('resolveLayout (#987, the leader share)', () => {
  it('falls back to the preference when the chart makes no choice', () => {
    expect(resolveLayout(undefined, 'compact')).toBe('compact');
    expect(resolveLayout({ alternateChords: 'billevans' }, 'extraCompact')).toBe('extraCompact');
  });

  it("uses the chart's explicit choice over the preference, an explicit Spacious included", () => {
    expect(resolveLayout(layoutToOptions('spacious'), 'compact')).toBe('spacious');
    expect(resolveLayout(layoutToOptions('extraCompact'), 'spacious')).toBe('extraCompact');
  });
});
