import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import { collectionEntrySongId, refFromRow } from '@/types/chartRef';
import { findOpenSongRow, findRowForOpenSong, resolveOpenSongRow, sameShelfRow, findShelfEntry, formOfStoredFormat, holdingOf, holdingOfStoredChart, resolveChart, resolveRow } from './chartHolding';
import type { StoredChart } from '@/storage/driveTypes';
import { mergeCatalog } from '@/storage/catalogMergeLogic';

const s = (o: Partial<SongSummary> & { title: string }): SongSummary => ({ default_key: 'c', ...o } as SongSummary);

const hostedLy = s({ title: 'All of Me', song_id: 'id-allofme' });
const hostedBs = s({ title: 'Hosted Chart', song_id: 'id-bs', format: 'barstock', chart_content: '| C |' });
const driveLy = s({ title: 'Core Tune', song_id: 'drv:ly1', format: 'lilypond', ly_file_id: 'ly1', chart_id: 'neonscribe/core-tune', chart_sha256: 'h-ly' });
const driveBs = s({ title: 'Blue', song_id: 'drv:bs1', format: 'barstock', chart_content: '| Cm7 |', chart_id: 'nico/blue' });
const drivePdf = s({ title: 'Scan', song_id: 'drv:pdf1', format: 'pdf-upload', pdf_file_id: 'pdf1' });
const shelf = [hostedLy, hostedBs, driveLy, driveBs, drivePdf];

describe('holdingOf: the five kinds', () => {
  it('hosted LilyPond', () => {
    expect(holdingOf(hostedLy)).toEqual({ store: 'hosted', form: 'lilypond', title: 'All of Me', entry: hostedLy });
  });
  it('hosted BarStock', () => {
    expect(holdingOf(hostedBs)).toMatchObject({ store: 'hosted', form: 'barstock' });
  });
  it('Drive LilyPond carries its file id, chart id and version', () => {
    expect(holdingOf(driveLy)).toEqual({ store: 'drive', form: 'lilypond', title: 'Core Tune', fileId: 'ly1', chartId: 'neonscribe/core-tune', version: 'h-ly', entry: driveLy });
  });
  it('Drive BarStock', () => {
    expect(holdingOf(driveBs)).toMatchObject({ store: 'drive', form: 'barstock', fileId: 'bs1', chartId: 'nico/blue' });
  });
  it('Drive PDF', () => {
    expect(holdingOf(drivePdf)).toMatchObject({ store: 'drive', form: 'pdf', fileId: 'pdf1' });
  });
  it('a hosted BarStock entry with no content yet is a hosted LilyPond holding (it needs the PDF path, as today)', () => {
    expect(holdingOf(s({ title: 'Half', song_id: 'id-half', format: 'barstock', chart_content: '' }))).toMatchObject({ store: 'hosted', form: 'lilypond' });
  });
  it('a Drive BarStock entry with no content yet is not a holding (Review Focus 5)', () => {
    expect(holdingOf(s({ title: 'Empty', song_id: 'drv:e1', format: 'barstock', chart_content: '' }))).toBeNull();
  });
});

