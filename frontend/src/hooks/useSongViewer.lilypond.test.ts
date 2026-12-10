// @vitest-environment happy-dom
//
// Bundle redesign Task 10: a Drive-held `lilypond` chart (format 'lilypond',
// `ly_file_id`, song_id `drv:<id>`) opens in PDFViewer. The Core text comes
// out of the user's Drive, the backend render route compiles it, and the
// object URL feeds the same OPEN_PDF shape an uploaded PDF uses — but with
// `driveLilypond: true`, so the key chip and Chart Options stay on. Mirrors
// useSongViewer.uploaded.test.ts (pure builder) plus a hook harness after
// useSongViewer.openBrowseSong.test.tsx (re-render on a key change).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

// useSongViewer reads the score mirror's context, whose module imports AuthContext
// and so the real Firebase `auth` (memory ci-frontend-firebase-env-trap).
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
// useSongViewer.ts pulls in '@/services/api', which imports the real Firebase
// `auth` — un-mocked that throws auth/invalid-api-key (CI env trap).
vi.mock('@/services/api', () => ({ api: { generatePDF: vi.fn(), renderLilypond: vi.fn() }, getPersonalRenderParams: () => ({}) }));
const h = vi.hoisted(() => ({ store: null as unknown }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: h.store }) }));
// Task 2.10: the on-switch engrave caches its PDF and measures a crop; neither
// has a browser API under happy-dom.
vi.mock('@/components/pdfCacheStorage', () => ({ getCachedPdf: vi.fn(async () => null), putCachedPdf: vi.fn(async () => true) }));
vi.mock('@/engine/lilypond/measureCrop', () => ({ measureCrop: vi.fn(async () => null) }));

import { api } from '@/services/api';
import { createChartRenderer, installChartRenderer, type ChartRendererDeps } from '@/services/renderChart';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { driveGatingVocabulary, openLilypondChartAction, useSongViewer, type LilypondChartDeps } from './useSongViewer';
import type { Instrument, SongSummary } from '@/types/catalog';
import { ALWAYS_ALLOWED_PARAMS } from '@/utils/paramGate';
import { OWN_LILYPOND_NOT_AVAILABLE_YET } from '@/services/renderChartCopy';

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const trumpet: Instrument = { id: 'trumpet', label: 'Trumpet', transposition: 'Bb', clef: 'treble' };
const trombone: Instrument = { id: 'trombone', label: 'Trombone', transposition: 'C', clef: 'bass' };

const CORE = '\\version "2.24.0"\nrefrainKey = ef\nmelody = { c4 }\n';

const lilySong = {
  title: 'Body and Soul',
  default_key: 'c',
  format: 'lilypond',
  ly_file_id: 'ly1',
  song_id: 'drv:ly1',
} as SongSummary;

const otherLily = {
  title: 'Cherokee',
  default_key: 'c',
  format: 'lilypond',
  ly_file_id: 'ly2',
  song_id: 'drv:ly2',
} as SongSummary;

// #684: a Drive-held copy of a catalog song whose static wrapper sets a base
// octave (Let's Get Lost is +1 in Eric's Wrappers/). Matched by chart id.
const hostedLost = {
  title: "Let's Get Lost",
  default_key: 'c',
  format: 'standard',
  song_id: '2024-01-01T00:00:00.000000Z',
  chart_id: 'neonscribe/let-s-get-lost',
  whatkey_octave: 1,
} as SongSummary;

const driveLost = {
  title: "Let's Get Lost",
  default_key: 'c',
  format: 'lilypond',
  ly_file_id: 'ly3',
  song_id: 'drv:ly3',
  chart_id: 'neonscribe/let-s-get-lost',
} as SongSummary;

let urlCount = 0;
beforeEach(() => {
  urlCount = 0;
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => `blob:pdf-${++urlCount}`), revokeObjectURL: vi.fn() });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/**
 * The builder's deps with renderChart as it runs off the switch: an installed
 * renderer whose switch is off, wired to this test's render route spy, so the
 * ly_source request it sends is the one asserted.
 */
function viaRoute(deps: Omit<LilypondChartDeps, 'renderChart'> & { renderLilypond: ChartRendererDeps['api']['renderLilypond'] }): LilypondChartDeps {
  const { renderLilypond, ...rest } = deps;
  const offSwitch = createChartRenderer({
    api: { generatePDF: vi.fn(), renderLilypond } as unknown as ChartRendererDeps['api'],
    engine: () => { throw new Error('no engine off the switch'); },
    mirror: new InMemoryScoreMirror(),
    switchOn: () => false,
    catalog: () => [],
    pageStartInclude: async () => '',
    notifyOnce: vi.fn(),
  });
  return { ...rest, renderChart: (req) => offSwitch.renderChart(req) };
}

