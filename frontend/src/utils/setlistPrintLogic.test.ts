import { describe, it, expect } from 'vitest';
import { buildPrintRows } from './setlistPrintLogic';
import type { SetlistItem } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';

function item(overrides: Partial<SetlistItem>): SetlistItem {
  return {
    id: overrides.id ?? 'i1',
    songTitle: overrides.songTitle ?? 'Song',
    position: overrides.position ?? 0,
    notes: overrides.notes ?? null,
    ...overrides,
  };
}

const catalog = [
  {
    title: 'Autumn Leaves',
    default_key: 'gm',
    tempo_bpm: 120,
  } as SongSummary,
];

describe('buildPrintRows', () => {
  it('numbers songs sequentially, skipping set breaks', () => {
    const rows = buildPrintRows(
      [
        item({ id: 'a', songTitle: 'One' }),
        item({ id: 'b', isSetBreak: true }),
        item({ id: 'c', songTitle: 'Two' }),
      ],
      [],
    );
    expect(rows.map((r) => r.kind)).toEqual(['song', 'break', 'song']);
    expect(rows.filter((r) => r.kind === 'song').map((r) => r.number)).toEqual([1, 2]);
  });

  it('uses the item key override, formatted for display', () => {
    const rows = buildPrintRows(
      [item({ songTitle: 'Autumn Leaves', rendition: { concertKey: 'ef' } as SetlistItem['rendition'] })],
      catalog,
    );
    expect(rows[0]).toMatchObject({ kind: 'song', key: 'E♭' });
  });

  it('falls back to the catalog default key and tempo', () => {
    const rows = buildPrintRows([item({ songTitle: 'Autumn Leaves' })], catalog);
    expect(rows[0]).toMatchObject({ key: 'Gm', bpm: 120, bpmIsOverride: false });
  });

  // #708: an uploaded PDF has no key; its summary's default_key is a
  // placeholder ('c', catalogMergeLogic), so the band-facing sheet shows none.
  it('prints no key for an uploaded PDF row that stores none', () => {
    const pdf = { title: 'Scan', song_id: 'drv:f1', format: 'pdf-upload', pdf_file_id: 'f1', default_key: 'c' } as SongSummary;
    const rows = buildPrintRows(
      [item({ songTitle: 'Scan', songID: 'drv:f1', rendition: { concertKey: '' } as SetlistItem['rendition'] })],
      [pdf],
    );
    expect(rows[0]).toMatchObject({ kind: 'song', title: 'Scan', key: null });
  });

  it('marks a setlist tempo override', () => {
    const rows = buildPrintRows(
      [item({ songTitle: 'Autumn Leaves', rendition: { tempoBpm: 90 } as SetlistItem['rendition'] })],
      catalog,
    );
    expect(rows[0]).toMatchObject({ bpm: 90, bpmIsOverride: true });
  });

  it('handles unknown songs: title from item, no key/bpm', () => {
    const rows = buildPrintRows([item({ songTitle: 'Mystery Tune' })], []);
    expect(rows[0]).toMatchObject({ title: 'Mystery Tune', key: null, bpm: null });
  });

  it('trims notes and drops empty ones', () => {
    const rows = buildPrintRows(
      [
        item({ id: 'a', notes: '  ballad, count off slow  ' }),
        item({ id: 'b', notes: '   ' }),
      ],
      [],
    );
    expect(rows[0]).toMatchObject({ notes: 'ballad, count off slow' });
    expect(rows[1]).toMatchObject({ notes: null });
  });
});
