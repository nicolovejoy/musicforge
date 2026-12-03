import { describe, it, expect, vi } from 'vitest';
import { firstShownSong } from './browseSearchSubmitLogic';
import type { SongGroup } from './songVersionsLogic';
import { filterCatalogRows } from '@/components/browseFilterLogic';
import type { BrowseSortMode } from '@/components/browseSortLogic';
import type { SongSummary } from '@/types/catalog';

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;
const first = (g: SongGroup) => g.versions[0];

describe('firstShownSong (chart import Phase 3)', () => {
  const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
  const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });

  it('is the version pick chooses, of the first song drawn', () => {
    expect(firstShownSong([eric, pdfC], 'aut', (g) => g.versions[1])).toBe(pdfC);
  });
  it('is null with nothing shown, or an empty or spaces query', () => {
    expect(firstShownSong([], 'x', first)).toBeNull();
    expect(firstShownSong([eric], '  ', first)).toBeNull();
  });
});

describe("wide Home's Enter opens the first row shown (#1019)", () => {
  const ROWS = [
    { title: 'Água de Beber', default_key: 'd', composer: 'Antônio Carlos Jobim', public: false, first_published_at: '2026-01-01T00:00:00.000Z' },
    { title: 'All of Me', default_key: 'c', composer: 'Gerald Marks', public: true, first_published_at: '2026-02-01T00:00:00.000Z' },
    { title: 'Autumn Leaves', default_key: 'g', composer: 'Joseph Kosma', public: false, first_published_at: '2026-03-01T00:00:00.000Z' },
    { title: 'Lush Life', default_key: 'af', composer: 'Billy Strayhorn', public: false },
  ] as SongSummary[];
  const opens = (query: string, publicDomainOnly = false, sortMode: BrowseSortMode = 'title') =>
    firstShownSong(filterCatalogRows(ROWS, { query, publicDomainOnly, sortMode }), query, first)?.title ?? null;

  it('opens the first row in Browse order, title or composer: "o" opens Água de Beber (Antônio), where the old launcher ranking opened All of Me', () => {
    expect(opens('o')).toBe('Água de Beber');
  });
  it('folds case and diacritics', () => expect(opens('AGUA')).toBe('Água de Beber'));
  it('a composer match opens', () => expect(opens('kosma')).toBe('Autumn Leaves'));
  it('trims the query', () => expect(opens('  lush ')).toBe('Lush Life'));
  it('follows the Public domain filter', () => expect(opens('a', true)).toBe('All of Me'));
  it('follows Recently added', () => expect(opens('a', false, 'recent')).toBe('Autumn Leaves'));
  it('opens nothing for no query, spaces, no match, or an empty list', () => {
    expect(opens('')).toBeNull();
    expect(opens('   ')).toBeNull();
    expect(opens('zzz')).toBeNull();
    expect(firstShownSong([], 'lush', first)).toBeNull();
  });
  it('a repeated title is one song: Enter opens the version pick chooses', () => {
    const a = { title: 'Lush Life', default_key: 'af' } as SongSummary;
    const b = { title: 'Lush Life', default_key: 'df' } as SongSummary;
    const pick = vi.fn((g: SongGroup) => g.versions[1]);
    expect(firstShownSong([a, b], 'lush', pick)).toBe(b);
    expect(pick).toHaveBeenCalledWith({ key: expect.any(String), versions: [a, b] });
  });
});