describe('openLilypondChartAction', () => {
  it('reads the Core text by file id, renders it at the given key, and builds a driveLilypond OPEN_PDF', async () => {
    const getChartText = vi.fn(async () => CORE);
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const action = await openLilypondChartAction(
      lilySong, viaRoute({ getChartText, renderLilypond }),
      { concertKey: 'g', octaveOffset: 0, instrument: piano },
      { from: 'catalog', catalogIndex: 3 }, 3, 10,
    );
    expect(getChartText).toHaveBeenCalledWith('ly1');
    expect(renderLilypond).toHaveBeenCalledWith({
      availableParams: expect.any(Array), lySource: CORE, concertKey: 'g', clef: 'treble', octaveOffset: 0, instrument: 'Standard Key',
    });
    expect(action).toMatchObject({
      type: 'OPEN_PDF', pdfUrl: 'blob:pdf-1', concertKey: 'g', catalogIndex: 3, catalogTotal: 10,
      metadata: {
        songTitle: 'Body and Soul', songID: 'drv:ly1', key: 'g', defaultKey: 'ef',
        format: 'lilypond', driveLilypond: true, uploaded: false, availableParams: [], hasLyrics: false, clef: 'treble',
      },
    });
  });

  it('a Drive row that won over its hosted twin opens with the twin\'s song options and base octave', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const won = {
      ...driveLost, available_params: ['alternateChords'], available_options: { toggles: ['hideLyrics'] },
      has_lyrics: true, whatkey_octave: 1, hosted_twin: { song_id: hostedLost.song_id, title: hostedLost.title },
    } as SongSummary;
    const action = await openLilypondChartAction(
      won, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog: [won] }),
      { concertKey: 'g', octaveOffset: 0, instrument: piano },
      { from: 'catalog', catalogIndex: 0 },
    );
    expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ baseOctave: 1 }));
    expect(action.metadata).toMatchObject({
      availableParams: ['alternateChords'], availableOptions: { toggles: ['hideLyrics'], choices: {} }, hasLyrics: true,
    });
  });

  it('a null key opens at the Core file\'s own refrainKey', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const action = await openLilypondChartAction(
      lilySong, viaRoute({ getChartText: async () => CORE, renderLilypond }),
      { concertKey: null, octaveOffset: 0, instrument: piano },
      { from: 'catalog', catalogIndex: 0 },
    );
    expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ concertKey: 'ef' }));
    expect(action.concertKey).toBe('ef');
    expect(action.metadata.key).toBe('ef');
  });

  it('a Core with no refrainKey opens in c', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const action = await openLilypondChartAction(
      lilySong, viaRoute({ getChartText: async () => 'melody = { c4 }', renderLilypond }),
      { concertKey: null, octaveOffset: 0, instrument: piano },
      { from: 'catalog', catalogIndex: 0 },
    );
    expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ concertKey: 'c' }));
    expect(action.metadata.defaultKey).toBe('c');
  });

  it('derives instrument and clef from the player the way /generate does (Bb horn, bass clef, octave display)', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const deps = viaRoute({ getChartText: async () => CORE, renderLilypond });
    await openLilypondChartAction(lilySong, deps, { concertKey: 'c', octaveOffset: 1, instrument: trumpet }, { from: 'catalog', catalogIndex: 0 });
    expect(renderLilypond).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'c', clef: 'treble', octaveOffset: 1, instrument: 'Bb' });
    await openLilypondChartAction(lilySong, deps, { concertKey: 'c', octaveOffset: 0, instrument: trombone }, { from: 'catalog', catalogIndex: 0 });
    expect(renderLilypond).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'c', clef: 'bass', octaveOffset: 0, instrument: 'Standard Key' });
  });

  it('reports the Core\'s key for recording when the summary\'s key disagrees (#682 backfill), and not when it agrees', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const recordDefaultKey = vi.fn();
    const rendition = { concertKey: null, octaveOffset: 0, instrument: piano };
    await openLilypondChartAction(lilySong, viaRoute({ getChartText: async () => CORE, renderLilypond, recordDefaultKey }), rendition, { from: 'catalog', catalogIndex: 0 });
    expect(recordDefaultKey).toHaveBeenCalledWith('ly1', 'ef');
    recordDefaultKey.mockClear();
    await openLilypondChartAction({ ...lilySong, default_key: 'ef' }, viaRoute({ getChartText: async () => CORE, renderLilypond, recordDefaultKey }), rendition, { from: 'catalog', catalogIndex: 0 });
    expect(recordDefaultKey).not.toHaveBeenCalled();
  });

  it('sends the matching catalog song\'s base octave, and none without a match (#684)', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const rendition = { concertKey: 'c', octaveOffset: 0, instrument: piano };
    const catalog = [hostedLost, driveLost, lilySong];
    await openLilypondChartAction(driveLost, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog }), rendition, { from: 'catalog', catalogIndex: 0 });
    expect(renderLilypond).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'c', clef: 'treble', octaveOffset: 0, instrument: 'Standard Key', baseOctave: 1 });
    // No chart id (lilySong) or no catalog given: today's request.
    await openLilypondChartAction(lilySong, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog }), rendition, { from: 'catalog', catalogIndex: 0 });
    expect(renderLilypond).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'c', clef: 'treble', octaveOffset: 0, instrument: 'Standard Key' });
    await openLilypondChartAction(driveLost, viaRoute({ getChartText: async () => CORE, renderLilypond }), rendition, { from: 'catalog', catalogIndex: 0 });
    expect(renderLilypond).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'c', clef: 'treble', octaveOffset: 0, instrument: 'Standard Key' });
  });

  describe('a Drive row with no hosted twin (off the render switch) gates on the hosted row\'s vocabulary', () => {
    const hostedWithOptions = {
      ...hostedLost,
      available_params: [],
      available_options: { toggles: ['hideLyrics'], choices: { alternateChords: ['bebop', 'newreal'] } },
    } as unknown as SongSummary;
    const rendition = { concertKey: 'c', octaveOffset: 0, instrument: piano };
    const sentParams = (spy: ReturnType<typeof vi.fn>) =>
      ((spy.mock.calls.at(-1)?.[0] as { availableParams: string[] }).availableParams);

    it('(a) the ly_source request is gated by the hosted row of the same chart id, plus the floor', async () => {
      const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
      await openLilypondChartAction(
        driveLost, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog: [hostedWithOptions, driveLost] }),
        { ...rendition, params: { alternateChords: 'bebop' } }, { from: 'catalog', catalogIndex: 0 },
      );
      const sent = sentParams(renderLilypond);
      expect(sent).toContain('alternateChords');
      for (const p of ALWAYS_ALLOWED_PARAMS) expect(sent).toContain(p);
      expect(renderLilypond).toHaveBeenLastCalledWith(expect.objectContaining({ params: { alternateChords: 'bebop' } }));
    });

    it('(b) no hosted row of that chart id: the gate stays at the floor', async () => {
      const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
      await openLilypondChartAction(
        driveLost, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog: [driveLost, lilySong, otherLily] }),
        { ...rendition, params: { alternateChords: 'bebop' } }, { from: 'catalog', catalogIndex: 0 },
      );
      expect([...sentParams(renderLilypond)].sort()).toEqual([...ALWAYS_ALLOWED_PARAMS].sort());
    });

    it('(c) Chart Options still shows no song options for that row', async () => {
      const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
      const action = await openLilypondChartAction(
        driveLost, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog: [hostedWithOptions, driveLost] }),
        rendition, { from: 'catalog', catalogIndex: 0 },
      );
      expect(action.metadata).toMatchObject({ availableParams: [], availableOptions: null, hasLyrics: false });
    });
  });

  describe('driveGatingVocabulary', () => {
    const floor = [...ALWAYS_ALLOWED_PARAMS].sort();
    const hosted = {
      ...hostedLost, available_params: ['singerPreset'],
      available_options: { choices: { alternateChords: ['bebop'] } },
    } as unknown as SongSummary;
    const empty = { available_params: [], available_options: null };

    it('own vocabulary naming anything wins over the hosted row', () => {
      const got = driveGatingVocabulary({ available_params: ['lyricsLanguage'], available_options: null }, hosted.chart_id, [hosted]);
      expect(got).toContain('lyricsLanguage');
      expect(got).not.toContain('alternateChords');
    });
    it('empty own vocabulary takes the hosted row of the chart id (params and options)', () => {
      const got = driveGatingVocabulary(empty, hosted.chart_id, [driveLost, hosted]);
      expect(got).toEqual(expect.arrayContaining(['alternateChords', 'singerPreset', ...ALWAYS_ALLOWED_PARAMS]));
    });
    it('never reads a Drive row as the hosted row', () => {
      const driveWithOptions = { ...driveLost, available_params: ['alternateChords'] } as SongSummary;
      expect([...driveGatingVocabulary(empty, driveLost.chart_id, [driveWithOptions])!].sort()).toEqual(floor);
    });
    it('no chart id, no match, or a hosted row naming nothing keeps the floor', () => {
      expect([...driveGatingVocabulary(empty, undefined, [hosted])!].sort()).toEqual(floor);
      expect([...driveGatingVocabulary(empty, 'neonscribe/nope', [hosted])!].sort()).toEqual(floor);
      const bare = { ...hostedLost, available_params: [], available_options: null } as unknown as SongSummary;
      expect([...driveGatingVocabulary(empty, bare.chart_id, [bare])!].sort()).toEqual(floor);
    });
    it('own that carries neither field stays null (fail open, as before)', () => {
      expect(driveGatingVocabulary({}, undefined, [])).toBeNull();
    });
  });

  it('never folds the base octave into the rendition the viewer keeps (#684 ruling 3)', async () => {
    const renderLilypond = vi.fn(async () => new Blob(['%PDF']));
    const action = await openLilypondChartAction(
      driveLost, viaRoute({ getChartText: async () => CORE, renderLilypond, catalog: [hostedLost] }),
      { concertKey: 'c', octaveOffset: -1, instrument: piano },
      { from: 'catalog', catalogIndex: 0 },
    );
    expect(action.octaveOffset).toBe(-1);
    expect(renderLilypond).toHaveBeenLastCalledWith(expect.objectContaining({ octaveOffset: -1, baseOctave: 1 }));
  });

  it('rejects with the render error (the caller surfaces it)', async () => {
    const renderLilypond = vi.fn(async () => { throw new Error('LilyPond rendering is not enabled for this account yet.'); });
    await expect(openLilypondChartAction(
      lilySong, viaRoute({ getChartText: async () => CORE, renderLilypond }),
      { concertKey: null, octaveOffset: 0, instrument: piano },
      { from: 'catalog', catalogIndex: 0 },
    )).rejects.toThrow('not enabled');
  });
});