describe('resolveChart: four ref shapes against the five holding kinds', () => {
  const cases: Array<[string, Parameters<typeof resolveRow>[0], string | null]> = [
    ['catalog id → hosted LilyPond', { songTitle: 'x', songID: 'id-allofme' }, 'hosted:lilypond'],
    ['catalog id → hosted BarStock', { songTitle: 'x', songID: 'id-bs' }, 'hosted:barstock'],
    ['drv: id → Drive LilyPond', { songTitle: 'x', songID: 'drv:ly1' }, 'drive:lilypond'],
    ['drv: id → Drive BarStock', { songTitle: 'x', songID: 'drv:bs1' }, 'drive:barstock'],
    ['drv: id → Drive PDF', { songTitle: 'x', songID: 'drv:pdf1' }, 'drive:pdf'],
    ['title → hosted LilyPond', { songTitle: 'All of Me' }, 'hosted:lilypond'],
    ['title → hosted BarStock', { songTitle: 'Hosted Chart' }, 'hosted:barstock'],
    ['title → Drive LilyPond', { songTitle: 'Core Tune' }, 'drive:lilypond'],
    ['title → Drive BarStock', { songTitle: 'Blue' }, 'drive:barstock'],
    ['title → Drive PDF', { songTitle: 'Scan' }, 'drive:pdf'],
    ['chart id → Drive LilyPond', { songTitle: 'x', chartId: 'neonscribe/core-tune' }, 'drive:lilypond'],
    ['chart id → Drive BarStock', { songTitle: 'x', chartId: 'nico/blue' }, 'drive:barstock'],
    ['chart id not on the shelf, songID hint → Drive PDF', { songTitle: 'x', chartId: 'nico/scan', songID: 'drv:pdf1' }, 'drive:pdf'],
    ['chart id not on the shelf, catalog songID hint → hosted', { songTitle: 'x', chartId: 'nico/aom', songID: 'id-allofme' }, 'hosted:lilypond'],
    ['chart id nobody holds', { songTitle: 'All of Me', chartId: 'eric/ghost' }, null],
    ['drv: id not on this shelf', { songTitle: 'All of Me', songID: 'drv:someone-elses' }, null],
    ['title nobody has', { songTitle: 'Nope' }, null],
  ];
  it.each(cases)('%s', (_name, row, expected) => {
    const res = resolveRow(row, shelf);
    expect(res.held ? `${res.holding.store}:${res.holding.form}` : null).toBe(expected);
  });

  it('a chart ref is never matched by title, and says who publishes it', () => {
    const res = resolveRow({ songTitle: 'All of Me', chartId: 'eric/all-of-me' }, shelf);
    expect(res).toEqual({ held: false, ref: { kind: 'chart', chartId: 'eric/all-of-me', title: 'All of Me' }, publisher: 'eric' });
  });
  it('a drv: ref not on this shelf is not held: no title fallback (spec change 5)', () => {
    const res = resolveRow({ songTitle: 'All of Me', songID: 'drv:gone' }, shelf);
    expect(res.held).toBe(false);
    expect(findShelfEntry(refFromRow({ songTitle: 'All of Me', songID: 'drv:gone' }), shelf)).toBeUndefined();
  });
  it('a catalog ref whose id is gone still falls back to an exact title match, as today', () => {
    const res = resolveRow({ songTitle: 'All of Me', songID: 'id-gone' }, shelf);
    expect(res.held && res.holding.entry).toBe(hostedLy);
  });
  it('a catalog ref naming the hosted songID of a Drive-won chart finds the Drive row by its hosted twin, not by title (Task 2.10)', () => {
    const won = s({
      title: 'All of Me (my copy)', song_id: 'drv:f1', format: 'lilypond', ly_file_id: 'f1', chart_id: 'neonscribe/all-of-me',
      hosted_twin: { song_id: 'id-allofme', title: 'All of Me' },
    });
    const sameTitle = s({ title: 'All of Me', song_id: 'drv:other', format: 'barstock', chart_content: '| C |' });
    const ref = refFromRow({ songTitle: 'All of Me', songID: 'id-allofme' });
    expect(findShelfEntry(ref, [sameTitle, won])).toBe(won);
    // The hosted row itself still wins where it is on the shelf (off the switch).
    expect(findShelfEntry(ref, [won, hostedLy])).toBe(hostedLy);
  });
  it('title collision: a title-only row resolves to the first entry, hosted before Drive (Review Focus 2)', () => {
    const mine = s({ title: 'All of Me', song_id: 'drv:mine', format: 'barstock', chart_content: '| C |' });
    const res = resolveRow({ songTitle: 'All of Me' }, [hostedLy, mine]);
    expect(res.held && res.holding.store).toBe('hosted');
  });
  it('two Drive copies of one chart id: the copy the row songID names wins (Review Focus 4)', () => {
    const pristine = s({ title: 'Blue', song_id: 'drv:a', format: 'barstock', chart_content: '| Cm7 |', chart_id: 'nico/blue', chart_sha256: 'h' });
    const fork = s({ title: 'Blue (2)', song_id: 'drv:b', format: 'barstock', chart_content: '| Cm9 |', chart_id: 'nico/blue' });
    const res = resolveRow({ songTitle: 'Blue', chartId: 'nico/blue', songID: 'drv:b' }, [pristine, fork]);
    expect(res.held && res.holding.fileId).toBe('b');
    const noHint = resolveRow({ songTitle: 'Blue', chartId: 'nico/blue' }, [pristine, fork]);
    expect(noHint.held && noHint.holding.fileId).toBe('a');
  });
  it('two catalog rows from one Core: the row written from the Lyrics entry opens the Lyrics entry', () => {
    const parent = { title: "Bernie's Tune", song_id: 's1', chart_id: 'neonscribe/bernie-s-tune', format: 'standard', default_key: 'bf', available_params: [], has_lyrics: false } as SongSummary;
    const lyrics = { ...parent, title: "Bernie's Tune (Lyrics)", has_lyrics: true } as SongSummary;
    const ref = { kind: 'chart' as const, chartId: 'neonscribe/bernie-s-tune', title: "Bernie's Tune (Lyrics)", songID: 's1' };
    expect(findShelfEntry(ref, [parent, lyrics])).toBe(lyrics);
    // Without a title match the first same-chart entry still wins (no title lookup).
    expect(findShelfEntry({ ...ref, title: 'Something Else' }, [parent, lyrics])).toBe(parent);
  });
  it("a row from an imported Drive copy of a catalog chart: the Drive copy when the row's songID names it, else the hosted one", () => {
    const hosted = { title: 'All of Me', song_id: 's1', chart_id: 'neonscribe/all-of-me', format: 'standard', default_key: 'c', available_params: [], has_lyrics: false } as SongSummary;
    const drive = { title: 'All of Me', song_id: 'drv:f1', chart_id: 'neonscribe/all-of-me', format: 'lilypond', ly_file_id: 'f1', default_key: 'c', available_params: [], has_lyrics: false } as SongSummary;
    const ref = { kind: 'chart' as const, chartId: 'neonscribe/all-of-me', title: 'All of Me', songID: 'drv:f1' };
    expect(findShelfEntry(ref, [hosted, drive])).toBe(drive);
    expect(findShelfEntry(ref, [hosted])).toBe(hosted);
    expect(findShelfEntry({ kind: 'chart', chartId: 'neonscribe/all-of-me', title: 'All of Me' }, [hosted, drive])).toBe(hosted);
  });
  it('a Drive BarStock entry with no content is found but not held (Review Focus 5)', () => {
    const empty = s({ title: 'Empty', song_id: 'drv:e1', format: 'barstock', chart_content: '' });
    expect(resolveRow({ songTitle: 'Empty', songID: 'drv:e1' }, [empty]).held).toBe(false);
    expect(findShelfEntry(refFromRow({ songTitle: 'Empty', songID: 'drv:e1' }), [empty])).toBe(empty);
  });
  it('resolveChart and resolveRow agree', () => {
    const row = { songTitle: 'x', songID: 'id-bs' };
    expect(resolveChart(refFromRow(row), shelf)).toEqual(resolveRow(row, shelf));
  });
});

