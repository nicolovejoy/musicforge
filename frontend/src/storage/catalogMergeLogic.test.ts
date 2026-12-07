import { describe, it, expect } from 'vitest';
import { collectionEntryToSummary, mergeCatalog, storedChartToSummary } from './catalogMergeLogic';
import { isCollectionEntry, isUploadedPdfSong, type SongSummary } from '@/types/catalog';
import type { CollectionEntry, StoredChart, StoredCollection } from './driveTypes';

const api: SongSummary[] = [
  { title: 'Lush Life', default_key: 'af', format: 'standard' } as SongSummary,
  { title: 'Autumn Leaves', default_key: 'g', format: 'standard' } as SongSummary,
];

describe('storedChartToSummary', () => {
  it('maps a barstock chart with content, key from headers, drv: id and owner', () => {
    const chart: StoredChart = { id: 'f1', title: 'All of Me', format: 'barstock', content: 'Title: All of Me\nKey: F\n', createdAt: 'c', updatedAt: 'u' };
    const s = storedChartToSummary(chart, 'uid-1');
    expect(s).toMatchObject({ title: 'All of Me', format: 'barstock', chart_content: chart.content, song_id: 'drv:f1', owner_id: 'uid-1', default_key: 'f', updated_at: 'u' });
  });
  it('maps an uploaded PDF with pdf_file_id and no key when none is stored', () => {
    const chart: StoredChart = { id: 'f2', title: 'Blue Bossa', format: 'pdf-upload', createdAt: 'c', updatedAt: 'u' };
    const s = storedChartToSummary(chart, 'u');
    expect(s).toMatchObject({ title: 'Blue Bossa', format: 'pdf-upload', pdf_file_id: 'f2', song_id: 'drv:f2', default_key: '' });
    expect(s).not.toHaveProperty('composer');
    expect(s).not.toHaveProperty('written_for');
  });
  it('maps an uploaded PDF\'s stored key, composer and written-for onto its summary', () => {
    const chart: StoredChart = { id: 'f2', title: 'Blue Bossa', format: 'pdf-upload', defaultKey: 'ef', composer: 'Jobim', writtenFor: 'Bb', createdAt: 'c', updatedAt: 'u' };
    expect(storedChartToSummary(chart, 'u')).toMatchObject({ default_key: 'ef', composer: 'Jobim', written_for: 'Bb' });
  });
  it('carries a chart\'s canonical id and hash onto its summary (stage 1: the merged catalog is the shelf)', () => {
    const chart: StoredChart = { id: 'f9', title: 'Blue', format: 'barstock', content: 'Title: Blue\n| C |', chartId: 'nico/blue', sha256: 'abc', updatedAt: 't', createdAt: 't' };
    const summary = storedChartToSummary(chart, 'u1');
    expect(summary.chart_id).toBe('nico/blue');
    expect(summary.chart_sha256).toBe('abc');
    const bare = storedChartToSummary({ id: 'f8', title: 'Scan', format: 'pdf-upload', updatedAt: 't', createdAt: 't' }, 'u1');
    expect(bare).not.toHaveProperty('chart_id');
    expect(bare).not.toHaveProperty('chart_sha256');
  });
  it('carries the header\'s tempo and time signature, so a Drive chart opens with them (#721)', () => {
    const chart: StoredChart = { id: 'f3', title: 'Smoke 721', format: 'barstock', content: 'Title: Smoke 721\nKey: C\nTempo: 96\nTime: 3/4\n\n[A]\n| C |\n', createdAt: 'c', updatedAt: 'u' };
    expect(storedChartToSummary(chart, 'u')).toMatchObject({ tempo_bpm: 96, time_signature: '3/4' });
  });
  it('carries null tempo and time when the header has none (#721)', () => {
    const chart: StoredChart = { id: 'f4', title: 'Bare', format: 'barstock', content: 'Title: Bare\nKey: C\n\n[A]\n| C |\n', createdAt: 'c', updatedAt: 'u' };
    const s = storedChartToSummary(chart, 'u');
    expect(s.tempo_bpm).toBeNull();
    expect(s.time_signature).toBeNull();
  });
  it('a tempo outside 20–400 or not an integer, and a time that is not N/N, are null, never NaN or junk (#721)', () => {
    const mk = (header: string): StoredChart => ({ id: 'f5', title: 'Odd', format: 'barstock', content: `Title: Odd\n${header}\n\n[A]\n| C |\n`, createdAt: 'c', updatedAt: 'u' });
    expect(storedChartToSummary(mk('Tempo: fast'), 'u').tempo_bpm).toBeNull();
    expect(storedChartToSummary(mk('Tempo: 12'), 'u').tempo_bpm).toBeNull();
    expect(storedChartToSummary(mk('Tempo: 401'), 'u').tempo_bpm).toBeNull();
    expect(storedChartToSummary(mk('Tempo: 120.5'), 'u').tempo_bpm).toBe(120);
    expect(storedChartToSummary(mk('Tempo: 96 bpm'), 'u').tempo_bpm).toBe(96);
    expect(storedChartToSummary(mk('Tempo: 120'), 'u').tempo_bpm).toBe(120);
    expect(storedChartToSummary(mk('Time: swing'), 'u').time_signature).toBeNull();
    expect(storedChartToSummary(mk('Time: 4/4'), 'u').time_signature).toBe('4/4');
  });
});