// ---------------------------------------------------------------------------
// Hook: open sites, key change re-render, catalog prev/next, error reporting
// ---------------------------------------------------------------------------

const mockRender = vi.mocked(api.renderLilypond);
const mockGen = vi.mocked(api.generatePDF);

/** What api.renderLilypond throws on a non-2xx answer (RenderLilypondHttpError; the api module is mocked here). */
function renderRouteError(message: string, status: number): Error {
  return Object.assign(new Error(message), { name: 'RenderLilypondHttpError', status });
}

function useHarness(catalog: SongSummary[], onOpenError?: (message: string) => void, onOpenNotice?: (text: string) => void) {
  return useSongViewer({
    instrument: trumpet,
    catalog,
    navigate: vi.fn() as never,
    location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: vi.fn(),
    getPreferredKey: (_ref, d) => d,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem: vi.fn().mockResolvedValue(undefined),
    buildMetadata: () => { throw new Error('catalog path must not run for a lilypond chart'); },
    onOpenError,
    onOpenNotice,
  });
}

describe('useSongViewer with a Drive-held lilypond chart', () => {
  let getChartText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    getChartText = vi.fn(async () => CORE);
    h.store = { getChartText, getPdfBlob: vi.fn(), setChartIdentity: vi.fn(async () => {}) };
    mockRender.mockReset();
    mockRender.mockResolvedValue(new Blob(['%PDF']));
  });

  it('openFromCatalog renders through the route at the chart\'s own key, never generatePDF', async () => {
    const { result } = renderHook(() => useHarness([lilySong, otherLily]));
    await act(async () => { await result.current.openFromCatalog(0); });

    expect(getChartText).toHaveBeenCalledWith('ly1');
    expect(mockRender).toHaveBeenCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'ef', clef: 'treble', octaveOffset: 0, instrument: 'Bb' });
    expect(mockGen).not.toHaveBeenCalled();
    const viewer = result.current.viewer;
    expect(viewer?.kind).toBe('pdf');
    if (viewer?.kind === 'pdf') {
      expect(viewer.metadata.driveLilypond).toBe(true);
      expect(viewer.metadata.uploaded).toBeFalsy();
      expect(viewer.pdfUrl).toBe('blob:pdf-1');
    }
  });

  it('a key change re-reads the Core and re-renders at the new key', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });
    await act(async () => { await result.current.handleUpdateRendition({ concertKey: 'bf' }); });

    expect(getChartText).toHaveBeenCalledTimes(2);
    expect(mockRender).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'bf', clef: 'treble', octaveOffset: 0, instrument: 'Bb' });
    const viewer = result.current.viewer;
    if (viewer?.kind !== 'pdf') throw new Error('expected pdf viewer');
    expect(viewer.pdfUrl).toBe('blob:pdf-2');
    expect(viewer.metadata.key).toBe('bf');
    // The replaced render's object URL is the viewer's own and is released.
    await act(async () => { await Promise.resolve(); });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf-1');
  });

  it('a re-render of a Drive row with no hosted twin gates on the hosted row of the same chart id', async () => {
    const hostedWithOptions = {
      ...hostedLost, available_params: [], available_options: { choices: { alternateChords: ['bebop'] } },
    } as unknown as SongSummary;
    const { result } = renderHook(() => useHarness([driveLost, hostedWithOptions]));
    await act(async () => { await result.current.openFromCatalog(0); });
    await act(async () => { await result.current.handleUpdateRendition({ concertKey: 'bf', options: { alternateChords: 'bebop' } }); });
    const sent = (mockRender.mock.calls.at(-1)?.[0] as { availableParams: string[] }).availableParams;
    expect(sent).toContain('alternateChords');
    for (const p of ALWAYS_ALLOWED_PARAMS) expect(sent).toContain(p);
  });

  it('an octave change re-renders with the new octave', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });
    await act(async () => { await result.current.handleUpdateRendition({ octaveOffset: -1 }); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ concertKey: 'ef', octaveOffset: -1 }));
  });

  it('a failed re-render rejects with the server message for Chart Options to show, with no second (toast) report', async () => {
    const onOpenError = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useHarness([lilySong], onOpenError));
    await act(async () => { await result.current.openFromCatalog(0); });
    mockRender.mockRejectedValueOnce(new Error('LilyPond compilation failed\nerror: bad'));
    let caught: unknown = null;
    await act(async () => {
      await result.current.handleUpdateRendition({ concertKey: 'g' }).catch((e) => { caught = e; });
    });
    expect((caught as Error).message).toContain('LilyPond compilation failed');
    expect(onOpenError).not.toHaveBeenCalled();
  });

  it('a re-render refused with 403 rejects in the notice wording for Chart Options, never the server text, and raises no toast', async () => {
    const onOpenError = vi.fn();
    const onOpenNotice = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useHarness([lilySong], onOpenError, onOpenNotice));
    await act(async () => { await result.current.openFromCatalog(0); });
    mockRender.mockRejectedValueOnce(renderRouteError('LilyPond rendering is not enabled for this account yet.', 403));
    let caught: unknown = null;
    await act(async () => {
      await result.current.handleUpdateRendition({ concertKey: 'g' }).catch((e) => { caught = e; });
    });
    expect((caught as Error).message).toBe(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(onOpenError).not.toHaveBeenCalled();
    expect(onOpenNotice).not.toHaveBeenCalled();
  });

  // Off the switch, the server does not draw this account's own LilyPond
  // files yet (403 from the render route): a plain notice in our words, never
  // the danger toast and never the server's text.
  it('a 403 from the render route ends loading and shows the plain notice, not the danger toast', async () => {
    const onOpenError = vi.fn();
    const onOpenNotice = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockRejectedValueOnce(renderRouteError('LilyPond rendering is not enabled for this account yet.', 403));
    const { result } = renderHook(() => useHarness([lilySong], onOpenError, onOpenNotice));
    await act(async () => { await result.current.openFromCatalog(0); });
    expect(result.current.viewer).toBeNull();
    expect(result.current.isLoadingFromRoute).toBe(false);
    expect(onOpenNotice).toHaveBeenCalledTimes(1);
    expect(onOpenNotice).toHaveBeenCalledWith(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(onOpenError).not.toHaveBeenCalled();
  });

  it('a 422 compile failure from the render route keeps the danger toast with the server message', async () => {
    const onOpenError = vi.fn();
    const onOpenNotice = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockRejectedValueOnce(renderRouteError('LilyPond compilation failed\nerror: bad', 422));
    const { result } = renderHook(() => useHarness([lilySong], onOpenError, onOpenNotice));
    await act(async () => { await result.current.openFromCatalog(0); });
    expect(result.current.viewer).toBeNull();
    expect(result.current.isLoadingFromRoute).toBe(false);
    expect(onOpenError).toHaveBeenCalledWith('LilyPond compilation failed\nerror: bad');
    expect(onOpenNotice).not.toHaveBeenCalled();
  });

  it('the setlist open path shows the same notice for a 403, and nothing with report: false', async () => {
    const onOpenError = vi.fn();
    const onOpenNotice = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockRejectedValue(renderRouteError('LilyPond rendering is not enabled for this account yet.', 403));
    const { result } = renderHook(() => useHarness([lilySong], onOpenError, onOpenNotice));
    await act(async () => {
      await expect(result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: 0 }, { report: false })).rejects.toThrow();
    });
    expect(onOpenNotice).not.toHaveBeenCalled();
    await act(async () => {
      await expect(result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: 0 })).rejects.toThrow();
    });
    expect(onOpenNotice).toHaveBeenCalledWith(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(onOpenError).not.toHaveBeenCalled();
  });

  it('with no notice handler the 403 still reaches the person, in the notice wording', async () => {
    const onOpenError = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockRejectedValueOnce(renderRouteError('LilyPond rendering is not enabled for this account yet.', 403));
    const { result } = renderHook(() => useHarness([lilySong], onOpenError));
    await act(async () => { await result.current.openFromCatalog(0); });
    expect(onOpenError).toHaveBeenCalledWith(OWN_LILYPOND_NOT_AVAILABLE_YET);
  });

  it('catalog next navigates onto a lilypond chart through the route', async () => {
    const { result } = renderHook(() => useHarness([lilySong, otherLily]));
    await act(async () => { await result.current.openFromCatalog(0); });
    await act(async () => { result.current.navigation!.onNextSong(); });
    await act(async () => { await Promise.resolve(); });
    expect(getChartText).toHaveBeenLastCalledWith('ly2');
    const viewer = result.current.viewer;
    if (viewer?.kind !== 'pdf') throw new Error('expected pdf viewer');
    expect(viewer.metadata.songTitle).toBe('Cherokee');
    expect(viewer.metadata.driveLilypond).toBe(true);
  });

  it('openBrowseSong with no stored preference opens at the Core\'s own key', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openBrowseSong(lilySong); });
    expect(mockRender).toHaveBeenCalledWith(expect.objectContaining({ concertKey: 'ef' }));
    expect(result.current.viewer?.kind).toBe('pdf');
  });

  // #1019 Phase 4: Home clears its typed query only when a chart opened, so every branch says so. A BarStock or
  // hosted sheet answer is in useSongViewer.openBrowseSong.test.tsx; these are the two branches that read the
  // person's own storage.
  describe('openBrowseSong says whether a Drive-held chart opened (#1019 Phase 4)', () => {
    const uploadedPdf = {
      title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1',
    } as SongSummary;

    it('true for a Drive LilyPond chart that rendered; false when the render fails, with loading ended', async () => {
      const { result } = renderHook(() => useHarness([lilySong]));
      let opened: boolean | void = undefined;
      await act(async () => { opened = await result.current.openBrowseSong(lilySong); });
      expect(opened).toBe(true);

      vi.spyOn(console, 'error').mockImplementation(() => {});
      mockRender.mockRejectedValueOnce(renderRouteError('compile failed', 422));
      const failing = renderHook(() => useHarness([otherLily]));
      let failed: boolean | void = undefined;
      await act(async () => { failed = await failing.result.current.openBrowseSong(otherLily); });
      expect(failed).toBe(false);
      expect(failing.result.current.viewer).toBeNull();
      expect(failing.result.current.isLoadingFromRoute).toBe(false);
    });

    it('false for a Drive LilyPond chart when storage is not connected', async () => {
      h.store = null;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { result } = renderHook(() => useHarness([lilySong]));
      let opened: boolean | void = undefined;
      await act(async () => { opened = await result.current.openBrowseSong(lilySong); });
      expect(opened).toBe(false);
      expect(result.current.viewer).toBeNull();
      expect(mockRender).not.toHaveBeenCalled();
    });

    it('true for an uploaded PDF read from storage, opened as a pdf viewer', async () => {
      h.store = { getChartText, getPdfBlob: vi.fn(async () => new Blob(['%PDF'])), setChartIdentity: vi.fn(async () => {}) };
      const { result } = renderHook(() => useHarness([uploadedPdf]));
      let opened: boolean | void = undefined;
      await act(async () => { opened = await result.current.openBrowseSong(uploadedPdf); });
      expect(opened).toBe(true);
      expect(result.current.viewer?.kind).toBe('pdf');
    });

    it('false for an uploaded PDF whose read fails, with loading ended', async () => {
      h.store = { getChartText, getPdfBlob: vi.fn(async () => { throw new Error('Drive said no'); }), setChartIdentity: vi.fn(async () => {}) };
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { result } = renderHook(() => useHarness([uploadedPdf]));
      let opened: boolean | void = undefined;
      await act(async () => { opened = await result.current.openBrowseSong(uploadedPdf); });
      expect(opened).toBe(false);
      expect(result.current.viewer).toBeNull();
      expect(result.current.isLoadingFromRoute).toBe(false);
    });

    it('false for an uploaded PDF when storage is not connected', async () => {
      h.store = null;
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const onOpenError = vi.fn();
      const { result } = renderHook(() => useHarness([uploadedPdf], onOpenError));
      let opened: boolean | void = undefined;
      await act(async () => { opened = await result.current.openBrowseSong(uploadedPdf); });
      expect(opened).toBe(false);
      expect(result.current.viewer).toBeNull();
      // The reader answers (no store, no copy, online in jsdom), and the open says why.
      expect(error).toHaveBeenCalledWith('Failed to open uploaded chart:', expect.any(Error));
      expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
    });
  });

  it('openFromHistory reopens at the recorded key and octave', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => {
      await result.current.openFromHistory({
        id: 'h1', songTitle: 'Body and Soul', songID: 'drv:ly1', timestamp: 0, instrument: 'trumpet',
        concertKey: 'd', octaveOffset: 1,
        chartRendition: { title: 'Body and Soul', concertKey: 'd', octaveOffset: 1 },
      } as never);
    });
    expect(mockRender).toHaveBeenCalledWith(expect.objectContaining({ concertKey: 'd', octaveOffset: 1 }));
  });

  it('openFromRoute with no URL key (SongRoute passes \'\') opens at the Core\'s own key; an explicit one wins', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromRoute(lilySong, '', 0); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ concertKey: 'ef' }));
    await act(async () => { await result.current.openFromRoute(lilySong, 'c', 0); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ concertKey: 'c' }));
  });

  it('renderLilypondChart (the setlist open path) renders at the item\'s key/octave/params and returns URL + metadata', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    let built: { pdfUrl: string; metadata: { key: string; driveLilypond?: boolean } } | null = null;
    await act(async () => {
      built = await result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: -1, params: { hideLyrics: true } });
    });
    expect(mockRender).toHaveBeenCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'g', clef: 'treble', octaveOffset: -1, instrument: 'Bb', params: { hideLyrics: true } });
    expect(built!.metadata).toMatchObject({ key: 'g', driveLilypond: true });
    expect(result.current.viewer).toBeNull();
  });

  it('a failed renderLilypondChart reports through onOpenError and rejects', async () => {
    const onOpenError = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockRejectedValueOnce(new Error('LilyPond compilation failed'));
    const { result } = renderHook(() => useHarness([lilySong], onOpenError));
    await act(async () => {
      await expect(result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: 0 })).rejects.toThrow('LilyPond compilation failed');
    });
    expect(onOpenError).toHaveBeenCalledTimes(1);
    expect(onOpenError).toHaveBeenCalledWith('LilyPond compilation failed');
  });

  it('renderLilypondChart with report: false rejects without calling onOpenError (the Groove Sync follower shows its own panel)', async () => {
    const onOpenError = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockRender.mockRejectedValueOnce(new Error('LilyPond compilation failed'));
    const { result } = renderHook(() => useHarness([lilySong], onOpenError));
    await act(async () => {
      await expect(result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: 0 }, { report: false })).rejects.toThrow('LilyPond compilation failed');
    });
    expect(onOpenError).not.toHaveBeenCalled();
  });

  it('backfills an unrecorded key once per chart per mount, metadata only, without waiting on it (#682)', async () => {
    const setChartIdentity = vi.fn(() => new Promise<void>(() => {})); // never settles: the open must not wait
    h.store = { getChartText, getPdfBlob: vi.fn(), setChartIdentity };
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });
    expect(result.current.viewer?.kind).toBe('pdf');
    await act(async () => { await result.current.openFromCatalog(0); });
    expect(setChartIdentity).toHaveBeenCalledTimes(1);
    expect(setChartIdentity).toHaveBeenCalledWith('ly1', { defaultKey: 'ef' });
  });

  it('a failed backfill only warns: the chart still opens and no error reaches the user', async () => {
    const onOpenError = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.store = { getChartText, getPdfBlob: vi.fn(), setChartIdentity: vi.fn(async () => { throw new Error('quota'); }) };
    const { result } = renderHook(() => useHarness([lilySong], onOpenError));
    await act(async () => { await result.current.openFromCatalog(0); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.viewer?.kind).toBe('pdf');
    expect(onOpenError).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('handleRefresh (stale blob URL) re-renders the current rendition', async () => {
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });
    await act(async () => { await result.current.handleRefresh(); });
    expect(mockRender).toHaveBeenCalledTimes(2);
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ concertKey: 'ef' }));
  });

  it('every render of a Drive copy of a base-octave catalog song carries the base octave: open, re-render, setlist/follower path (#684)', async () => {
    const { result } = renderHook(() => useHarness([hostedLost, driveLost]));
    await act(async () => { await result.current.openFromCatalog(1); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ lySource: CORE, octaveOffset: 0, baseOctave: 1 }));
    const viewer = result.current.viewer;
    if (viewer?.kind !== 'pdf') throw new Error('expected pdf viewer');
    // The user-visible octave is unchanged.
    expect(viewer.rendition.octaveOffset ?? 0).toBe(0);

    await act(async () => { await result.current.handleUpdateRendition({ concertKey: 'bf' }); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ concertKey: 'bf', octaveOffset: 0, baseOctave: 1 }));

    await act(async () => { await result.current.handleUpdateRendition({ octaveOffset: -1 }); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ octaveOffset: -1, baseOctave: 1 }));

    // SetlistViewer and the Groove Sync follower open through renderLilypondChart.
    await act(async () => { await result.current.renderLilypondChart(driveLost, { concertKey: 'g', octaveOffset: 0 }, { report: false }); });
    expect(mockRender).toHaveBeenLastCalledWith(expect.objectContaining({ concertKey: 'g', baseOctave: 1 }));
  });

  it('a Drive LilyPond chart with no catalog match renders exactly as before (#684)', async () => {
    const { result } = renderHook(() => useHarness([hostedLost, lilySong]));
    await act(async () => { await result.current.openFromCatalog(1); });
    expect(mockRender).toHaveBeenLastCalledWith({ availableParams: expect.any(Array), lySource: CORE, concertKey: 'ef', clef: 'treble', octaveOffset: 0, instrument: 'Bb' });
  });
});