describe('holdings straight from the store (bundle import plans against these)', () => {
  it('maps each stored format to its form', () => {
    expect(formOfStoredFormat('barstock')).toBe('barstock');
    expect(formOfStoredFormat('lilypond')).toBe('lilypond');
    expect(formOfStoredFormat('pdf-upload')).toBe('pdf');
  });
  it('a stored chart is a Drive holding with its file id, chart id and version', () => {
    expect(holdingOfStoredChart({ id: 'f1', title: 'Blue', format: 'pdf-upload', chartId: 'nico/blue', sha256: 'h' }))
      .toEqual({ store: 'drive', form: 'pdf', title: 'Blue', fileId: 'f1', chartId: 'nico/blue', version: 'h' });
    expect(holdingOfStoredChart({ id: 'f2', title: 'Plain', format: 'barstock' }))
      .toEqual({ store: 'drive', form: 'barstock', title: 'Plain', fileId: 'f2' });
  });
});

describe('findRowForOpenSong: the shelf row a viewer\'s songID names (Task 3.4)', () => {
  // On the render switch driveWins drops the hosted row and carries it on the
  // Drive row as hosted_twin; a viewer opened under the hosted id must still
  // find that Drive row.
  const won = s({
    title: 'All of Me', song_id: 'drv:f1', format: 'lilypond', ly_file_id: 'f1', chart_id: 'neonscribe/all-of-me',
    chart_sha256: 'sha-drive', hosted_twin: { song_id: 'id-allofme', title: 'All of Me', chart_sha256: 'sha-hosted' },
  });
  it('findRowForOpenSong matches the drive row by its hosted twin\'s song id', () => {
    expect(findRowForOpenSong([hostedBs, won], 'id-allofme')).toBe(won);
    expect(findRowForOpenSong([hostedBs, won], 'id-allofme')?.hosted_twin).toEqual({ song_id: 'id-allofme', title: 'All of Me', chart_sha256: 'sha-hosted' });
  });
  it('matches song_id first: the Drive row by its own id, the hosted row where it is still on the shelf (off the switch)', () => {
    expect(findRowForOpenSong([won], 'drv:f1')).toBe(won);
    expect(findRowForOpenSong([won, hostedLy], 'id-allofme')).toBe(hostedLy);
  });
  it('finds nothing with no songID, and never matches by title', () => {
    expect(findRowForOpenSong([won, hostedLy], null)).toBeUndefined();
    expect(findRowForOpenSong([won, hostedLy], undefined)).toBeUndefined();
    expect(findRowForOpenSong([won, hostedLy], '')).toBeUndefined();
    expect(findRowForOpenSong([won, hostedLy], 'All of Me')).toBeUndefined();
  });
  it('two Drive rows with one hosted twin id (two copies of one chart): the title picks the row, else the first', () => {
    const twin = { song_id: 'id-allofme', title: 'All of Me', chart_sha256: 'sha-hosted' };
    const pristine = s({ title: 'All of Me', song_id: 'drv:f1', format: 'lilypond', ly_file_id: 'f1', chart_id: 'neonscribe/all-of-me', hosted_twin: twin });
    const fork = s({ title: 'All of Me (my fork)', song_id: 'drv:f2', format: 'lilypond', ly_file_id: 'f2', chart_id: 'neonscribe/all-of-me', hosted_twin: twin });
    const shelfOfTwo = [pristine, fork];
    expect(findRowForOpenSong(shelfOfTwo, 'id-allofme', 'All of Me (my fork)')).toBe(fork);
    expect(findRowForOpenSong(shelfOfTwo, 'id-allofme', 'All of Me')).toBe(pristine);
    expect(findRowForOpenSong(shelfOfTwo, 'id-allofme')).toBe(pristine);
  });
});

