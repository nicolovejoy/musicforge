import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import {
  affectedCharts,
  resetChartsConfirmText,
  resetChartsBadgeCount,
  resetChartsDisabled,
  RESET_CHARTS_LABEL,
} from './resetChartsLogic';

/**
 * #447: the reset button says what it clears in chart terms and can show
 * which charts. Rows collapse the #223 dual-write (songID key + title compat
 * key) to one chart, carry every swept aspect, and fall back to the stored
 * key as the title when the catalog has no such song.
 */
const song = (title: string, song_id: string): SongSummary =>
  ({ title, song_id, default_key: 'c', format: 'standard' } as unknown as SongSummary);

const CATALOG: SongSummary[] = [
  song('Stella by Starlight', 'sng_stella'),
  song('All of Me', 'sng_allofme'),
];

describe('affectedCharts (#447)', () => {
  it('collapses a dual-written song to one row and lists every swept aspect', () => {
    const rows = affectedCharts(
      {
        preferredKeys: { sng_stella: 'f', 'Stella by Starlight': 'f' },
        metronomeSettings: { sng_stella: { bpm: 120 } },
        barstockSongPrefs: { 'Stella by Starlight': { textScale: 1.2 } },
      },
      CATALOG,
    );
    expect(rows).toEqual([
      { id: 'sng_stella', title: 'Stella by Starlight', aspects: ['key', 'metronome', 'BarStock layout'] },
    ]);
  });

  it('#1074: a song read in numerals is a chart the reset touches', () => {
    const rows = affectedCharts(
      { barstockChordNames: { sng_allofme: 'numerals', 'All of Me': 'numerals' } },
      CATALOG,
    );
    expect(rows).toEqual([{ id: 'sng_allofme', title: 'All of Me', aspects: ['chord numerals'] }]);
  });

  it('sorts by title and keeps aspect order stable across maps', () => {
    const rows = affectedCharts(
      {
        preferredLyricsLanguages: { sng_stella: 'fr' },
        preferredKeys: { sng_allofme: 'g' },
      },
      CATALOG,
    );
    expect(rows.map((r) => r.title)).toEqual(['All of Me', 'Stella by Starlight']);
    expect(rows[1].aspects).toEqual(['lyrics language']);
  });

  it('a stored key the catalog no longer knows becomes its own row, titled by the key', () => {
    const rows = affectedCharts({ preferredKeys: { 'Gone Song': 'd' } }, CATALOG);
    expect(rows).toEqual([{ id: 'Gone Song', title: 'Gone Song', aspects: ['key'] }]);
  });

  it('no profile, or no swept maps: nothing', () => {
    expect(affectedCharts(null, CATALOG)).toEqual([]);
    expect(affectedCharts({ barstockDefaults: { textScale: 1.1 } }, CATALOG)).toEqual([]);
  });
});

describe('resetChartsConfirmText (#447)', () => {
  it('names the count, the aspects, and the global BarStock defaults when set', () => {
    expect(resetChartsConfirmText(12, true)).toBe(
      'Reset 12 charts to their default keys, octaves and settings? This also clears your BarStock defaults. Setlists are not affected.',
    );
  });

  it('singular chart, no BarStock defaults', () => {
    expect(resetChartsConfirmText(1, false)).toBe(
      'Reset 1 chart to its default key, octave and settings? Setlists are not affected.',
    );
  });

  it('zero charts but BarStock defaults set', () => {
    expect(resetChartsConfirmText(0, true)).toBe(
      'No charts have saved changes. This also clears your BarStock defaults. Setlists are not affected.',
    );
  });

  it('button label is the chart-terms copy', () => {
    expect(RESET_CHARTS_LABEL).toBe('Reset all charts to default keys, octaves and settings');
  });
});

describe('resetChartsBadgeCount (#447 follow-up)', () => {
  it('is the chart count when BarStock defaults are not set', () => {
    expect(resetChartsBadgeCount(3, false)).toBe(3);
  });
  it('adds one for BarStock defaults on top of a nonzero chart count', () => {
    expect(resetChartsBadgeCount(3, true)).toBe(4);
  });
  it('is 1, not 0, when only BarStock defaults are set', () => {
    expect(resetChartsBadgeCount(0, true)).toBe(1);
  });
  it('is 0 when nothing is set', () => {
    expect(resetChartsBadgeCount(0, false)).toBe(0);
  });
});

describe('default version pins (chart import Phase 3)', () => {
  const ericId = '2024-01-01T00:00:00.000000Z';
  const eric = { title: 'Autumn Leaves', song_id: ericId, default_key: 'gm', format: 'standard' } as unknown as SongSummary;

  it('finds the row by the pinned song id, not by the group key', () => {
    const rows = affectedCharts({ preferredVersions: { 'autumn leaves': '2024-01-01T00:00:00.000000Z' } }, [eric]);
    expect(rows).toEqual([{ id: '2024-01-01T00:00:00.000000Z', title: 'Autumn Leaves', aspects: ['default version'] }]);
  });

  it('a pin to a chart no longer on the shelf is a row titled by the group key', () => {
    const rows = affectedCharts({ preferredVersions: { 'autumn leaves': 'drv:gone' } }, [eric]);
    expect(rows).toEqual([{ id: 'autumn leaves', title: 'autumn leaves', aspects: ['default version'] }]);
  });

  it('joins the row of a chart that also has other saved changes', () => {
    const rows = affectedCharts(
      { preferredKeys: { [ericId]: 'f' }, preferredVersions: { 'autumn leaves': ericId } },
      [eric],
    );
    expect(rows).toEqual([{ id: ericId, title: 'Autumn Leaves', aspects: ['key', 'default version'] }]);
  });
});

it('counts an octave-only entry and orders it right after key (#462)', () => {
  expect(affectedCharts({ preferredOctaveOffsets: { sng_stella: 1 } }, CATALOG))
    .toEqual([{ id: 'sng_stella', title: 'Stella by Starlight', aspects: ['octave'] }]);
  const rows = affectedCharts({ preferredKeys: { sng_stella: 'f' }, preferredOctaveOffsets: { sng_stella: 1 } }, CATALOG);
  expect(rows[0].aspects).toEqual(['key', 'octave']);
});

describe('resetChartsDisabled (#462)', () => {
  it('disabled while not catalog-ready, regardless of badge count', () => expect(resetChartsDisabled(false, 5)).toBe(true));
  it('disabled when ready but nothing swept', () => expect(resetChartsDisabled(true, 0)).toBe(true));
  it('enabled once ready and something is swept', () => expect(resetChartsDisabled(true, 1)).toBe(false));
});