describe('mergeCatalog', () => {
  it('interleaves Drive charts into the sorted catalog', () => {
    const drive: StoredChart[] = [{ id: 'f', title: 'Blue Bossa', format: 'pdf-upload', createdAt: '', updatedAt: '' }];
    expect(mergeCatalog(api, drive, 'u').map((s) => s.title)).toEqual(['Autumn Leaves', 'Blue Bossa', 'Lush Life']);
  });
  it('keeps both when a Drive title equals a catalog title (different ids)', () => {
    const drive: StoredChart[] = [{ id: 'f', title: 'Lush Life', format: 'barstock', content: 'Title: Lush Life\n', createdAt: '', updatedAt: '' }];
    const merged = mergeCatalog(api, drive, 'u');
    expect(merged.filter((s) => s.title === 'Lush Life')).toHaveLength(2);
  });
  it('returns the api list untouched when there are no Drive charts', () => {
    expect(mergeCatalog(api, [], 'u')).toEqual(api);
  });
});

describe('storedChartToSummary — lilypond (bundle redesign)', () => {
  it('maps a Drive-held LilyPond chart to a lilypond summary', () => {
    const chart: StoredChart = { id: 'f3', title: 'All of Me', format: 'lilypond', chartId: 'eric/all-of-me', updatedAt: 't', createdAt: 't' };
    expect(storedChartToSummary(chart, 'u')).toMatchObject({ format: 'lilypond', ly_file_id: 'f3', song_id: 'drv:f3', default_key: 'c' });
  });
  it('carries the chart\'s recorded own key as default_key (#682)', () => {
    const chart: StoredChart = { id: 'f4', title: 'Body and Soul', format: 'lilypond', defaultKey: 'df', updatedAt: 't', createdAt: 't' };
    expect(storedChartToSummary(chart, 'u')).toMatchObject({ format: 'lilypond', default_key: 'df' });
  });
});