describe('one Core hosted as two rows (saved items from before the catalog made one row per Core)', () => {
  // Both hosted rows carry the Core's stamp (one hosted song id) and one chart
  // id; only the title tells them apart.
  const plain = { title: 'Spring Is Here', song_id: 'sih', chart_id: 'neonscribe/spring-is-here', chart_sha256: 'sha-h', default_key: 'af', format: 'standard', tempo_bpm: 70 } as SongSummary;
  const billEvans = { ...plain, title: 'Spring Is Here (Bill Evans)', tempo_bpm: 57 } as SongSummary;
  const core: StoredChart = { id: 'f1', title: 'Spring Is Here', format: 'lilypond', chartId: 'neonscribe/spring-is-here', sha256: 'sha-d', createdAt: '', updatedAt: '' };

  it('off the switch the same items open the hosted rows, as today', () => {
    const offSwitch = mergeCatalog([plain, billEvans], [core], 'u');
    const res = resolveRow({ songTitle: 'Spring Is Here (Bill Evans)', songID: 'sih', chartId: 'neonscribe/spring-is-here' }, offSwitch);
    expect(res.held && res.holding.entry).toBe(billEvans);
  });

  // The case the one-row-per-Core change rests on: saved items that name the
  // dropped second row still open the surviving Drive row on the switch, both
  // on today's one-row catalog and on an old cached two-row one.
  const BE = 'Spring Is Here (Bill Evans)';
  const savedItems = [
    { songTitle: BE, songID: 'drv:f1#' + BE, chartId: plain.chart_id },
    { songTitle: BE, songID: 'drv:f1#' + BE },
    { songTitle: BE, songID: plain.song_id },
    { songTitle: BE, songID: plain.song_id, chartId: plain.chart_id },
  ];
  const shelves: Array<[string, SongSummary[]]> = [
    ['the one-row catalog', mergeCatalog([plain], [core], 'u', { driveWins: true })],
    ['a stale cached two-row catalog', mergeCatalog([plain, billEvans], [core], 'u', { driveWins: true })],
  ];
  describe.each(shelves)('on the switch, %s', (_name, shelfOnSwitch) => {
    it('has one row, the Drive row on file f1', () => {
      expect(shelfOnSwitch.map((r) => r.song_id)).toEqual(['drv:f1']);
    });
    it.each(savedItems.map((item, i) => [i, item] as const))('saved item %i opens the Drive row', (_i, item) => {
      const res = resolveRow(item, shelfOnSwitch);
      expect(res.held && res.holding.entry.song_id).toBe('drv:f1');
      expect(res.held && res.holding).toMatchObject({ store: 'drive', form: 'lilypond', fileId: 'f1' });
    });
    it('findRowForOpenSong finds nothing under a dropped rendition id', () => {
      expect(findRowForOpenSong(shelfOnSwitch, 'drv:f1#' + BE)).toBeUndefined();
    });
  });

  describe('after a switch-off, an item written on the switch from the second row', () => {
    const offSwitch = mergeCatalog([plain, billEvans], [core], 'u');
    const driveF = offSwitch.find((r) => r.song_id === 'drv:f1')!;
    const suffixed = 'drv:f1#Spring Is Here (Bill Evans)';

    it('chart ref with the suffixed songID and the second title opens hosted B, not the Drive row', () => {
      expect(driveF).toBeDefined();
      const item = { songTitle: 'Spring Is Here (Bill Evans)', songID: suffixed, chartId: 'neonscribe/spring-is-here' };
      expect(findShelfEntry(refFromRow(item), offSwitch)).toBe(billEvans);
    });

    it('drive ref with the suffixed songID and the second title opens hosted B', () => {
      const item = { songTitle: 'Spring Is Here (Bill Evans)', songID: suffixed };
      expect(findShelfEntry(refFromRow(item), offSwitch)).toBe(billEvans);
    });

    it('guard: an unsuffixed drv: ref with a renamed title still resolves to its own row', () => {
      const chartItem = { songTitle: 'My renamed copy', songID: 'drv:f1', chartId: 'neonscribe/spring-is-here' };
      expect(findShelfEntry(refFromRow(chartItem), offSwitch)).toBe(driveF);
      expect(findShelfEntry(refFromRow({ songTitle: 'My renamed copy', songID: 'drv:f1' }), offSwitch)).toBe(driveF);
    });
  });
});

