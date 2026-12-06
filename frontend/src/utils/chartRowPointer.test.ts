import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import { refFromRow, type WrittenRowPointer } from '@/types/chartRef';
import { chartVersionOfOpenChart, rowPointer, rowPointerForEntry, rowPointerForOpenChart } from './chartRowPointer';

const s = (o: Partial<SongSummary> & { title: string }): SongSummary => ({ default_key: 'c', ...o } as SongSummary);

describe('rowPointer: the one builder of a row\'s pointer fields', () => {
  it('keeps what is known and writes no empty field', () => {
    expect(rowPointer({ songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue' })).toEqual({ songTitle: 'Blue', songID: 'drv:f1', chartId: 'nico/blue' });
    expect(rowPointer({ songTitle: 'Blue', songID: null, chartId: null })).toEqual({ songTitle: 'Blue' });
    expect(rowPointer({ songTitle: 'Blue', songID: '', chartId: '' })).toEqual({ songTitle: 'Blue' });
    expect(Object.keys(rowPointer({ songTitle: 'Blue' }))).toEqual(['songTitle']);
  });
  it('a missing-chart row (chartId, no songID) stays one', () => {
    expect(rowPointer({ songTitle: 'Ghost', chartId: 'eric/ghost' })).toEqual({ songTitle: 'Ghost', chartId: 'eric/ghost' });
  });
});

describe('rowPointerForEntry: from a shelf entry, for each of the five holding kinds', () => {
  it.each([
    ['hosted LilyPond', s({ title: 'All of Me', song_id: 'id-aom' }), { songTitle: 'All of Me', songID: 'id-aom' }],
    ['hosted BarStock', s({ title: 'Chart', song_id: 'id-bs', format: 'barstock', chart_content: '| C |' }), { songTitle: 'Chart', songID: 'id-bs' }],
    ['Drive LilyPond with an id', s({ title: 'Core', song_id: 'drv:ly1', format: 'lilypond', ly_file_id: 'ly1', chart_id: 'neonscribe/core' }), { songTitle: 'Core', songID: 'drv:ly1', chartId: 'neonscribe/core' }],
    ['Drive BarStock, never exported (no id yet)', s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |' }), { songTitle: 'Blue', songID: 'drv:bs1' }],
    ['Drive PDF with an id', s({ title: 'Scan', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_id: 'nico/scan', default_key: '' }), { songTitle: 'Scan', songID: 'drv:p1', chartId: 'nico/scan' }],
    ['a composition with no id at all', s({ title: 'My Tune' }), { songTitle: 'My Tune' }],
  ])('%s', (_name, entry, expected) => {
    expect(rowPointerForEntry(entry)).toEqual(expected);
  });
  it('takes the title the caller shows when one is given', () => {
    expect(rowPointerForEntry(s({ title: 'All of Me', song_id: 'id-aom' }), 'All Of Me').songTitle).toBe('All Of Me');
  });
});

describe('rowPointerForOpenChart: a viewer knows its title and songID, the shelf knows the chart id', () => {
  const shelf = [
    s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', chart_id: 'nico/blue' }),
    s({ title: 'All of Me', song_id: 'id-aom' }),
  ];
  it('adds the chart id of the entry the songID names', () => {
    expect(rowPointerForOpenChart({ songTitle: 'Blue', songID: 'drv:bs1' }, shelf)).toEqual({ songTitle: 'Blue', songID: 'drv:bs1', chartId: 'nico/blue' });
  });
  it('never borrows a chart id from a same-titled entry', () => {
    expect(rowPointerForOpenChart({ songTitle: 'Blue', songID: null }, shelf)).toEqual({ songTitle: 'Blue' });
    expect(rowPointerForOpenChart({ songTitle: 'Blue', songID: 'drv:other' }, shelf)).toEqual({ songTitle: 'Blue', songID: 'drv:other' });
  });
  it('works with an empty shelf (catalog not loaded yet)', () => {
    expect(rowPointerForOpenChart({ songTitle: 'All of Me', songID: 'id-aom' }, [])).toEqual({ songTitle: 'All of Me', songID: 'id-aom' });
  });
});

describe('chartVersionOfOpenChart: the open chart\'s version, from the entry its songID names', () => {
  const shelf = [
    s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', chart_id: 'nico/blue', chart_sha256: 'sha-blue' }),
    s({ title: 'All of Me', song_id: 'id-aom', chart_id: 'neonscribe/all-of-me', chart_sha256: 'sha-aom' }),
    s({ title: 'Scan', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1' }),
  ];
  it('returns the chart_sha256 of the entry the songID names', () => {
    expect(chartVersionOfOpenChart({ songTitle: 'Blue', songID: 'drv:bs1' }, shelf)).toBe('sha-blue');
    expect(chartVersionOfOpenChart({ songTitle: 'All of Me', songID: 'id-aom' }, shelf)).toBe('sha-aom');
  });
  it('is undefined with no songID, no entry, or no version, and never borrows from a same-titled entry', () => {
    expect(chartVersionOfOpenChart({ songTitle: 'Blue', songID: null }, shelf)).toBeUndefined();
    expect(chartVersionOfOpenChart({ songTitle: 'Blue', songID: 'drv:other' }, shelf)).toBeUndefined();
    expect(chartVersionOfOpenChart({ songTitle: 'Scan', songID: 'drv:p1' }, shelf)).toBeUndefined();
    expect(chartVersionOfOpenChart({ songTitle: 'All of Me', songID: 'id-aom' }, [])).toBeUndefined();
  });
});

describe('a viewer opened under a dropped hosted song id (render switch, Task 3.4)', () => {
  // driveWins dropped the hosted row 'id-aom'; the Drive row stands in for it
  // and names it as its hosted twin. A setlist item naming 'id-aom' opens here.
  const won = s({
    title: 'All of Me', song_id: 'drv:f1', format: 'lilypond', ly_file_id: 'f1', chart_id: 'neonscribe/all-of-me',
    chart_sha256: 'sha-drive', hosted_twin: { song_id: 'id-aom', title: 'All of Me', chart_sha256: 'sha-hosted' },
  });
  const shelf = [s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', chart_id: 'nico/blue' }), won];
  describe('rowPointerForOpenChart', () => {
    it('the open chart\'s twin and chart id resolve under the dropped hosted song id', () => {
      expect(rowPointerForOpenChart({ songTitle: 'All of Me', songID: 'id-aom' }, shelf))
        .toEqual({ songTitle: 'All of Me', songID: 'id-aom', chartId: 'neonscribe/all-of-me' });
    });
  });
  describe('chartVersionOfOpenChart', () => {
    it('the open chart\'s twin and chart id resolve under the dropped hosted song id', () => {
      // The Drive copy is the one on screen, so its version, not the twin's.
      expect(chartVersionOfOpenChart({ songTitle: 'All of Me', songID: 'id-aom' }, shelf)).toBe('sha-drive');
    });
  });
});

describe('pdfSha256: a setlist PDF row stores its file\'s hash (chart import Phase 3, Part B)', () => {
  const pdf = s({ title: 'Wave', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: 'x', default_key: '' });
  const barstock = s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', chart_sha256: 'y' });
  const hosted = s({ title: 'All of Me', song_id: 'id-aom', chart_sha256: 'z' });
  it('rowPointer keeps it when given and writes no empty one', () => {
    expect(rowPointer({ songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x' })).toEqual({ songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x' });
    expect(rowPointer({ songTitle: 'Wave', pdfSha256: '' })).toEqual({ songTitle: 'Wave' });
    expect(rowPointer({ songTitle: 'Wave', pdfSha256: null })).toEqual({ songTitle: 'Wave' });
  });
  it('rowPointerForEntry sets it from an uploaded PDF\'s chart_sha256, and from nothing else', () => {
    expect(rowPointerForEntry(pdf)).toEqual({ songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x' });
    expect(rowPointerForEntry(barstock)).not.toHaveProperty('pdfSha256');
    expect(rowPointerForEntry(hosted)).not.toHaveProperty('pdfSha256');
    expect(rowPointerForEntry(s({ title: 'Scan', song_id: 'drv:p2', format: 'pdf-upload', pdf_file_id: 'p2', default_key: '' }))).not.toHaveProperty('pdfSha256');
  });
  it('rowPointerForOpenChart sets it from the entry the songID names, when that entry is an uploaded PDF', () => {
    expect(rowPointerForOpenChart({ songTitle: 'Wave', songID: 'drv:p1' }, [pdf, barstock])).toEqual({ songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x' });
    expect(rowPointerForOpenChart({ songTitle: 'Blue', songID: 'drv:bs1' }, [pdf, barstock])).not.toHaveProperty('pdfSha256');
  });
  it('refFromRow ignores it', () => {
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:p1', pdfSha256: 'x' })).toEqual({ kind: 'drive', fileId: 'p1', title: 'Wave' });
  });
});

describe('pdfKey: a setlist PDF row stores its file\'s own key, so a score standing in opens in it', () => {
  const pdfGm = s({ title: 'Autumn Leaves', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: 'x', default_key: 'Gm' });
  const pdfNoKey = s({ title: 'Scan', song_id: 'drv:p2', format: 'pdf-upload', pdf_file_id: 'p2', default_key: '' });
  const pdfNoSha = s({ title: 'Wave', song_id: 'drv:p3', format: 'pdf-upload', pdf_file_id: 'p3', default_key: 'B♭' });
  const barstock = s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| C |', default_key: 'f' });
  const hosted = s({ title: 'All of Me', song_id: 'id-aom', default_key: 'c' });
  const driveLy = s({ title: 'Ly', song_id: 'drv:ly1', format: 'lilypond', ly_file_id: 'ly1', default_key: 'd' });
  it('rowPointer keeps it when given and writes no empty one', () => {
    expect(rowPointer({ songTitle: 'Wave', songID: 'drv:p1', pdfKey: 'gm' })).toEqual({ songTitle: 'Wave', songID: 'drv:p1', pdfKey: 'gm' });
    expect(rowPointer({ songTitle: 'Wave', pdfKey: '' })).toEqual({ songTitle: 'Wave' });
    expect(rowPointer({ songTitle: 'Wave', pdfKey: null })).toEqual({ songTitle: 'Wave' });
  });
  it('rowPointerForEntry sets it from an uploaded PDF\'s key in API form, with or without a hash', () => {
    expect(rowPointerForEntry(pdfGm)).toEqual({ songTitle: 'Autumn Leaves', songID: 'drv:p1', pdfSha256: 'x', pdfKey: 'gm' });
    expect(rowPointerForEntry(pdfNoSha)).toEqual({ songTitle: 'Wave', songID: 'drv:p3', pdfKey: 'bf' });
  });
  it('a PDF with no key, and every score, gets none', () => {
    expect(rowPointerForEntry(pdfNoKey)).not.toHaveProperty('pdfKey');
    expect(rowPointerForEntry(barstock)).not.toHaveProperty('pdfKey');
    expect(rowPointerForEntry(hosted)).not.toHaveProperty('pdfKey');
    expect(rowPointerForEntry(driveLy)).not.toHaveProperty('pdfKey');
  });
  it('rowPointerForOpenChart sets it from the entry the songID names', () => {
    expect(rowPointerForOpenChart({ songTitle: 'Autumn Leaves', songID: 'drv:p1' }, [pdfGm, barstock])).toMatchObject({ pdfKey: 'gm' });
    expect(rowPointerForOpenChart({ songTitle: 'Blue', songID: 'drv:bs1' }, [pdfGm, barstock])).not.toHaveProperty('pdfKey');
  });
  it('refFromRow ignores it', () => {
    expect(refFromRow({ songTitle: 'Wave', songID: 'drv:p1', pdfKey: 'gm' })).toEqual({ kind: 'drive', fileId: 'p1', title: 'Wave' });
  });
});

describe('pdfPages: a setlist row of one song in a PDF with many songs stores its page range', () => {
  const waveEntry = s({
    title: 'Wave', song_id: 'drv:abc#p7-12', format: 'pdf-upload', pdf_file_id: 'abc', chart_id: 'nico/wave',
    chart_sha256: 'h', default_key: 'd', pdf_pages: { first: 7, last: 12 }, collection_id: 'abc',
  });
  const plainPdf = s({ title: 'Scan', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: 'x', default_key: '' });
  it('rowPointer keeps it when given and writes no empty one', () => {
    expect(rowPointer({ songTitle: 'Wave', pdfPages: '7-12' })).toEqual({ songTitle: 'Wave', pdfPages: '7-12' });
    expect(rowPointer({ songTitle: 'Wave', pdfPages: '' })).toEqual({ songTitle: 'Wave' });
    expect(rowPointer({ songTitle: 'Wave', pdfPages: null })).toEqual({ songTitle: 'Wave' });
  });
  it('rowPointerForEntry writes it for an entry, and not for a plain PDF', () => {
    expect(rowPointerForEntry(waveEntry)).toEqual({ songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave', pdfSha256: 'h', pdfKey: 'd', pdfPages: '7-12' });
    expect(rowPointerForEntry(plainPdf)).not.toHaveProperty('pdfPages');
  });
  it('rowPointerForOpenChart writes it from the entry the songID names', () => {
    expect(rowPointerForOpenChart({ songTitle: 'Wave', songID: 'drv:abc#p7-12' }, [plainPdf, waveEntry])).toMatchObject({ pdfSha256: 'h', pdfPages: '7-12' });
    expect(rowPointerForOpenChart({ songTitle: 'Scan', songID: 'drv:p1' }, [plainPdf, waveEntry])).not.toHaveProperty('pdfPages');
  });

  describe('two songs on one page share a song id: the second song writes its own chart id', () => {
    const page5 = (title: string, entryId: string) => s({
      title, song_id: 'drv:abc#p5-5', format: 'pdf-upload', pdf_file_id: 'abc', chart_id: `nico/${title.toLowerCase()}`,
      chart_sha256: 'h', default_key: '', pdf_pages: { first: 5, last: 5 }, collection_id: 'abc', collection_entry_id: entryId,
    });
    const shelf = [page5('First', 'e1'), page5('Second', 'e2')];
    it('by entry id, or by title with none', () => {
      expect(rowPointerForOpenChart({ songTitle: 'Second', songID: 'drv:abc#p5-5', collectionId: 'abc', collectionEntryId: 'e2' }, shelf).chartId).toBe('nico/second');
      expect(rowPointerForOpenChart({ songTitle: 'Second', songID: 'drv:abc#p5-5' }, shelf).chartId).toBe('nico/second');
      expect(chartVersionOfOpenChart({ songTitle: 'Second', songID: 'drv:abc#p5-5', collectionId: 'abc', collectionEntryId: 'e2' }, shelf)).toBe('h');
    });
    it('an entry gone from the shelf lends no other song its chart id', () => {
      expect(rowPointerForOpenChart({ songTitle: 'First', songID: 'drv:abc#p5-5', collectionId: 'abc', collectionEntryId: 'e1' }, [shelf[1]]))
        .toEqual({ songTitle: 'First', songID: 'drv:abc#p5-5' });
    });
  });
});

describe('WrittenRowPointer: the single-writer rule as a type', () => {
  const needsWritten = (p: WrittenRowPointer) => p;
  it('accepts rowPointer output and rejects a plain object', () => {
    expect(needsWritten(rowPointer({ songTitle: 'x' }))).toEqual({ songTitle: 'x' });
    // @ts-expect-error a plain object is not a written pointer
    needsWritten({ songTitle: 'x' });
  });
});