describe('mergeCatalog — driveWins', () => {
  const hosted: SongSummary[] = [
    { title: 'All of Me', song_id: 'aom', chart_id: 'eric/all-of-me', default_key: 'c', format: 'lilypond' } as SongSummary,
    { title: 'Blue Bossa', song_id: 'bb', chart_id: 'eric/blue-bossa', default_key: 'c', format: 'lilypond' } as SongSummary,
  ];
  const drive: StoredChart[] = [{ id: 'f1', title: 'All of Me', format: 'lilypond', chartId: 'eric/all-of-me', createdAt: '', updatedAt: '' }];

  it('drive wins on the switch', () => {
    const merged = mergeCatalog(hosted, drive, 'u', { driveWins: true });
    expect(merged.filter((s) => s.title === 'All of Me').map((s) => s.song_id)).toEqual(['drv:f1']);
    expect(merged.map((s) => s.title)).toEqual(['All of Me', 'Blue Bossa']);
  });
  it('both rows kept off the switch', () => {
    expect(mergeCatalog(hosted, drive, 'u').filter((s) => s.title === 'All of Me')).toHaveLength(2);
    expect(mergeCatalog(hosted, drive, 'u', { driveWins: false }).filter((s) => s.title === 'All of Me')).toHaveLength(2);
  });
  it('keeps the hosted row when the Drive chart is not lilypond', () => {
    const bar: StoredChart[] = [{ id: 'f2', title: 'All of Me', format: 'barstock', content: 'Title: All of Me\n', chartId: 'eric/all-of-me', createdAt: '', updatedAt: '' }];
    expect(mergeCatalog(hosted, bar, 'u', { driveWins: true }).filter((s) => s.title === 'All of Me')).toHaveLength(2);
  });
  it('returns the api list untouched with no Drive charts', () => {
    expect(mergeCatalog(hosted, [], 'u', { driveWins: true })).toBe(hosted);
  });

  const richHosted: SongSummary[] = [{
    title: 'All of Me (Eric)', song_id: 'aom', chart_id: 'eric/all-of-me', default_key: 'c', format: 'standard',
    whatkey_octave: 1, available_params: ['alternateChords'], available_options: { toggles: ['hideLyrics'] },
    presets: [], has_lyrics: true, tempo_bpm: 120, tempo_style: 'Swing', tempo_source: 'eric', tempo_note_value: 4,
    time_signature: '4/4', low_note_midi: 60, high_note_midi: 74, composer: 'Simons',
  } as unknown as SongSummary];

  it("keeps the twin's whatkey_octave and available_params on the Drive row under driveWins", () => {
    const merged = mergeCatalog(richHosted, drive, 'u', { driveWins: true });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      // The Drive row is the row: its own id and format, the twin's title.
      song_id: 'drv:f1', title: 'All of Me (Eric)', format: 'lilypond', ly_file_id: 'f1', chart_id: 'eric/all-of-me',
      whatkey_octave: 1, available_params: ['alternateChords'], available_options: { toggles: ['hideLyrics'] },
      presets: [], has_lyrics: true, tempo_bpm: 120, tempo_style: 'Swing', tempo_source: 'eric', tempo_note_value: 4,
      time_signature: '4/4', low_note_midi: 60, high_note_midi: 74,
      hosted_twin: { song_id: 'aom', title: 'All of Me (Eric)' },
    });
  });

  it('records the twin\'s chart_sha256 on hosted_twin, and none when the hosted row has none (Task 2.10)', () => {
    const withSha = [{ ...richHosted[0], chart_sha256: 'sha-hosted' }] as SongSummary[];
    expect(mergeCatalog(withSha, drive, 'u', { driveWins: true })[0].hosted_twin)
      .toStrictEqual({ song_id: 'aom', title: 'All of Me (Eric)', chart_sha256: 'sha-hosted' });
    expect(mergeCatalog(richHosted, drive, 'u', { driveWins: true })[0].hosted_twin)
      .toStrictEqual({ song_id: 'aom', title: 'All of Me (Eric)' });
  });

  it('carries the twin\'s public flag and composer, so a Drive-won chart stays under the Public domain filter (Task 2.10)', () => {
    const publicHosted = [{ ...richHosted[0], public: true }] as SongSummary[];
    expect(mergeCatalog(publicHosted, drive, 'u', { driveWins: true })[0]).toMatchObject({ public: true, composer: 'Simons' });
  });

  it('carries the twin\'s first_published_at, so a Drive-won chart keeps its place under Recently added (#882)', () => {
    const stamped = [{ ...richHosted[0], first_published_at: '2019-05-05T10:00:00.000Z' }] as SongSummary[];
    expect(mergeCatalog(stamped, drive, 'u', { driveWins: true })[0])
      .toMatchObject({ song_id: 'drv:f1', first_published_at: '2019-05-05T10:00:00.000Z' });
  });

  it('of two hosted rows with the Drive chart\'s id, the twin is the one with the Drive title, not the first in API order (Task 2.10)', () => {
    const twoRows = [
      { title: 'All of Me (with harmony)', song_id: 'aom-h', chart_id: 'eric/all-of-me', default_key: 'c', format: 'standard', whatkey_octave: 0 },
      { title: 'All of Me', song_id: 'aom', chart_id: 'eric/all-of-me', default_key: 'c', format: 'standard', whatkey_octave: 1 },
    ] as SongSummary[];
    const merged = mergeCatalog(twoRows, drive, 'u', { driveWins: true });
    // The other hosted row is dropped; the catalog no longer hosts two rows per Core.
    expect(merged).toHaveLength(1);
    expect(merged.find((r) => r.song_id === 'drv:f1')).toMatchObject({ whatkey_octave: 1, hosted_twin: { song_id: 'aom', title: 'All of Me' } });
    // No title match: the first in API order, as before.
    const other = [{ ...drive[0], title: 'All of Me (mine)' }];
    expect(mergeCatalog(twoRows, other, 'u', { driveWins: true }).find((r) => r.song_id === 'drv:f1')?.hosted_twin)
      .toEqual({ song_id: 'aom-h', title: 'All of Me (with harmony)' });
  });

  it("a Drive-won row takes its twin's title", () => {
    // Gate B item (c): bundle-1 named Drive files from the Core filename
    // ("St Louis Blues"); the row shows the catalog's title. Id, format and
    // chart identity stay the Drive row's.
    const stLouis = [
      { title: 'St. Louis Blues', song_id: 'slb', chart_id: 'neonscribe/st-louis-blues', chart_sha256: 'sha-h', default_key: 'g', format: 'standard' },
    ] as SongSummary[];
    const fromBundle: StoredChart[] = [{
      id: 'f9', title: 'St Louis Blues', format: 'lilypond', chartId: 'neonscribe/st-louis-blues', sha256: 'sha-d', createdAt: '', updatedAt: '',
    }];
    const merged = mergeCatalog(stLouis, fromBundle, 'u', { driveWins: true });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      title: 'St. Louis Blues', song_id: 'drv:f9', format: 'lilypond', ly_file_id: 'f9',
      chart_id: 'neonscribe/st-louis-blues', chart_sha256: 'sha-d',
      hosted_twin: { song_id: 'slb', title: 'St. Louis Blues', chart_sha256: 'sha-h' },
    });
    // Off the switch nothing is carried: the Drive row keeps its own title.
    expect(mergeCatalog(stLouis, fromBundle, 'u').find((s) => s.song_id === 'drv:f9')?.title).toBe('St Louis Blues');
  });

  it('carries nothing off the switch: both rows as today', () => {
    const merged = mergeCatalog(richHosted, drive, 'u');
    const driveRow = merged.find((s) => s.song_id === 'drv:f1')!;
    expect(driveRow.available_params).toEqual([]);
    expect(driveRow).not.toHaveProperty('whatkey_octave');
    expect(driveRow).not.toHaveProperty('hosted_twin');
  });
});