describe('a collection file: one PDF, several page-range entries', () => {
  const entry = (title: string, first: number, last: number) =>
    s({ title, song_id: collectionEntrySongId('abc', { first, last }), format: 'pdf-upload', pdf_file_id: 'abc' });
  const collectionShelf = [entry('Autumn Leaves', 1, 2), entry('Wave', 3, 5), entry('Wave', 6, 6)];

  it('a drive ref with pages finds that entry and no other', () => {
    expect(findShelfEntry({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 6, last: 6 } }, collectionShelf)?.song_id).toBe('drv:abc#p6-6');
    expect(findShelfEntry({ kind: 'drive', fileId: 'abc', title: 'Wave', pages: { first: 7, last: 8 } }, collectionShelf)).toBeUndefined();
  });

  it('two songs on one page under one plain id: the line\'s title picks among them; a lone row stands whatever its title; else the first', () => {
    const first = entry('First', 5, 5);
    const second = entry('Second', 5, 5);
    const ref = (title: string) => ({ kind: 'drive' as const, fileId: 'abc', title, pages: { first: 5, last: 5 } });
    expect(findShelfEntry(ref('Second'), [first, second])).toBe(second);
    expect(findShelfEntry(ref('First'), [first, second])).toBe(first);
    expect(findShelfEntry(ref('Renamed'), [second])).toBe(second);
    expect(findShelfEntry(ref('Renamed'), [first, second])).toBe(first);
  });
});