// ---------------------------------------------------------------------------
// Task 2.10: every first open of a Drive chart goes through renderChart
// ---------------------------------------------------------------------------

describe('the first open of a Drive chart goes through renderChart (render on device, Task 2.10)', () => {
  const enc = (text: string) => new TextEncoder().encode(text);
  let getChartText: ReturnType<typeof vi.fn>;

  /** A renderer installed as App installs it, with ly1's Core mirrored (unless `mirrored` is false). */
  async function install(switchOn: boolean, mirrored = true) {
    const mirror = new InMemoryScoreMirror();
    if (mirrored) {
      await mirror.putScores([{
        key: 'drv:ly1', fileId: 'ly1', form: 'lilypond', version: 'sha-1', updatedAt: 't', text: CORE, includeVersion: 'iv1',
      }]);
    }
    await mirror.putInclude({ includeVersion: 'iv1', files: { 'a.ily': 'A' } });
    const compile = vi.fn(async (input: { files?: Record<string, string> }) => {
      void input;
      return { pdf: enc('%PDF-engraved'), files: { 'score.pagestarts': enc('pages 1\nend\n') }, logs: [], ms: 5 };
    });
    const engine = { load: vi.fn(), dispose: vi.fn(), stats: vi.fn(), compile };
    const notifyOnce = vi.fn();
    installChartRenderer(createChartRenderer({
      api: api as unknown as ChartRendererDeps['api'],
      engine: () => engine as unknown as ReturnType<ChartRendererDeps['engine']>,
      mirror,
      switchOn: () => switchOn,
      catalog: () => [lilySong],
      pageStartInclude: async () => '% page start',
      notifyOnce,
    }));
    return { mirror, compile, notifyOnce };
  }

  beforeEach(() => {
    getChartText = vi.fn(async () => CORE);
    h.store = { getChartText, getPdfBlob: vi.fn(), setChartIdentity: vi.fn(async () => {}) };
    mockRender.mockReset();
    mockRender.mockResolvedValue(new Blob(['%PDF']));
  });
  afterEach(() => { installChartRenderer(null); });

  it('first open of a Drive chart on the switch engraves here (no renderLilypond call)', async () => {
    const { compile, notifyOnce } = await install(true);
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });

    expect(mockRender).not.toHaveBeenCalled();
    expect(mockGen).not.toHaveBeenCalled();
    // The Core comes out of the mirror: no Drive read, so a first open works offline.
    expect(getChartText).not.toHaveBeenCalled();
    expect(compile).toHaveBeenCalledTimes(1);
    expect(compile.mock.calls[0][0].files?.['Core/ly1.ly']).toBe(CORE);
    expect(notifyOnce).not.toHaveBeenCalled();
    const viewer = result.current.viewer;
    if (viewer?.kind !== 'pdf') throw new Error('expected pdf viewer');
    expect(viewer.pdfUrl).toBe('blob:pdf-1');
    // The Core's own key, read from the mirrored text.
    expect(viewer.metadata).toMatchObject({ key: 'ef', defaultKey: 'ef', driveLilypond: true });
    // The render's marks ride on the metadata, as on a hosted open (Phase 3 telemetry reads engravedHere).
    expect(viewer.metadata).toMatchObject({ engravedHere: true, cached: false });
  });

  it('off the switch the first open sends today\'s ly_source request', async () => {
    const { mirror, compile, notifyOnce } = await install(false);
    const getScore = vi.spyOn(mirror, 'getScore');
    const findByChartId = vi.spyOn(mirror, 'findByChartId');
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });

    expect(mockRender.mock.calls).toEqual([[{ availableParams: expect.any(Array), lySource: CORE, concertKey: 'ef', clef: 'treble', octaveOffset: 0, instrument: 'Bb' }]]);
    expect(getChartText).toHaveBeenCalledTimes(1);
    expect(getChartText).toHaveBeenCalledWith('ly1');
    expect(getScore).not.toHaveBeenCalled();
    expect(findByChartId).not.toHaveBeenCalled();
    expect(compile).not.toHaveBeenCalled();
    expect(notifyOnce).not.toHaveBeenCalled();
    expect(result.current.viewer?.kind).toBe('pdf');
    if (result.current.viewer?.kind === 'pdf') expect(result.current.viewer.metadata).not.toHaveProperty('engravedHere');
  });

  it('renderLilypondChart (the setlist and Groove Sync follower open) engraves here on the switch, and sends today\'s request off it', async () => {
    const on = await install(true);
    const { result } = renderHook(() => useHarness([lilySong]));
    let built: { pdfUrl: string; metadata: { key: string } } | null = null;
    await act(async () => {
      built = await result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: -1, params: { hideLyrics: true } }, { report: false });
    });
    expect(mockRender).not.toHaveBeenCalled();
    expect(getChartText).not.toHaveBeenCalled();
    expect(on.compile).toHaveBeenCalledTimes(1);
    expect(built!.metadata.key).toBe('g');

    installChartRenderer(null);
    await install(false);
    await act(async () => {
      await result.current.renderLilypondChart(lilySong, { concertKey: 'g', octaveOffset: -1, params: { hideLyrics: true } });
    });
    expect(mockRender.mock.calls).toEqual([[{ availableParams: expect.any(Array), lySource: CORE, concertKey: 'g', clef: 'treble', octaveOffset: -1, instrument: 'Bb', params: { hideLyrics: true } }]]);
  });

  it('on the switch a Drive chart the mirror lacks reads Drive once and goes to the ly_source route with the notice', async () => {
    const { compile, notifyOnce } = await install(true, false);
    const { result } = renderHook(() => useHarness([lilySong]));
    await act(async () => { await result.current.openFromCatalog(0); });

    expect(getChartText).toHaveBeenCalledTimes(1);
    expect(mockRender.mock.calls).toEqual([[{ availableParams: expect.any(Array), lySource: CORE, concertKey: 'ef', clef: 'treble', octaveOffset: 0, instrument: 'Bb' }]]);
    expect(compile).not.toHaveBeenCalled();
    expect(notifyOnce).toHaveBeenCalledTimes(1);
    expect(result.current.viewer?.kind).toBe('pdf');
  });

  // The kept listing (Drive cannot list, no store): a Drive LilyPond row that
  // replaced its hosted twin engraves on the device when the mirror holds its
  // score and Include set (spec), the way SetlistViewer's prefetch already does.
  describe('with no store and the mirror up (the kept listing)', () => {
    function withMirror(mirror: InMemoryScoreMirror) {
      return ({ children }: { children: ReactNode }) => createElement(MirrorProvider, { mirror, children });
    }

    it('a row whose score the mirror holds opens from the device, with no error reported', async () => {
      h.store = null;
      const { mirror, compile } = await install(true);
      const onOpenError = vi.fn();
      const onOpenNotice = vi.fn();
      const { result } = renderHook(() => useHarness([lilySong], onOpenError, onOpenNotice), { wrapper: withMirror(mirror) });
      await act(async () => { await result.current.openFromCatalog(0); });

      expect(onOpenError).not.toHaveBeenCalled();
      expect(onOpenNotice).not.toHaveBeenCalled();
      expect(compile).toHaveBeenCalledTimes(1);
      expect(mockRender).not.toHaveBeenCalled();
      const viewer = result.current.viewer;
      if (viewer?.kind !== 'pdf') throw new Error('expected pdf viewer');
      expect(viewer.metadata).toMatchObject({ key: 'ef', driveLilypond: true, engravedHere: true });
    });

    it('a kept Drive row that replaced its hosted twin (Drive wins) opens from the mirror too', async () => {
      h.store = null;
      const { mirror, compile } = await install(true);
      const won = { ...lilySong, hosted_twin: { song_id: '2024-01-01T00:00:00.000000Z', title: 'Body and Soul' } } as SongSummary;
      const onOpenError = vi.fn();
      const { result } = renderHook(() => useHarness([won], onOpenError), { wrapper: withMirror(mirror) });
      await act(async () => { await result.current.openFromCatalog(0); });

      expect(onOpenError).not.toHaveBeenCalled();
      expect(compile).toHaveBeenCalledTimes(1);
      expect(mockGen).not.toHaveBeenCalled();
      expect(result.current.viewer?.kind).toBe('pdf');
    });

    it('a row the mirror does not hold reports the connect sentence, as today', async () => {
      h.store = null;
      const { mirror, compile } = await install(true, false);
      const onOpenError = vi.fn();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { result } = renderHook(() => useHarness([lilySong], onOpenError), { wrapper: withMirror(mirror) });
      await act(async () => { await result.current.openFromCatalog(0); });

      expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
      expect(compile).not.toHaveBeenCalled();
      expect(mockRender).not.toHaveBeenCalled();
      expect(result.current.viewer).toBeNull();
    });
  });
});
