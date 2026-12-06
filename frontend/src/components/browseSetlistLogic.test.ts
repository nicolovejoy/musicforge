import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import {
  BROWSE_SETLIST_MAX,
  browseSetlistOffer,
  initialSetlistName,
  itemsFromBrowseRows,
} from './browseSetlistLogic';

const row = (title: string, extra: Record<string, unknown> = {}): SongSummary =>
  ({ title, default_key: 'c', ...extra }) as unknown as SongSummary;

describe('browseSetlistOffer (#943): when Browse offers a setlist from the songs shown', () => {
  it('hides on the whole list: blank search and no filter', () => {
    expect(browseSetlistOffer({ searchQuery: '', publicDomainOnly: false, count: 12 })).toBeNull();
    expect(browseSetlistOffer({ searchQuery: '   ', publicDomainOnly: false, count: 12 })).toBeNull();
  });

  it('shows with search text', () => {
    expect(browseSetlistOffer({ searchQuery: 'moon', publicDomainOnly: false, count: 12 })).toEqual({
      label: 'New setlist from these 12 songs',
    });
  });

  it('shows with the public-domain filter alone', () => {
    expect(browseSetlistOffer({ searchQuery: '', publicDomainOnly: true, count: 40 })).toEqual({
      label: 'New setlist from these 40 songs',
    });
  });

  it('hides when nothing is shown', () => {
    expect(browseSetlistOffer({ searchQuery: 'zzqx', publicDomainOnly: false, count: 0 })).toBeNull();
  });

  it('shows at 200 songs and hides at 201', () => {
    expect(BROWSE_SETLIST_MAX).toBe(200);
    expect(browseSetlistOffer({ searchQuery: 'a', publicDomainOnly: false, count: 200 })).toEqual({
      label: 'New setlist from these 200 songs',
    });
    expect(browseSetlistOffer({ searchQuery: 'a', publicDomainOnly: false, count: 201 })).toBeNull();
  });

  it('uses the singular label for one song', () => {
    expect(browseSetlistOffer({ searchQuery: 'moon', publicDomainOnly: false, count: 1 })).toEqual({
      label: 'New setlist from this song',
    });
  });
});

describe('initialSetlistName', () => {
  it('is the trimmed search text, or empty with none', () => {
    expect(initialSetlistName('  moon ')).toBe('moon');
    expect(initialSetlistName('')).toBe('');
  });
});

describe('itemsFromBrowseRows (#943): the shown rows as setlist items', () => {
  const rows = [
    row('Blue Moon', { song_id: 'id-blue' }),
    row('Moon River', { song_id: 'drv:f1', chart_id: 'eric/moon-river' }),
    row('No Moon'),
    row('Empty Id Moon', { song_id: null }),
  ];

  it('keeps the order and numbers positions from 0, as addItem does', () => {
    const items = itemsFromBrowseRows(rows);
    expect(items.map((i) => i.songTitle)).toEqual(['Blue Moon', 'Moon River', 'No Moon', 'Empty Id Moon']);
    expect(items.map((i) => i.position)).toEqual([0, 1, 2, 3]);
  });

  it('carries songID and chartId when the row has them and leaves them off when not', () => {
    const items = itemsFromBrowseRows(rows);
    expect(items[0].songID).toBe('id-blue');
    expect(items[0]).not.toHaveProperty('chartId');
    expect(items[1]).toMatchObject({ songID: 'drv:f1', chartId: 'eric/moon-river' });
    expect(items[2]).not.toHaveProperty('songID');
    expect(items[2]).not.toHaveProperty('chartId');
    expect(items[3]).not.toHaveProperty('songID');
  });

  it('an uploaded PDF row carries its file\'s hash; a BarStock row with a hash does not', () => {
    const items = itemsFromBrowseRows([
      row('Wave', { song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: 'x' }),
      row('Blue', { song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', chart_sha256: 'y' }),
    ]);
    expect(items[0]).toMatchObject({ songID: 'drv:p1', pdfSha256: 'x' });
    expect(items[1]).not.toHaveProperty('pdfSha256');
  });

  it('a PDF row carries its own key, a PDF with none and a score carry none', () => {
    const items = itemsFromBrowseRows([
      row('Wave', { song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', default_key: 'Gm' }),
      row('Scan', { song_id: 'drv:p2', format: 'pdf-upload', pdf_file_id: 'p2', default_key: '' }),
      row('Blue', { song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', default_key: 'f' }),
    ]);
    expect(items[0]).toMatchObject({ songID: 'drv:p1', pdfKey: 'gm' });
    expect(items[1]).not.toHaveProperty('pdfKey');
    expect(items[2]).not.toHaveProperty('pdfKey');
  });

  it('gives each item the plain rendition of its own title: no key, concert octave', () => {
    for (const item of itemsFromBrowseRows(rows)) {
      expect(item.rendition).toEqual({ title: item.songTitle, concertKey: '', octaveOffset: 0 });
      expect(item.notes).toBeNull();
      expect(item).not.toHaveProperty('isSetBreak');
    }
  });

  it('gives each item its own id', () => {
    const items = itemsFromBrowseRows(rows);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.every((i) => typeof i.id === 'string' && i.id.length > 0)).toBe(true);
  });

  it('is empty for no rows', () => {
    expect(itemsFromBrowseRows([])).toEqual([]);
  });

  it('a song of a PDF with many songs keeps its page range; a plain PDF has none', () => {
    const waveEntry = row('Wave', {
      song_id: 'drv:abc#p7-12', format: 'pdf-upload', pdf_file_id: 'abc', chart_id: 'nico/wave', chart_sha256: 'h',
      default_key: 'd', pdf_pages: { first: 7, last: 12 }, collection_id: 'abc',
    });
    const plain = row('Scan', { song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: 'x', default_key: '' });
    const items = itemsFromBrowseRows([waveEntry, plain]);
    expect(items[0].pdfPages).toBe('7-12');
    expect(items[0]).toMatchObject({ songID: 'drv:abc#p7-12', pdfSha256: 'h', pdfKey: 'd' });
    expect(items[1]).not.toHaveProperty('pdfPages');
  });
});
