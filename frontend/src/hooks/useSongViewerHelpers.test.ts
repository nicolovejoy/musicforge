import { describe, it, expect } from 'vitest';
import {
  changesOpenChart,
  resolveBarstockKeys,
  applyTempoOverrideToMetadata,
  resolveViewerSource,
  isSongViewerContextPath,
  isRenderAffectingPatch,
  barstockOpenOf,
  catalogIndexForOpen,
} from './useSongViewerHelpers';
import type { SongViewerAction } from './songViewerReducer';
import { driveSongId } from '@/types/chartRef';
import type { PdfMetadata } from '@/types/app';
import type { ChartRendition } from '@/types/chartRendition';
import type { SongSummary } from '@/types/catalog';

// ---------------------------------------------------------------------------
// resolveBarstockKeys
// ---------------------------------------------------------------------------

describe('resolveBarstockKeys', () => {
  it('uses the chart_content `key:` header as the default key when present', () => {
    const song = { chart_content: 'title: Blue Bossa\nkey: Eb\n...', default_key: 'c' };
    const { defaultKey } = resolveBarstockKeys(song, 'c');
    expect(defaultKey).toBe('Eb');
  });

  it('trims surrounding whitespace from the chart key header', () => {
    const song = { chart_content: 'key:   F#   \nbody', default_key: 'c' };
    expect(resolveBarstockKeys(song, 'c').defaultKey).toBe('F#');
  });

  it('matches the key header case-insensitively and anywhere in the content', () => {
    const song = { chart_content: 'Title: X\nKEY: Bb\n', default_key: 'c' };
    expect(resolveBarstockKeys(song, 'c').defaultKey).toBe('Bb');
  });

  it('falls back to lilyToChartKey(default_key) when no key header exists', () => {
    const song = { chart_content: 'no header here', default_key: 'ef' };
    expect(resolveBarstockKeys(song, 'c').defaultKey).toBe('Eb');
  });

  it('falls back when chart_content is undefined', () => {
    const song = { chart_content: undefined, default_key: 'bf' };
    expect(resolveBarstockKeys(song, 'c').defaultKey).toBe('Bb');
  });

  it('derives viewKey from the requested concert key via lilyToChartKey', () => {
    const song = { chart_content: 'key: Eb', default_key: 'c' };
    expect(resolveBarstockKeys(song, 'ef').viewKey).toBe('Eb');
    expect(resolveBarstockKeys(song, 'g').viewKey).toBe('G');
  });
});

// ---------------------------------------------------------------------------
// applyTempoOverrideToMetadata
// ---------------------------------------------------------------------------

describe('applyTempoOverrideToMetadata', () => {
  const base: PdfMetadata = {
    songTitle: 'Test',
    key: 'c',
    defaultKey: 'c',
    clef: 'treble',
    cached: false,
    generationTimeMs: 0,
    tempoBpm: 100,
    timeSignature: '4/4',
  };

  it('overrides tempoBpm and timeSignature when provided', () => {
    const out = applyTempoOverrideToMetadata(base, { tempoBpm: 180, timeSignature: '3/4' });
    expect(out.tempoBpm).toBe(180);
    expect(out.timeSignature).toBe('3/4');
  });

  it('falls back to base values when override fields are null/undefined', () => {
    expect(applyTempoOverrideToMetadata(base, { tempoBpm: null, timeSignature: null }).tempoBpm).toBe(100);
    expect(applyTempoOverrideToMetadata(base, {}).timeSignature).toBe('4/4');
  });

  it('treats an empty-string time signature as absent (falls back to base)', () => {
    expect(applyTempoOverrideToMetadata(base, { timeSignature: '' }).timeSignature).toBe('4/4');
  });

  it('applies each override independently', () => {
    const out = applyTempoOverrideToMetadata(base, { tempoBpm: 200 });
    expect(out.tempoBpm).toBe(200);
    expect(out.timeSignature).toBe('4/4');
  });

  it('does not mutate the base metadata', () => {
    applyTempoOverrideToMetadata(base, { tempoBpm: 999 });
    expect(base.tempoBpm).toBe(100);
  });

  it('preserves unrelated metadata fields', () => {
    const out = applyTempoOverrideToMetadata(base, { tempoBpm: 180 });
    expect(out.songTitle).toBe('Test');
    expect(out.clef).toBe('treble');
  });
});

// ---------------------------------------------------------------------------
// resolveViewerSource
// ---------------------------------------------------------------------------