describe('an entry song id carries its entry id (ruled 2026-12-07); the plain form is still read', () => {
  const entry = (title: string, entryId: string, first = 5, last = 5, chartId?: string) => s({
    title, song_id: collectionEntrySongId('abc', { first, last }, entryId), format: 'pdf-upload', pdf_file_id: 'abc',
    pdf_pages: { first, last }, collection_id: 'abc', collection_title: 'Vol 1', collection_entry_id: entryId,
    ...(chartId ? { chart_id: chartId } : {}),
  });
  // Shelf order is by title, not by entry id: Alpha is e10, Beta is e9, Gamma is e2 on other pages.
  const ALPHA = entry('Alpha', 'e10');
  const BETA = entry('Beta', 'e9');
  const GAMMA = entry('Gamma', 'e2', 6, 7);
  const shelf2 = [ALPHA, BETA, GAMMA];
  const row = (songID: string, songTitle: string, chartId?: string) => refFromRow({ songTitle, songID, ...(chartId ? { chartId } : {}) });

  describe('findShelfEntry (a setlist line, a history entry)', () => {
    it('the entry-id form names its own entry, whatever the line\'s title', () => {
      expect(findShelfEntry(row('drv:abc#p5-5.e9', 'Beta'), shelf2)).toBe(BETA);
      expect(findShelfEntry(row('drv:abc#p5-5.e9', 'Alpha'), shelf2)).toBe(BETA);
      expect(findShelfEntry(row('drv:abc#p5-5.e10', 'Renamed'), shelf2)).toBe(ALPHA);
    });

    it('the entry-id form of an entry that is gone names nothing: never another song on those pages', () => {
      expect(findShelfEntry(row('drv:abc#p5-5.e4', 'Alpha'), shelf2)).toBeUndefined();
      expect(findShelfEntry(row('drv:abc#p5-5.e4', 'Removed'), [BETA])).toBeUndefined();
      // The same entry id on other pages (a page edit) is another id.
      expect(findShelfEntry(row('drv:abc#p6-6.e2', 'Gamma'), shelf2)).toBeUndefined();
    });

    it('the plain form: the one entry on those pages, whatever its title', () => {
      expect(findShelfEntry(row('drv:abc#p6-7', 'Gamma'), shelf2)).toBe(GAMMA);
      expect(findShelfEntry(row('drv:abc#p6-7', 'Renamed'), shelf2)).toBe(GAMMA);
      expect(findShelfEntry(row('drv:abc#p8-9', 'Gamma'), shelf2)).toBeUndefined();
      expect(findShelfEntry(row('drv:xyz#p6-7', 'Gamma'), shelf2)).toBeUndefined();
    });

    it('the plain form with several entries on those pages: the line\'s title, else the lowest entry id', () => {
      expect(findShelfEntry(row('drv:abc#p5-5', 'Alpha'), shelf2)).toBe(ALPHA);
      expect(findShelfEntry(row('drv:abc#p5-5', 'Beta'), shelf2)).toBe(BETA);
      // e9 before e10: by number, not by text and not by shelf order.
      expect(findShelfEntry(row('drv:abc#p5-5', 'Renamed'), shelf2)).toBe(BETA);
    });

    it('a line with a chart id finds its entry by chart id under either form', () => {
      const withChart = [entry('Alpha', 'e10', 5, 5, 'nico/alpha'), entry('Beta', 'e9', 5, 5, 'nico/beta')];
      expect(findShelfEntry(row('drv:abc#p5-5', 'Whatever', 'nico/alpha'), withChart)).toBe(withChart[0]);
      expect(findShelfEntry(row('drv:abc#p5-5.e10', 'Whatever', 'nico/alpha'), withChart)).toBe(withChart[0]);
    });

    it('a line with a chart id no row carries falls back to its song id, the plain form included', () => {
      expect(findShelfEntry(row('drv:abc#p6-7', 'Gamma', 'nico/gone'), shelf2)).toBe(GAMMA);
      expect(findShelfEntry(row('drv:abc#p5-5.e9', 'Beta', 'nico/gone'), shelf2)).toBe(BETA);
      expect(findShelfEntry(row('drv:abc#p5-5.e4', 'Beta', 'nico/gone'), shelf2)).toBeUndefined();
    });
  });

  describe('findRowForOpenSong (a viewer\'s song id)', () => {
    it('the entry-id form finds its row; a gone entry finds none', () => {
      expect(findRowForOpenSong(shelf2, 'drv:abc#p5-5.e9', 'Alpha')).toBe(BETA);
      expect(findRowForOpenSong(shelf2, 'drv:abc#p5-5.e4', 'Alpha')).toBeUndefined();
    });

    it('the plain form finds the entry on those pages: the title among several, else the lowest entry id', () => {
      expect(findRowForOpenSong(shelf2, 'drv:abc#p6-7')).toBe(GAMMA);
      expect(findRowForOpenSong(shelf2, 'drv:abc#p5-5', 'Alpha')).toBe(ALPHA);
      expect(findRowForOpenSong(shelf2, 'drv:abc#p5-5')).toBe(BETA);
    });
  });

  describe('resolveOpenSongRow (Edit details and Delete)', () => {
    it('the entry-id form names the row with no entry key in the metadata, whatever the title', () => {
      expect(resolveOpenSongRow(shelf2, { songID: 'drv:abc#p5-5.e9', title: 'Renamed' })).toBe(BETA);
      expect(resolveOpenSongRow(shelf2, { songID: 'drv:abc#p5-5.e4', title: 'Beta' })).toBeUndefined();
    });

    it('the plain form with no entry key: only the one row of the open song\'s title, as before', () => {
      expect(resolveOpenSongRow(shelf2, { songID: 'drv:abc#p5-5', title: 'Beta' })).toBe(BETA);
      expect(resolveOpenSongRow(shelf2, { songID: 'drv:abc#p5-5', title: 'Renamed' })).toBeUndefined();
      expect(resolveOpenSongRow(shelf2, { songID: 'drv:abc#p6-7', title: 'Renamed' })).toBeUndefined();
    });
  });

  it('sameShelfRow finds a row handed over under the plain form by its entry id', () => {
    const old = { ...BETA, song_id: 'drv:abc#p5-5' };
    expect(sameShelfRow(shelf2, old)).toBe(BETA);
  });

  it('the shelf mints the entry-id form, so two songs on one page are two song ids', () => {
    const merged = mergeCatalog([], [], 'u1', { collections: [{
      id: 'abc', title: 'Vol 1', contentsId: 'c1', nextEntry: 3, updatedAt: 't', createdAt: 't',
      entries: [{ id: 'e1', title: 'First', first: 5, last: 5 }, { id: 'e2', title: 'Second', first: 5, last: 5 }],
    }] });
    expect(merged.map((r) => r.song_id)).toEqual(['drv:abc#p5-5.e1', 'drv:abc#p5-5.e2']);
  });
});