describe('mergeCatalog — an old cached catalog that hosts one Core as two rows', () => {
  // Spring Is Here and Spring Is Here (Bill Evans): two catalog rows on ONE
  // Core file, so one chart id, one Core stamp (the same hosted song id) and
  // one Drive file; the rows differ by their wrapper (tempo, title).
  const plain = {
    title: 'Spring Is Here', song_id: 'sih', chart_id: 'neonscribe/spring-is-here', chart_sha256: 'sha-h',
    default_key: 'af', format: 'standard', whatkey_octave: 0, available_params: [],
    available_options: { choices: { alternateChords: ['hlrb', 'billevans'] } }, presets: [], has_lyrics: true,
    tempo_bpm: 70, tempo_style: 'Ballad', tempo_source: 'Ahmad Jamal 1955', tempo_note_value: 4, time_signature: '4/4',
    low_note_midi: 60, high_note_midi: 72, composer: 'Rodgers', public: false,
  } as unknown as SongSummary;
  const billEvans = {
    ...plain, title: 'Spring Is Here (Bill Evans)', tempo_bpm: 57, tempo_style: 'Slow Ballad', tempo_source: 'Bill Evans 1960',
  } as SongSummary;
  const other = { title: 'Stella by Starlight', song_id: 'sbs', chart_id: 'neonscribe/stella', default_key: 'bf', format: 'standard' } as SongSummary;
  const api = [plain, billEvans, other];
  const core: StoredChart = {
    id: 'f1', title: 'Spring Is Here', format: 'lilypond', chartId: 'neonscribe/spring-is-here', sha256: 'sha-d', createdAt: '', updatedAt: '',
  };

  it('off the switch both hosted rows and the Drive row are unchanged', () => {
    for (const opts of [undefined, { driveWins: false }]) {
      const merged = mergeCatalog(api, [core], 'u', opts);
      expect(merged).toHaveLength(4);
      expect(merged.filter((r) => r.song_id === 'sih')).toEqual([plain, billEvans]);
      expect(merged[0]).toBe(plain);
      expect(merged.find((r) => r.song_id === 'drv:f1')).toStrictEqual(storedChartToSummary(core, 'u'));
    }
  });

  it('a two-file two-row Core (Stumbling) still yields two Drive rows and no extra', () => {
    const stumbling = { title: 'Stumbling', song_id: 'st', chart_id: 'neonscribe/stumbling', default_key: 'g', format: 'standard' } as SongSummary;
    const harmony = { title: 'Stumbling (with harmony)', song_id: 'sth', chart_id: 'neonscribe/stumbling-harmony', default_key: 'f', format: 'standard' } as SongSummary;
    const files: StoredChart[] = [
      { id: 'g1', title: 'Stumbling', format: 'lilypond', chartId: 'neonscribe/stumbling', createdAt: '', updatedAt: '' },
      { id: 'g2', title: 'Stumbling (with harmony)', format: 'lilypond', chartId: 'neonscribe/stumbling-harmony', createdAt: '', updatedAt: '' },
    ];
    const merged = mergeCatalog([stumbling, harmony], files, 'u', { driveWins: true });
    expect(merged.map((r) => [r.title, r.song_id, r.hosted_twin?.song_id])).toEqual([
      ['Stumbling', 'drv:g1', 'st'],
      ['Stumbling (with harmony)', 'drv:g2', 'sth'],
    ]);
  });
});