describe('resolveViewerSource', () => {
  it('returns the explicit override when given, ignoring everything else', () => {
    const override = { from: 'spin', returnPath: '/x' } as const;
    const out = resolveViewerSource({
      sourceOverride: override,
      setlistInfo: { setlistId: 's', itemId: 'i', currentIndex: 0, totalSongs: 1 },
      onSetlistRoute: true,
      catalogIndex: 3,
    });
    expect(out).toEqual(override);
  });

  it('derives a setlist source from setlistInfo', () => {
    const out = resolveViewerSource({
      setlistInfo: { setlistId: 's1', itemId: 'i1', currentIndex: 0, totalSongs: 1 },
      onSetlistRoute: false,
    });
    expect(out).toEqual({ from: 'setlist', setlistId: 's1', itemId: 'i1' });
  });

  it('emits a placeholder setlist source when on a setlist route without info', () => {
    const out = resolveViewerSource({ setlistInfo: null, onSetlistRoute: true });
    expect(out).toEqual({ from: 'setlist', setlistId: '', itemId: '' });
  });

  it('derives a catalog source from a provided catalog index', () => {
    const out = resolveViewerSource({ setlistInfo: null, onSetlistRoute: false, catalogIndex: 7 });
    expect(out).toEqual({ from: 'catalog', catalogIndex: 7 });
  });

  it('preserves catalogIndex 0 (does not treat it as missing)', () => {
    const out = resolveViewerSource({ setlistInfo: null, onSetlistRoute: false, catalogIndex: 0 });
    expect(out).toEqual({ from: 'catalog', catalogIndex: 0 });
  });

  it('defaults to catalog index 0 when nothing else applies', () => {
    const out = resolveViewerSource({ setlistInfo: null, onSetlistRoute: false });
    expect(out).toEqual({ from: 'catalog', catalogIndex: 0 });
  });
});

describe('isSongViewerContextPath', () => {
  it('matches song and setlist-detail routes', () => {
    expect(isSongViewerContextPath('/song/all-of-me')).toBe(true);
    expect(isSongViewerContextPath('/setlist/1KphpzgiNocearUlv7bg')).toBe(true);
  });

  it('does NOT match the setlists list page (the 2026-07-29 back-button bug)', () => {
    // startsWith('/setlist') matched '/setlists' too, so browser-back from a
    // setlist detail to the list never closed the PDF overlay.
    expect(isSongViewerContextPath('/setlists')).toBe(false);
  });

  it('does not match unrelated routes', () => {
    expect(isSongViewerContextPath('/browse')).toBe(false);
    expect(isSongViewerContextPath('/settings')).toBe(false);
    expect(isSongViewerContextPath('/songforge')).toBe(false);
  });
});