describe('the open song of a PDF with many songs, under the plain song id (before 2026-12-07) two songs on one page shared', () => {
  const entry = (title: string, entryId: string) => s({
    title, song_id: 'drv:abc#p5-5', format: 'pdf-upload', pdf_file_id: 'abc',
    pdf_pages: { first: 5, last: 5 }, collection_id: 'abc', collection_title: 'Vol 1', collection_entry_id: entryId,
  });
  const FIRST = entry('First', 'e1');
  const SECOND = entry('Second', 'e2');
  const open = (title: string | undefined, collectionEntryId?: string) => ({
    songID: 'drv:abc#p5-5', title, ...(collectionEntryId ? { collectionId: 'abc', collectionEntryId } : {}),
  });

  describe('resolveOpenSongRow (Edit details and Delete)', () => {
    it('by entry id when the metadata has one, whatever the titles', () => {
      expect(resolveOpenSongRow([FIRST, SECOND], open('Second', 'e2'))).toBe(SECOND);
      expect(resolveOpenSongRow([FIRST, SECOND], open('Renamed', 'e2'))).toBe(SECOND);
      expect(resolveOpenSongRow([FIRST, entry('First', 'e2')], open('First', 'e2'))?.collection_entry_id).toBe('e2');
    });

    it('open on the first song, removed elsewhere: the second song left alone with the id is never it', () => {
      expect(resolveOpenSongRow([SECOND], open('First', 'e1'))).toBeUndefined();
      expect(resolveOpenSongRow([SECOND], open('First'))).toBeUndefined();
    });

    it('with no entry id: the one row with the open song\'s title among those carrying the id, else none', () => {
      expect(resolveOpenSongRow([FIRST, SECOND], open('Second'))).toBe(SECOND);
      expect(resolveOpenSongRow([FIRST], open('First'))).toBe(FIRST);
      expect(resolveOpenSongRow([FIRST, SECOND], open('Third'))).toBeUndefined();
      expect(resolveOpenSongRow([FIRST, entry('First', 'e2')], open('First'))).toBeUndefined();
      expect(resolveOpenSongRow([FIRST, SECOND], open(undefined))).toBeUndefined();
      expect(resolveOpenSongRow([FIRST], open('Renamed'))).toBeUndefined();
    });

    it('any other song: findRowForOpenSong\'s answer', () => {
      const twin = s({ title: 'All of Me', song_id: 'drv:f1', hosted_twin: { song_id: 'h1' } as SongSummary['hosted_twin'] });
      expect(resolveOpenSongRow([twin], { songID: 'h1', title: 'All of Me' })).toBe(findRowForOpenSong([twin], 'h1', 'All of Me'));
      expect(resolveOpenSongRow([FIRST], { songID: null, title: 'First' })).toBeUndefined();
    });
  });

  describe('findOpenSongRow (the pointer, the version, the hosted twin)', () => {
    it('by entry id when the metadata has one; none when that entry is gone', () => {
      expect(findOpenSongRow([FIRST, SECOND], open('Second', 'e2'))).toBe(SECOND);
      expect(findOpenSongRow([SECOND], open('First', 'e1'))).toBeUndefined();
    });

    it('with no entry id: the row with the title among those carrying the id', () => {
      expect(findOpenSongRow([FIRST, SECOND], open('Second'))).toBe(SECOND);
      expect(findRowForOpenSong([FIRST, SECOND], 'drv:abc#p5-5', 'Second')).toBe(SECOND);
      expect(findRowForOpenSong([FIRST, SECOND], 'drv:abc#p5-5')).toBe(FIRST);
    });
  });

  describe('sameShelfRow (a row handed to the viewer, found again on the current shelf)', () => {
    it('a song of such a PDF by its entry id; any other row by song id, the title breaking a tie', () => {
      const relisted = { ...SECOND, default_key: 'g' };
      expect(sameShelfRow([FIRST, relisted], SECOND)).toBe(relisted);
      expect(sameShelfRow([FIRST], SECOND)).toBeUndefined();
      const plain = s({ title: 'Blue', song_id: 'drv:p1' });
      expect(sameShelfRow([plain], { ...plain })).toBe(plain);
    });
  });
});