describe('added_at, when a Drive file was created (chart import Phase 3)', () => {
  it('maps createdAt onto a PDF, a BarStock and a LilyPond row', () => {
    const at = '2026-11-30T10:00:00.000Z';
    const pdf: StoredChart = { id: 'p1', title: 'A', format: 'pdf-upload', createdAt: at, updatedAt: 'u' };
    const bar: StoredChart = { id: 'b1', title: 'B', format: 'barstock', content: 'Title: B\n| C |', createdAt: at, updatedAt: 'u' };
    const ly: StoredChart = { id: 'l1', title: 'L', format: 'lilypond', createdAt: at, updatedAt: 'u' };
    for (const chart of [pdf, bar, ly]) expect(storedChartToSummary(chart, 'u').added_at).toBe(at);
  });
  it('leaves added_at off when createdAt is empty', () => {
    const chart: StoredChart = { id: 'p2', title: 'A', format: 'pdf-upload', createdAt: '', updatedAt: 'u' };
    expect(storedChartToSummary(chart, 'u')).not.toHaveProperty('added_at');
  });
  it('a Drive LilyPond row that wins over its hosted twin keeps its own added_at and the twin\'s first_published_at', () => {
    const hostedTwin = [{
      title: 'Wave', song_id: 'w1', chart_id: 'eric/wave', default_key: 'c', format: 'standard', first_published_at: '2019-05-05T10:00:00.000Z',
    }] as SongSummary[];
    const drive: StoredChart[] = [{ id: 'l2', title: 'Wave', format: 'lilypond', chartId: 'eric/wave', createdAt: '2026-11-01T08:00:00.000Z', updatedAt: 'u' }];
    expect(mergeCatalog(hostedTwin, drive, 'u', { driveWins: true })[0])
      .toMatchObject({ song_id: 'drv:l2', added_at: '2026-11-01T08:00:00.000Z', first_published_at: '2019-05-05T10:00:00.000Z' });
  });
});

describe('each song of a PDF with many songs is a Drive row', () => {
  const collection: StoredCollection = {
    id: 'abc', title: 'Standards Vol 1', sha256: 'h', contentsId: 'cc', entries: [], nextEntry: 1, createdAt: 't', updatedAt: 't2',
  };
  const wave: CollectionEntry = { id: 'e2', title: 'Wave', first: 7, last: 12, chartId: 'nico/wave', composer: 'Jobim', key: 'd', writtenFor: 'Bb' };

  it('maps an entry to a pdf-upload row on the collection\'s file, with its pages', () => {
    const row = collectionEntryToSummary(collection, wave, 'u1');
    expect(row).toMatchObject({
      title: 'Wave', song_id: 'drv:abc#p7-12.e2', format: 'pdf-upload', pdf_file_id: 'abc', default_key: 'd', written_for: 'Bb',
      composer: 'Jobim', chart_id: 'nico/wave', chart_sha256: 'h', added_at: 't', pdf_pages: { first: 7, last: 12 },
      collection_id: 'abc', collection_title: 'Standards Vol 1', collection_entry_id: 'e2', owner_id: 'u1',
    });
    expect(isUploadedPdfSong(row)).toBe(true);
    expect(isCollectionEntry(row)).toBe(true);
  });
  it('an entry with no key reads an empty default key, and a plain PDF row is no collection entry', () => {
    expect(collectionEntryToSummary(collection, { id: 'e3', title: 'Bare', first: 1, last: 1 }, 'u1').default_key).toBe('');
    const plain: StoredChart = { id: 'p', title: 'Plain', format: 'pdf-upload', createdAt: '', updatedAt: '' };
    expect(isCollectionEntry(storedChartToSummary(plain, 'u1'))).toBe(false);
  });
  it('interleaves the entries into the API order by title, like Drive rows', () => {
    const held = { ...collection, entries: [wave, { id: 'e1', title: 'Blue Moon', first: 1, last: 2 }] };
    const merged = mergeCatalog(api, [], 'u', { collections: [held] });
    expect(merged.map((s) => s.title)).toEqual(['Autumn Leaves', 'Blue Moon', 'Lush Life', 'Wave']);
  });
  it('with no collections and no charts, returns the api list itself', () => {
    expect(mergeCatalog(api, [], 'u')).toBe(api);
    expect(mergeCatalog(api, [], 'u', { collections: [] })).toBe(api);
  });
});