describe('isRenderAffectingPatch (fix round 1)', () => {
  const prior: ChartRendition = { title: 't', concertKey: 'c', octaveOffset: 0, tempoBpm: 120, options: { hideLyrics: true } };

  it('tempo-only and time-signature-only patches are not render-affecting', () => {
    expect(isRenderAffectingPatch(prior, { tempoBpm: 150 })).toBe(false);
    expect(isRenderAffectingPatch(prior, { timeSignature: '3/4' })).toBe(false);
  });

  it('a key change is', () => {
    expect(isRenderAffectingPatch(prior, { concertKey: 'd' })).toBe(true);
  });

  it('an octave change is; absent octave counts as 0', () => {
    expect(isRenderAffectingPatch(prior, { octaveOffset: 1 })).toBe(true);
    expect(isRenderAffectingPatch(prior, { octaveOffset: 0 })).toBe(false);
  });

  it('empty options and absent options are the same chart', () => {
    const bare: ChartRendition = { title: 't', concertKey: 'c', octaveOffset: 0 };
    expect(isRenderAffectingPatch(bare, { options: {} })).toBe(false);
  });

  it('an options change or a lyrics-language change is', () => {
    expect(isRenderAffectingPatch(prior, { options: {} })).toBe(true);
    expect(isRenderAffectingPatch(prior, { lyricsLanguage: 'french' })).toBe(true);
  });

  it('a full Chart Options form that repeats the current values is not (option order ignored)', () => {
    const two: ChartRendition = { ...prior, options: { hideLyrics: true, alternateChords: 'dfb' } };
    expect(isRenderAffectingPatch(two, { concertKey: 'c', octaveOffset: 0, options: { alternateChords: 'dfb', hideLyrics: true } })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// barstockOpenOf
// ---------------------------------------------------------------------------

describe('barstockOpenOf', () => {
  const CONTENT = 'Title: Monday\n| C |\n';
  const open = (songID: string | null): SongViewerAction => ({
    type: 'OPEN_BARSTOCK',
    chartContent: CONTENT,
    songTitle: 'Monday',
    songID,
    defaultKey: 'C',
    viewKey: 'C',
    concertKey: 'c',
    tempoBpm: null,
    tempoStyle: null,
    timeSignature: null,
    composer: null,
    source: { from: 'catalog', catalogIndex: 0 },
  });

  it('describes a hosted chart by title and length', () => {
    expect(barstockOpenOf(open(null))).toEqual({ title: 'Monday', chars: CONTENT.length });
  });

  it('keeps the title of a chart held in the user\'s own storage out of it', () => {
    expect(barstockOpenOf(open(driveSongId('abc123')))).toEqual({ chars: CONTENT.length });
  });

  it('covers the catalog step and the switch to a derived chord chart', () => {
    const base = { chartContent: '| C |', songTitle: 'Be Nice', defaultKey: 'C', viewKey: 'C', tempoBpm: null, timeSignature: null, composer: null };
    expect(barstockOpenOf({ ...base, type: 'SWITCH_TO_DERIVED_CHART' })).toEqual({ title: 'Be Nice', chars: 5 });
    expect(barstockOpenOf({ ...base, type: 'CATALOG_NAV_BARSTOCK', concertKey: 'c', tempoStyle: null, newIndex: 1, catalogTotal: 9 }))
      .toEqual({ title: 'Be Nice', chars: 5 });
  });

  it('is null for an action that opens no BarStock viewer', () => {
    expect(barstockOpenOf({ type: 'CLOSE' })).toBeNull();
    expect(barstockOpenOf({ type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'D', defaultKey: 'C' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// catalogIndexForOpen (chart import Phase 2)
// ---------------------------------------------------------------------------

describe('catalogIndexForOpen', () => {
  const hostedWave = { title: 'Wave', song_id: 'wave-1', format: 'standard' } as SongSummary;
  const pdfA = { title: 'Wave', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a' } as SongSummary;
  const pdfB = { title: 'Wave', song_id: 'drv:b', format: 'pdf-upload', pdf_file_id: 'b' } as SongSummary;
  const catalog = [hostedWave, pdfA, pdfB];

  it('finds the open chart by song id when two share a title', () => {
    expect(catalogIndexForOpen(catalog, { songID: 'drv:b', songTitle: 'Wave' })).toBe(2);
  });
  it('is the first row of the title when the metadata has no song id', () => {
    expect(catalogIndexForOpen(catalog, { songTitle: 'Wave' })).toBe(0);
  });
  it('falls back to the title when no row has the song id', () => {
    expect(catalogIndexForOpen(catalog, { songID: 'drv:zz', songTitle: 'Wave' })).toBe(0);
  });
  it('is -1 when neither matches', () => {
    expect(catalogIndexForOpen(catalog, { songTitle: 'Nope' })).toBe(-1);
    expect(catalogIndexForOpen(catalog, {})).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// changesOpenChart (chart import Phase 3: a version swap in flight)
// ---------------------------------------------------------------------------

describe('changesOpenChart', () => {
  it('counts an open, a catalog step, the chart switcher, a close and Back', () => {
    const meta = { songTitle: 'Wave', key: 'd', defaultKey: 'd', clef: 'treble', cached: true, generationTimeMs: 0 } as PdfMetadata;
    const opens: SongViewerAction[] = [
      { type: 'OPEN_PDF', pdfUrl: 'u', metadata: meta, concertKey: 'd', source: { from: 'history' } },
      { type: 'OPEN_BARSTOCK', chartContent: 'c', songTitle: 'Wave', defaultKey: 'D', viewKey: 'D', concertKey: 'd', tempoBpm: null, tempoStyle: null, timeSignature: null, composer: null, source: { from: 'history' } },
      { type: 'CLOSE' },
      { type: 'BROWSER_NAVIGATED_AWAY' },
      { type: 'SWITCH_TO_SHEET' },
    ];
    for (const action of opens) expect(changesOpenChart(action), action.type).toBe(true);
  });

  it('does not count an in-place update of the chart on screen', () => {
    const updates: SongViewerAction[] = [
      { type: 'PDF_REFRESHED', newUrl: 'u', songTitle: 'Wave' },
      { type: 'UPDATE_RENDITION', patch: { concertKey: 'e' } },
      { type: 'ROUTE_LOADING_START' },
      { type: 'ROUTE_LOADING_END' },
      { type: 'BARSTOCK_KEY_CHANGED', newViewKey: 'D', defaultKey: 'C' },
    ];
    for (const action of updates) expect(changesOpenChart(action), action.type).toBe(false);
  });
});
