import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { CropBounds } from '@/types/pdf';
import { ENGINE_BUILD, LilyPondEngineError, errorInfo, type CompileInput, type EngineErrorKind } from '@/engine/lilypond/lilypondEngineLogic';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import type { MirroredScore } from '@/storage/scoreMirrorLogic';
import { PAGE_START_INCLUDE_NAME, WRAPPER_NAME } from '@/engine/lilypond/engraver';
import type { GenerateResponse } from './api';
import { CHART_UNAVAILABLE_HERE, RENDER_FALLBACK_NOTICE } from './renderChartCopy';

vi.mock('../firebase', () => ({ auth: { currentUser: null } }));

const crop: CropBounds = { top: 1, bottom: 2, left: 3, right: 4 };
vi.mock('@/engine/lilypond/measureCrop', () => ({ measureCrop: vi.fn(async () => crop) }));

const cacheStore = new Map<string, { blob: Blob; metadata: { crop?: CropBounds } }>();
vi.mock('@/components/pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async (sig: string) => {
    const hit = cacheStore.get(sig);
    return hit ? { ...hit, pinned: false } : null;
  }),
  putCachedPdf: vi.fn(async (sig: string, blob: Blob, metadata: { crop?: CropBounds }) => {
    cacheStore.set(sig, { blob, metadata });
    return true;
  }),
}));

vi.mock('@/utils/pdfLoadTiming', () => ({ beginPdfLoadTiming: vi.fn() }));
// The session wiring's fallback sender, spied (the rest of telemetry as is).
vi.mock('./telemetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./telemetry')>();
  return { ...actual, trackEngraveFallback: vi.fn() };
});
// Spied, calling through: an edited copy's text is hashed once per open (Task 2.10).
vi.mock('@/utils/bundleHash', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/bundleHash')>();
  return { ...actual, sha256Hex: vi.fn(actual.sha256Hex) };
});

import { putCachedPdf } from '@/components/pdfCacheStorage';
import { beginPdfLoadTiming } from '@/utils/pdfLoadTiming';
import { sha256Hex } from '@/utils/bundleHash';
import { RenderLilypondHttpError, api as realApi, setPersonalRenderParams } from './api';
import {
  createChartRenderer,
  createSessionChartRenderer,
  installChartRenderer,
  mirroredCoreText,
  purgeStaleEngineBuilds,
  releaseOwnedUrl,
  renderChart,
  type ChartRendererDeps,
  type RenderChartRequest,
  type RenderReport,
} from './renderChart';
import type { EngraveFallbackEvent } from '@/utils/renderCrumbLogic';
import { trackEngraveFallback } from './telemetry';

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const trumpet: Instrument = { id: 'trumpet', label: 'Trumpet', transposition: 'Bb', clef: 'treble' };

const hosted = (over: Partial<SongSummary> = {}): SongSummary =>
  ({
    title: 'All of Me', default_key: 'c', song_id: 'S1', chart_id: 'neonscribe/all-of-me',
    available_params: ['alternateChords'], whatkey_octave: 0, ...over,
  }) as SongSummary;

const mirrored = (over: Partial<MirroredScore> = {}): MirroredScore => ({
  key: 'drv:f1', chartId: 'neonscribe/all-of-me', fileId: 'f1', form: 'lilypond', version: 'sha-1',
  updatedAt: '2026-11-04T00:00:00Z', text: '% all of me core', includeVersion: 'iv1', ...over,
});

const GENERATED: GenerateResponse = { url: 'https://s3/x.pdf', cached: true, generation_time_ms: 12, crop };

function fakeEngine() {
  const inputs: CompileInput[] = [];
  const engine = {
    load: vi.fn(),
    dispose: vi.fn(),
    stats: vi.fn(),
    compile: vi.fn(async (input: CompileInput) => {
      inputs.push(input);
      return {
        pdf: new TextEncoder().encode('%PDF-engraved'),
        files: { 'score.pagestarts': new TextEncoder().encode('pages 1\nend\n') },
        logs: [],
        ms: 5,
      };
    }),
  };
  return { engine, inputs };
}

async function setup(opts: {
  switchOn?: boolean; scores?: MirroredScore[]; catalog?: SongSummary[]; include?: boolean; libraryIncludeVersion?: string;
  libraryOn?: boolean;
} = {}) {
  const mirror = new InMemoryScoreMirror();
  await mirror.putScores(opts.scores ?? [mirrored()]);
  if (opts.include !== false) await mirror.putInclude({ includeVersion: 'iv1', files: { 'a.ily': 'A' } });
  const { engine, inputs } = fakeEngine();
  const generatePDF = vi.fn(async () => GENERATED);
  const renderLilypond = vi.fn(async () => new Blob(['%PDF-server']));
  const notifyOnce = vi.fn();
  const pageStartInclude = vi.fn(async () => '% page start');
  const engineFactory = vi.fn(() => engine as unknown as ReturnType<ChartRendererDeps['engine']>);
  const fallbacks: EngraveFallbackEvent[] = [];
  const lines: string[] = [];
  const report: RenderReport = { fallback: (e) => { fallbacks.push(e); }, line: (text) => { lines.push(text); } };
  const deps: ChartRendererDeps = {
    api: { generatePDF, renderLilypond } as unknown as ChartRendererDeps['api'],
    engine: engineFactory,
    mirror,
    switchOn: () => opts.switchOn ?? true,
    catalog: () => opts.catalog ?? [hosted()],
    pageStartInclude,
    notifyOnce,
    report,
    libraryIncludeVersion: () => opts.libraryIncludeVersion,
    libraryOn: () => opts.libraryOn ?? true,
  };
  return {
    renderer: createChartRenderer(deps), deps, engine, inputs, generatePDF, renderLilypond, notifyOnce, pageStartInclude, engineFactory, mirror,
    fallbacks, lines, report,
  };
}

const tapRequest = (over: Partial<RenderChartRequest> = {}): RenderChartRequest => ({
  title: 'All of Me', entry: hosted(), concertKey: 'c', instrument: piano,
  octaveOffset: undefined, params: undefined, availableParams: ['alternateChords'], ...over,
});

let objectUrls = 0;
const originalCreateObjectURL = URL.createObjectURL;
beforeEach(() => {
  cacheStore.clear();
  objectUrls = 0;
  URL.createObjectURL = vi.fn(() => `blob:engraved-${++objectUrls}`);
  vi.mocked(putCachedPdf).mockClear();
  vi.mocked(beginPdfLoadTiming).mockClear();
  setPersonalRenderParams({});
});

afterEach(() => {
  URL.createObjectURL = originalCreateObjectURL;
  installChartRenderer(null);
  vi.unstubAllGlobals();
});

describe('switch off: generatePDF receives the same arguments', () => {
  it('tap (eight arguments, no telemetry)', async () => {
    const { renderer, generatePDF } = await setup({ switchOn: false });
    const result = await renderer.renderChart(tapRequest());
    expect(generatePDF.mock.calls).toEqual([['All of Me', 'c', 'C', 'treble', 'Piano', undefined, undefined, ['alternateChords']]]);
    expect(result).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
  });

  it('prefetch', async () => {
    const { renderer, generatePDF } = await setup({ switchOn: false });
    await renderer.renderChart(tapRequest({
      concertKey: 'ef', instrument: trumpet, octaveOffset: -1, params: { alternateChords: 'x' }, telemetry: { source: 'prefetch' },
    }));
    expect(generatePDF.mock.calls).toEqual([
      ['All of Me', 'ef', 'Bb', 'treble', 'Trumpet', -1, { alternateChords: 'x' }, ['alternateChords'], { source: 'prefetch' }],
    ]);
  });

  it('follow (no entry, a title only)', async () => {
    const { renderer, generatePDF } = await setup({ switchOn: false });
    await renderer.renderChart({
      title: 'Blue Bossa', concertKey: 'c', instrument: piano, octaveOffset: 0, params: {}, availableParams: null,
      telemetry: { source: 'follow' },
    });
    expect(generatePDF.mock.calls).toEqual([['Blue Bossa', 'c', 'C', 'treble', 'Piano', 0, {}, null, { source: 'follow' }]]);
  });

  it('switch', async () => {
    const { renderer, generatePDF } = await setup({ switchOn: false });
    await renderer.renderChart({
      title: 'All of Me', concertKey: 'g', instrument: piano, octaveOffset: undefined, params: { hideLyrics: true },
      availableParams: undefined, telemetry: { source: 'switch' },
    });
    expect(generatePDF.mock.calls).toEqual([['All of Me', 'g', 'C', 'treble', 'Piano', undefined, { hideLyrics: true }, undefined, { source: 'switch' }]]);
  });

  it('the module-level renderChart is hosted-only until a renderer is installed', async () => {
    const spy = vi.spyOn(realApi, 'generatePDF').mockResolvedValue(GENERATED);
    try {
      const result = await renderChart(tapRequest({ telemetry: { source: 'tap' } }));
      expect(spy.mock.calls).toEqual([['All of Me', 'c', 'C', 'treble', 'Piano', undefined, undefined, ['alternateChords'], { source: 'tap' }]]);
      expect(result.engravedHere).toBe(false);

      const { renderer } = await setup();
      installChartRenderer(renderer);
      expect((await renderChart(tapRequest())).engravedHere).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('switch on', () => {
  it('switch on with a mirrored score: no generatePDF call, blob url, crop present, engravedHere', async () => {
    const { renderer, generatePDF, inputs } = await setup();
    const result = await renderer.renderChart(tapRequest({ octaveOffset: 0, telemetry: { source: 'tap' } }));
    expect(generatePDF).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      url: 'blob:engraved-1', cached: false, crop, octave_offset: 0, includeVersion: 'iv1', engravedHere: true,
    });
    expect(inputs[0].filename).toBe(WRAPPER_NAME);
    expect(inputs[0].source).toContain('\\include "../Core/all-of-me.ly"');
    expect(inputs[0].files).toMatchObject({
      'Include/a.ily': 'A', 'Core/all-of-me.ly': '% all of me core', [PAGE_START_INCLUDE_NAME]: '% page start',
    });
    expect(beginPdfLoadTiming).toHaveBeenCalledWith('blob:engraved-1', expect.objectContaining({
      title: 'All of Me', source: 'tap', cached: false, engravedHere: true,
    }));
    expect(putCachedPdf).toHaveBeenCalledWith(expect.any(String), expect.any(Blob), expect.objectContaining({ crop }), { pinned: false });
  });

  it('renderOctave prefers the manifest', async () => {
    const { renderer, inputs } = await setup({ scores: [mirrored({ baseOctave: 1 })], catalog: [hosted({ whatkey_octave: 0 })] });
    await renderer.renderChart(tapRequest({ entry: hosted({ whatkey_octave: 0 }) }));
    expect(inputs[0].source).toContain("whatKey = c'\n");
  });

  it('falls back to the catalog row when the manifest has no baseOctave', async () => {
    const { renderer, inputs } = await setup({ scores: [mirrored()], catalog: [hosted({ whatkey_octave: 1 })] });
    await renderer.renderChart(tapRequest());
    expect(inputs[0].source).toContain("whatKey = c'\n");
  });

  it('a Cache API hit skips the engine and reports cached', async () => {
    const { renderer, engine } = await setup();
    await renderer.renderChart(tapRequest());
    expect(engine.compile).toHaveBeenCalledTimes(1);
    const again = await renderer.renderChart(tapRequest());
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(again).toMatchObject({ cached: true, crop, engravedHere: true, url: 'blob:engraved-2' });
  });

  it('the page-start include is fetched once across compiles', async () => {
    const { renderer, pageStartInclude, engine, engineFactory } = await setup();
    await renderer.renderChart(tapRequest({ concertKey: 'c' }));
    await renderer.renderChart(tapRequest({ concertKey: 'ef' }));
    expect(engine.compile).toHaveBeenCalledTimes(2);
    expect(pageStartInclude).toHaveBeenCalledTimes(1);
    expect(engineFactory).toHaveBeenCalledTimes(1);
  });

  it('drops a param the song does not offer before the wrapper and the cache key', async () => {
    setPersonalRenderParams({ printNoteNames: true });
    const { renderer, inputs } = await setup();
    await renderer.renderChart(tapRequest({ params: { alternateChords: 'oldreal', bogus: true } }));
    expect(inputs[0].source).toContain('alternateChords = "oldreal"');
    expect(inputs[0].source).toContain('printNoteNames = ##t');
    expect(inputs[0].source).not.toContain('bogus');
    const key = vi.mocked(putCachedPdf).mock.calls[0][0];
    expect(key).not.toContain('bogus');
    expect(key).toContain('printNoteNames');
  });

  it("names a hand-chosen chord set in the subtitle, by the row's default and the registry's label (#232)", async () => {
    const entry = hosted({ available_options: { toggles: [], choices: { alternateChords: ['hlrb', 'oldreal'] } } });
    const { renderer, inputs, deps } = await setup({ catalog: [entry] });
    const labels = vi.fn(async () => ({ oldreal: 'Old (illegal) Real Book Chords' }));
    const withLabels = createChartRenderer({ ...deps, chordSetLabels: labels });
    await withLabels.renderChart(tapRequest({ entry, params: { alternateChords: 'oldreal' } }));
    expect(inputs[0].source).toContain('subtitle = "Old (illegal) Real Book Chords"\n');
    expect(inputs[0].source).toContain('printPageNumbers = ##t\n');
    // A subtitle that names a chord set is in the cache key.
    expect(vi.mocked(putCachedPdf).mock.calls[0][0]).toContain('subtitle:Old (illegal) Real Book Chords');
    // The song's default chord set is not named, the labels are not asked for, and the key is as before.
    await renderer.renderChart(tapRequest({ entry, params: { alternateChords: 'hlrb' } }));
    expect(inputs[1].source).toContain('subtitle = ""\n');
    expect(vi.mocked(putCachedPdf).mock.calls[1][0]).not.toContain('subtitle:');
    expect(labels).toHaveBeenCalledTimes(1);
  });

  it('writes the engraving date into the wrapper and keys the PDF as dated, never by its day (#232)', async () => {
    const { deps, inputs } = await setup();
    const renderer = createChartRenderer({ ...deps, engravingDate: () => '2026-11-23' });
    await renderer.renderChart(tapRequest());
    expect(inputs[0].source).toContain('printPageNumbers = ##t\nnow = "2026-11-23"\n\n\\include');
    const key = vi.mocked(putCachedPdf).mock.calls[0][0];
    expect(key).toContain('"dated"');
    expect(key).not.toContain('2026-11-23');
    // The next day's open of the same rendition is the same cached PDF, still showing its own day.
    const nextDay = createChartRenderer({ ...deps, engravingDate: () => '2026-11-24' });
    const again = await nextDay.renderChart(tapRequest());
    expect(again.cached).toBe(true);
    expect(inputs).toHaveLength(1);
  });

  it('an edited copy (empty version) is keyed by the sha256 of its text, hashed once per open', async () => {
    const { renderer } = await setup({ scores: [mirrored({ version: '' })] });
    vi.mocked(sha256Hex).mockClear();
    await renderer.renderChart(tapRequest());
    expect(sha256Hex).toHaveBeenCalledTimes(1);
    const key = vi.mocked(putCachedPdf).mock.calls[0][0];
    expect(JSON.parse(key)[2]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a Drive row finds its score by file id', async () => {
    const drive = hosted({ song_id: 'drv:f2', chart_id: undefined, ly_file_id: 'f2' });
    const { renderer, generatePDF, inputs } = await setup({
      scores: [mirrored(), mirrored({ key: 'drv:f2', fileId: 'f2', chartId: undefined, text: '% my copy' })],
    });
    const result = await renderer.renderChart(tapRequest({ entry: drive }));
    expect(generatePDF).not.toHaveBeenCalled();
    expect(result.engravedHere).toBe(true);
    expect(inputs[0].files?.['Core/f2.ly']).toBe('% my copy');
  });

  it('a request with no entry looks the hosted row up by title', async () => {
    const { renderer, generatePDF } = await setup();
    const result = await renderer.renderChart(tapRequest({ entry: undefined }));
    expect(generatePDF).not.toHaveBeenCalled();
    expect(result.engravedHere).toBe(true);
  });

  it('hosted when the include set is not held', async () => {
    const { renderer, generatePDF } = await setup({ include: false });
    const result = await renderer.renderChart(tapRequest());
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(result.engravedHere).toBe(false);
  });

  it('a title the catalog does not know goes to the server by title, as today', async () => {
    const { renderer, generatePDF } = await setup();
    await renderer.renderChart(tapRequest({ title: 'Unknown Tune', entry: undefined }));
    expect(generatePDF).toHaveBeenCalledWith('Unknown Tune', 'c', 'C', 'treble', 'Piano', undefined, undefined, ['alternateChords']);
  });

  it('an engine error with a hosted entry falls through to generatePDF', async () => {
    const { renderer, engine, generatePDF } = await setup();
    engine.compile.mockRejectedValueOnce(new Error('engine died'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await renderer.renderChart(tapRequest());
      expect(generatePDF).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('a Drive row with no score and no Core reader is unavailable', async () => {
    const drive = hosted({ song_id: 'drv:nope', chart_id: undefined });
    const on = await setup();
    await expect(on.renderer.renderChart(tapRequest({ entry: drive }))).rejects.toThrow(CHART_UNAVAILABLE_HERE);
    expect(on.generatePDF).not.toHaveBeenCalled();
    expect(on.renderLilypond).not.toHaveBeenCalled();
  });

  it('switch off with an installed renderer: a Drive request reads Drive, not the mirror', async () => {
    const off = await setup({ switchOn: false, scores: [mirrored({ key: 'drv:f2', fileId: 'f2', text: '% my copy', includeVersion: 'iv1' })] });
    const getScore = vi.spyOn(off.mirror, 'getScore');
    const findByChartId = vi.spyOn(off.mirror, 'findByChartId');
    const readCore = vi.fn(async () => '% read from Drive');
    const result = await off.renderer.renderChart(tapRequest({
      entry: hosted({ song_id: 'drv:f2' }), drive: { fileId: 'f2', readCore, baseOctave: 1 },
    }));
    expect(readCore).toHaveBeenCalledTimes(1);
    expect(off.renderLilypond.mock.calls).toEqual([[expect.objectContaining({ lySource: '% read from Drive', baseOctave: 1 })]]);
    expect(getScore).not.toHaveBeenCalled();
    expect(findByChartId).not.toHaveBeenCalled();
    expect(off.engine.compile).not.toHaveBeenCalled();
    expect(off.generatePDF).not.toHaveBeenCalled();
    expect(result.engravedHere).toBe(false);
    expect(off.notifyOnce).not.toHaveBeenCalled();
  });

  it("the ly_source fallback passes the request's availableParams", async () => {
    const off = await setup({ switchOn: false, scores: [mirrored({ key: 'drv:f2', fileId: 'f2', text: '% my copy', includeVersion: 'iv1' })] });
    await off.renderer.renderChart(tapRequest({
      entry: hosted({ song_id: 'drv:f2' }), availableParams: ['alternateChords'],
      drive: { fileId: 'f2', readCore: async () => '% read from Drive', baseOctave: 0 },
    }));
    expect(off.renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ availableParams: ['alternateChords'] }));
  });

  it('a title-only request whose chart id finds a mirrored score with no include set goes to the ly_source route', async () => {
    const { renderer, generatePDF, renderLilypond } = await setup({
      scores: [mirrored({ key: 'drv:f7', fileId: 'f7', chartId: 'nico/not-hosted', text: '% unhosted core', includeVersion: undefined })],
    });
    const result = await renderer.renderChart({ title: 'Not Hosted', chartId: 'nico/not-hosted', concertKey: 'c', instrument: piano });
    expect(generatePDF).not.toHaveBeenCalled();
    expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ lySource: '% unhosted core' }));
    expect(result.engravedHere).toBe(false);
  });

  it('a transient engrave is not cached', async () => {
    const { renderer, engine } = await setup();
    // Pass one says two pages; pass two times out, so the engraver ships pass one as transient.
    engine.compile
      .mockResolvedValueOnce({
        pdf: new TextEncoder().encode('%PDF-p1'),
        files: { 'score.pagestarts': new TextEncoder().encode('pages 2\n5 0 1\nend\n') },
        logs: [],
        ms: 5,
      })
      .mockRejectedValueOnce(new LilyPondEngineError(errorInfo('timeout', 'slow')));
    const result = await renderer.renderChart(tapRequest());
    expect(result.engravedHere).toBe(true);
    expect(putCachedPdf).not.toHaveBeenCalled();
  });
});

describe('fallback', () => {
  const loadFailure = () => new LilyPondEngineError(errorInfo('load', 'wasm would not load'));
  const crash = () => new LilyPondEngineError(errorInfo('crash', 'abort()'));
  const compileError = () => new LilyPondEngineError(errorInfo('compile', 'Core/all-of-me.ly:3:1: error: syntax error'));
  const driveRow = hosted({ song_id: 'drv:f2', chart_id: undefined, ly_file_id: 'f2', title: 'My Tune' });
  const driveScore = mirrored({ key: 'drv:f2', fileId: 'FILEID123abc', chartId: undefined, text: '% my copy', baseOctave: 1 });
  const driveRequest = (over: Partial<RenderChartRequest> = {}) =>
    tapRequest({ title: 'My Tune', entry: driveRow, concertKey: 'ef', octaveOffset: -1, availableParams: [], ...over });
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  it('engine load failure: hosted copy rendered by the server, notice once', async () => {
    const { renderer, engine, generatePDF, notifyOnce } = await setup();
    engine.compile.mockRejectedValueOnce(loadFailure());
    const first = await renderer.renderChart(tapRequest());
    expect(first).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
    expect(generatePDF).toHaveBeenCalledTimes(1);

    // Down for the session: the next chart goes straight to the server.
    const second = await renderer.renderChart(tapRequest({ concertKey: 'ef' }));
    expect(second.engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expect(notifyOnce.mock.calls).toEqual([[RENDER_FALLBACK_NOTICE]]);
  });

  /** A hosted chart and its mirrored score, one per name. */
  const tune = (name: string) => ({
    entry: hosted({ title: name, song_id: `S-${name}`, chart_id: `neonscribe/${name}` }),
    score: mirrored({ key: `drv:${name}`, fileId: name, chartId: `neonscribe/${name}` }),
  });
  const tunes = (...names: string[]) => {
    const all = names.map(tune);
    return { scores: all.map((t) => t.score), catalog: all.map((t) => t.entry) };
  };
  const open = (name: string, over: Partial<RenderChartRequest> = {}) =>
    tapRequest({ title: name, entry: tune(name).entry, ...over });
  const p1TwoPages = () => ({
    pdf: new TextEncoder().encode('%PDF-p1'),
    files: { 'score.pagestarts': new TextEncoder().encode('pages 2\n5 0 1\nend\n') },
    logs: [],
    ms: 5,
  });

  it('two crashes in a row (two different charts) mark the engine down; one crash does not', async () => {
    const { renderer, engine, generatePDF } = await setup(tunes('a', 'b', 'c', 'd', 'e'));
    engine.compile.mockRejectedValueOnce(crash());
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(false);
    // One crash: the engine is still tried, and a success resets the count.
    expect((await renderer.renderChart(open('b'))).engravedHere).toBe(true);
    expect(engine.compile).toHaveBeenCalledTimes(2);

    engine.compile.mockRejectedValueOnce(crash());
    expect((await renderer.renderChart(open('c'))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(3);
    engine.compile.mockRejectedValueOnce(crash());
    expect((await renderer.renderChart(open('d'))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(4);

    // Two in a row: down, so the engine is not asked again.
    expect((await renderer.renderChart(open('e'))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(4);
    expect(generatePDF).toHaveBeenCalledTimes(4);
  });

  it('the same chart crashing twice leaves the engine up, and a different chart still engraves', async () => {
    const { renderer, engine, generatePDF, notifyOnce } = await setup(tunes('a', 'b'));
    engine.compile.mockRejectedValue(crash());
    // Open, then transpose: the second goes straight to the server, no engrave.
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(false);
    expect((await renderer.renderChart(open('a', { concertKey: 'ef' }))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expect(notifyOnce.mock.calls).toEqual([[RENDER_FALLBACK_NOTICE]]);

    engine.compile.mockReset();
    engine.compile.mockImplementation(fakeEngine().engine.compile);
    expect((await renderer.renderChart(open('b'))).engravedHere).toBe(true);
    expect(engine.compile).toHaveBeenCalledTimes(1);
  });

  it('a revision of a score that crashed engraves again: the sick mark is the score key and its version (Task 2.10)', async () => {
    const { renderer, engine, generatePDF, mirror } = await setup(tunes('a'));
    engine.compile.mockRejectedValueOnce(crash());
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(false);
    expect((await renderer.renderChart(open('a', { concertKey: 'ef' }))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(1);
    // A bundle revision fixes the chart: a new version under the same key.
    await mirror.putScores([{ ...tune('a').score, version: 'sha-2', text: '% fixed' }]);
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(true);
    expect(engine.compile).toHaveBeenCalledTimes(2);
    expect(generatePDF).toHaveBeenCalledTimes(2);
  });

  it('an edited copy (no version) that crashed is marked by its text: an edit engraves again (Task 2.10)', async () => {
    const edited = { ...tune('a').score, version: '' };
    const { renderer, engine, mirror } = await setup({ ...tunes('a'), scores: [edited] });
    engine.compile.mockRejectedValueOnce(crash());
    await renderer.renderChart(open('a'));
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(1);
    await mirror.putScores([{ ...edited, text: '% edited again' }]);
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(true);
    expect(engine.compile).toHaveBeenCalledTimes(2);
  });

  it('a timeout marks its score too: the next open of that chart skips the engine', async () => {
    const { renderer, engine, generatePDF } = await setup(tunes('a', 'b'));
    engine.compile.mockRejectedValueOnce(new LilyPondEngineError(errorInfo('timeout', 'slow')));
    await renderer.renderChart(open('a'));
    await renderer.renderChart(open('a', { concertKey: 'd' }));
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expect((await renderer.renderChart(open('b'))).engravedHere).toBe(true);
  });

  it('a transient engrave records nothing: it does not clear a crash before it', async () => {
    const { renderer, engine } = await setup(tunes('a', 'b', 'c', 'd'));
    engine.compile
      .mockRejectedValueOnce(crash()) // a
      .mockResolvedValueOnce(p1TwoPages()) // b, pass one
      .mockRejectedValueOnce(new LilyPondEngineError(errorInfo('timeout', 'slow'))) // b, pass two: shipped as transient
      .mockRejectedValueOnce(crash()); // c
    expect((await renderer.renderChart(open('a'))).engravedHere).toBe(false);
    expect((await renderer.renderChart(open('b'))).engravedHere).toBe(true);
    expect((await renderer.renderChart(open('c'))).engravedHere).toBe(false);
    // a and c in a row (b's transient result is not a clean compile): down.
    expect((await renderer.renderChart(open('d'))).engravedHere).toBe(false);
    expect(engine.compile).toHaveBeenCalledTimes(4);
  });

  it('a non-mirrored hosted chart never shows the notice while the engine is down', async () => {
    const { renderer, engine, generatePDF, renderLilypond, notifyOnce } = await setup({ scores: [mirrored(), driveScore] });
    // The engine goes down on a Drive-only chart whose server fallback is refused: no notice lands.
    engine.compile.mockRejectedValueOnce(loadFailure());
    renderLilypond.mockRejectedValueOnce(new RenderLilypondHttpError('LilyPond rendering is not enabled for this account yet.', 403));
    await expect(renderer.renderChart(driveRequest())).rejects.toThrow(CHART_UNAVAILABLE_HERE);
    expect(notifyOnce).not.toHaveBeenCalled();

    const result = await renderer.renderChart(tapRequest({ title: 'Blue Bossa', entry: hosted({ title: 'Blue Bossa', song_id: 'S9', chart_id: 'neonscribe/blue-bossa' }) }));
    expect(result).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(notifyOnce).not.toHaveBeenCalled();
  });

  it('compile error with a hosted copy: server for that chart, the engine stays up', async () => {
    const { renderer, engine, generatePDF, notifyOnce } = await setup();
    // Pass one fails to compile, and so does its retry without the page-start include.
    engine.compile.mockRejectedValueOnce(compileError()).mockRejectedValueOnce(compileError());
    const first = await renderer.renderChart(tapRequest());
    expect(first).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
    expect(notifyOnce).toHaveBeenCalledWith(RENDER_FALLBACK_NOTICE);

    const next = await renderer.renderChart(tapRequest({ concertKey: 'ef' }));
    expect(next.engravedHere).toBe(true);
    expect(engine.compile).toHaveBeenCalledTimes(3);
    expect(generatePDF).toHaveBeenCalledTimes(1);
  });

  it('a compile error with no hosted copy is the score\'s error, not a fallback', async () => {
    const { renderer, engine, generatePDF, renderLilypond, notifyOnce } = await setup({ scores: [mirrored(), driveScore] });
    engine.compile.mockRejectedValueOnce(compileError()).mockRejectedValueOnce(compileError());
    await expect(renderer.renderChart(driveRequest())).rejects.toThrow('syntax error');
    expect(generatePDF).not.toHaveBeenCalled();
    expect(renderLilypond).not.toHaveBeenCalled();
    expect(notifyOnce).not.toHaveBeenCalled();
    expect((await renderer.renderChart(tapRequest())).engravedHere).toBe(true);
  });

  it('drive-only with the engine down: renderLilypond with the Core text', async () => {
    const { renderer, engine, generatePDF, renderLilypond, notifyOnce } = await setup({ scores: [mirrored(), driveScore] });
    engine.compile.mockRejectedValueOnce(loadFailure());
    await renderer.renderChart(tapRequest());

    const result = await renderer.renderChart(driveRequest({ params: { hideLyrics: true } }));
    expect(renderLilypond.mock.calls).toEqual([[{
      lySource: '% my copy', concertKey: 'ef', clef: 'treble', octaveOffset: -1, instrument: 'Standard Key',
      params: { hideLyrics: true }, baseOctave: 1, availableParams: [],
    }]]);
    expect(result).toEqual({
      url: expect.stringMatching(/^blob:/), cached: false, generation_time_ms: expect.any(Number), engravedHere: false, ownsObjectUrl: true,
    });
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(notifyOnce.mock.calls).toEqual([[RENDER_FALLBACK_NOTICE]]);
  });

  it('drive-only with the engine down and no allowlist: the unavailable message', async () => {
    const { renderer, engine, renderLilypond } = await setup({ scores: [mirrored(), driveScore] });
    engine.compile.mockRejectedValueOnce(loadFailure());
    await renderer.renderChart(tapRequest());

    renderLilypond.mockRejectedValueOnce(new RenderLilypondHttpError('LilyPond rendering is not enabled for this account yet.', 403));
    await expect(renderer.renderChart(driveRequest())).rejects.toThrow(CHART_UNAVAILABLE_HERE);
    // Any other refusal is the route's own message (a 422 compile error).
    renderLilypond.mockRejectedValueOnce(new RenderLilypondHttpError('LilyPond compilation failed', 422));
    await expect(renderer.renderChart(driveRequest())).rejects.toThrow('LilyPond compilation failed');
  });

  it('a Drive row crash with no hosted copy falls back to the ly_source route for that chart', async () => {
    const { renderer, engine, renderLilypond, notifyOnce } = await setup({ scores: [mirrored(), driveScore] });
    engine.compile.mockRejectedValueOnce(crash());
    const result = await renderer.renderChart(driveRequest());
    expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ lySource: '% my copy' }));
    expect(result.engravedHere).toBe(false);
    expect(notifyOnce).toHaveBeenCalledWith(RENDER_FALLBACK_NOTICE);
  });

  it('a Drive row the mirror lacks, or one with no include set, reads its Core for the ly_source route', async () => {
    const readCore = vi.fn(async () => '% read from Drive');
    const { renderer, renderLilypond, engine } = await setup({
      scores: [mirrored(), mirrored({ key: 'drv:f3', fileId: 'f3', chartId: undefined, text: '% authored', includeVersion: undefined })],
    });
    await renderer.renderChart(driveRequest({ entry: undefined, drive: { fileId: 'f9', readCore, baseOctave: 0 } }));
    expect(readCore).toHaveBeenCalledTimes(1);
    expect(renderLilypond).toHaveBeenLastCalledWith(expect.objectContaining({ lySource: '% read from Drive' }));

    await renderer.renderChart(driveRequest({ entry: undefined, drive: { fileId: 'f3', readCore, baseOctave: 0 } }));
    expect(readCore).toHaveBeenCalledTimes(1);
    expect(renderLilypond).toHaveBeenLastCalledWith(expect.objectContaining({ lySource: '% authored' }));
    expect(engine.compile).not.toHaveBeenCalled();
  });

  it('a mirrored Drive row with a Core reader engraves from the mirror without reading Drive', async () => {
    const readCore = vi.fn(async () => '% read from Drive');
    const { renderer, renderLilypond } = await setup({ scores: [mirrored(), driveScore] });
    const result = await renderer.renderChart(driveRequest({ entry: undefined, drive: { fileId: 'f2', readCore, baseOctave: 0 } }));
    expect(result.engravedHere).toBe(true);
    expect(readCore).not.toHaveBeenCalled();
    expect(renderLilypond).not.toHaveBeenCalled();
  });

  describe('a Drive-won chart (driveWins merged its hosted twin onto the Drive row)', () => {
    const wonRow = (over: Partial<SongSummary> = {}) => hosted({
      song_id: 'drv:f1', ly_file_id: 'f1', chart_sha256: 'sha-1',
      hosted_twin: { song_id: 'S1', title: 'All of Me (hosted)' }, ...over,
    } as Partial<SongSummary>);

    it('an engine failure falls back to generatePDF for the twin, by the twin\'s title', async () => {
      const { renderer, engine, generatePDF, renderLilypond, notifyOnce } = await setup({ catalog: [wonRow()] });
      engine.compile.mockRejectedValueOnce(loadFailure());
      const result = await renderer.renderChart(tapRequest({ entry: wonRow() }));
      expect(result).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
      expect(generatePDF.mock.calls).toEqual([['All of Me (hosted)', 'c', 'C', 'treble', 'Piano', undefined, undefined, ['alternateChords']]]);
      expect(renderLilypond).not.toHaveBeenCalled();
      expect(notifyOnce.mock.calls).toEqual([[RENDER_FALLBACK_NOTICE]]);
    });

    it('a compile error falls back to the twin instead of throwing', async () => {
      const { renderer, engine, generatePDF } = await setup({ catalog: [wonRow()] });
      engine.compile.mockRejectedValueOnce(compileError()).mockRejectedValueOnce(compileError());
      const result = await renderer.renderChart(tapRequest({ entry: wonRow() }));
      expect(result.engravedHere).toBe(false);
      expect(generatePDF).toHaveBeenCalledTimes(1);
    });

    // A chart opened by direct link before the Drive rows merged in holds the
    // hosted row; its later key changes name only the title, and by then the
    // merged catalog has dropped that hosted row for the Drive-won one.
    it('a title-only request finds the Drive-won row once the hosted row is gone from the catalog', async () => {
      const { renderer, generatePDF, lines } = await setup({ catalog: [wonRow()] });
      const result = await renderer.renderChart(tapRequest({ entry: undefined, concertKey: 'f' }));
      expect(result.engravedHere).toBe(true);
      expect(generatePDF).not.toHaveBeenCalled();
      expect(lines).toEqual([expect.stringMatching(/^\[render\] All of Me: engraved here \d+ ms$/)]);
    });

    it('a title-only request for a Drive-won row falls back to the twin by the twin\'s title', async () => {
      const { renderer, engine, generatePDF } = await setup({ catalog: [wonRow()] });
      engine.compile.mockRejectedValueOnce(loadFailure());
      await renderer.renderChart(tapRequest({ entry: undefined }));
      expect(generatePDF).toHaveBeenCalledWith('All of Me (hosted)', 'c', 'C', 'treble', 'Piano', undefined, undefined, ['alternateChords']);
    });

    it('a title-only request never takes a Drive row that is not a hosted copy (a title collision)', async () => {
      const own = hosted({ song_id: 'drv:f9', ly_file_id: 'f9', chart_id: undefined });
      const { renderer, generatePDF, lines } = await setup({ catalog: [own] });
      await renderer.renderChart(tapRequest({ entry: undefined }));
      expect(generatePDF).toHaveBeenCalledTimes(1);
      expect(lines).toEqual(['[render] All of Me: server (not in your library)']);
    });

    it('a request naming only the Drive file finds the twin through the merged catalog', async () => {
      const { renderer, engine, generatePDF } = await setup({ catalog: [wonRow()] });
      engine.compile.mockRejectedValueOnce(loadFailure());
      const readCore = vi.fn(async () => '% read from Drive');
      await renderer.renderChart(tapRequest({ entry: undefined, drive: { fileId: 'f1', readCore, baseOctave: 0 } }));
      expect(generatePDF).toHaveBeenCalledWith('All of Me (hosted)', 'c', 'C', 'treble', 'Piano', undefined, undefined, ['alternateChords']);
      expect(readCore).not.toHaveBeenCalled();
    });

    it('an edited copy (no version) is not the twin: its own text goes to the ly_source route', async () => {
      const edited = wonRow({ chart_sha256: undefined });
      const { renderer, engine, generatePDF, renderLilypond } = await setup({ scores: [mirrored({ version: '' })], catalog: [edited] });
      engine.compile.mockRejectedValueOnce(loadFailure());
      await renderer.renderChart(tapRequest({ entry: edited }));
      expect(generatePDF).not.toHaveBeenCalled();
      expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ lySource: '% all of me core' }));
    });
  });

  it('with no renderer installed a Drive request is today\'s ly_source request', async () => {
    const render = vi.spyOn(realApi, 'renderLilypond').mockResolvedValue(new Blob(['%PDF']));
    const generate = vi.spyOn(realApi, 'generatePDF').mockResolvedValue(GENERATED);
    try {
      const readCore = vi.fn(async () => '% core');
      const result = await renderChart(driveRequest({ drive: { fileId: 'f2', readCore, baseOctave: 1 }, params: { hideLyrics: true } }));
      expect(render.mock.calls).toEqual([[{
        lySource: '% core', concertKey: 'ef', clef: 'treble', octaveOffset: -1, instrument: 'Standard Key',
        params: { hideLyrics: true }, baseOctave: 1, availableParams: [],
      }]]);
      expect(generate).not.toHaveBeenCalled();
      expect(result.engravedHere).toBe(false);
      // The route's own message passes through, 403 included.
      render.mockRejectedValueOnce(new RenderLilypondHttpError('LilyPond rendering is not enabled for this account yet.', 403));
      await expect(renderChart(driveRequest({ drive: { fileId: 'f2', readCore, baseOctave: 0 } }))).rejects.toThrow('not enabled');
    } finally {
      render.mockRestore();
      generate.mockRestore();
    }
  });
});

describe('a release score (rel:<chartId>, held for everyone) is drawn from only while it is current', () => {
  const release = (over: Partial<MirroredScore> = {}): MirroredScore => ({
    key: 'rel:neonscribe/all-of-me', chartId: 'neonscribe/all-of-me', fileId: '', form: 'lilypond', version: 'h1',
    updatedAt: '', text: '% release core', includeVersion: 'iv1', ...over,
  });
  const row = (over: Partial<SongSummary> = {}) => hosted({ chart_sha256: 'h1', ...over });

  it('engraves a hosted row from its current release score, with the base octave of its row', async () => {
    const catalog = [row({ whatkey_octave: 1 })];
    const { renderer, generatePDF, inputs, lines } = await setup({ scores: [release()], catalog, libraryIncludeVersion: 'iv1' });
    const result = await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(result.engravedHere).toBe(true);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(inputs[0].files?.['Core/all-of-me.ly']).toBe('% release core');
    expect(inputs[0].source).toContain("whatKey = c'\n");
    expect(lines).toEqual([expect.stringMatching(/^\[render\] All of Me: engraved here \d+ ms$/)]);
  });

  it('sends a hosted row to the server when its release score has an older hash', async () => {
    const catalog = [row({ chart_sha256: 'h2' })];
    const { renderer, generatePDF, notifyOnce, fallbacks, lines, engine } = await setup({ scores: [release()], catalog, libraryIncludeVersion: 'iv1' });
    const result = await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(result).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(engine.compile).not.toHaveBeenCalled();
    expect(notifyOnce).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([]);
    expect(lines).toEqual(['[render] All of Me: server (device copy not current yet)']);
  });

  it('sends it to the server when the release score names an Include version that is not current', async () => {
    const catalog = [row()];
    const { renderer, generatePDF, notifyOnce, fallbacks, lines } = await setup({ scores: [release()], catalog, libraryIncludeVersion: 'iv2' });
    await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(notifyOnce).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([]);
    expect(lines).toEqual(['[render] All of Me: server (device copy not current yet)']);
  });

  it('with the library off a current release score goes to the server, with no notice and no fallback event', async () => {
    const catalog = [row()];
    const { renderer, generatePDF, notifyOnce, fallbacks, lines, engine } = await setup({ scores: [release()], catalog, libraryIncludeVersion: 'iv1', libraryOn: false });
    const result = await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(result).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(engine.compile).not.toHaveBeenCalled();
    expect(notifyOnce).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([]);
    expect(lines).toEqual(['[render] All of Me: server (device library off)']);
  });

  it("with the library off a person's own copy of the chart is still drawn on the device", async () => {
    const catalog = [row()];
    const { renderer, generatePDF, inputs, lines } = await setup({
      scores: [release(), mirrored({ text: '% my copy' })], catalog, libraryIncludeVersion: 'iv1', libraryOn: false,
    });
    const result = await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(result.engravedHere).toBe(true);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(inputs[0].files?.['Core/all-of-me.ly']).toBe('% my copy');
    expect(lines).toEqual([expect.stringMatching(/^\[render\] All of Me: engraved here \d+ ms$/)]);
  });

  it('a title-only request (a key change in Chart Options) finds the release score by the row\'s chart id', async () => {
    const { renderer, generatePDF, inputs } = await setup({ scores: [release()], catalog: [row()], libraryIncludeVersion: 'iv1' });
    const result = await renderer.renderChart(tapRequest({ entry: undefined, concertKey: 'f' }));
    expect(result.engravedHere).toBe(true);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(inputs).toHaveLength(1);
  });

  it('a Drive row still draws from its own drv: score when a release score of the same chart is held', async () => {
    const drive = hosted({ song_id: 'drv:f2', ly_file_id: 'f2' });
    const { renderer, generatePDF, inputs } = await setup({
      scores: [release({ version: 'stale' }), mirrored({ key: 'drv:f2', fileId: 'f2', text: '% my copy' })],
      catalog: [row({ chart_sha256: 'h2' })],
      libraryIncludeVersion: 'iv1',
    });
    const result = await renderer.renderChart(tapRequest({ entry: drive }));
    expect(result.engravedHere).toBe(true);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(inputs[0].files?.['Core/all-of-me.ly']).toBe('% my copy');
  });

  it('a Drive copy found by chart id is used whatever the row\'s hash', async () => {
    const catalog = [row({ chart_sha256: 'h2' })];
    const { renderer, generatePDF, inputs } = await setup({
      scores: [release({ version: 'stale' }), mirrored({ text: '% my copy' })], catalog, libraryIncludeVersion: 'iv1',
    });
    await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(generatePDF).not.toHaveBeenCalled();
    expect(inputs[0].files?.['Core/all-of-me.ly']).toBe('% my copy');
  });

  it('an edited Drive copy (empty version) wins over a current release score of the same chart on a hosted entry', async () => {
    const catalog = [row()];
    const { renderer, generatePDF, inputs } = await setup({
      scores: [release(), mirrored({ version: '', text: '% my edited copy' })], catalog, libraryIncludeVersion: 'iv1',
    });
    const result = await renderer.renderChart(tapRequest({ entry: catalog[0] }));
    expect(result.engravedHere).toBe(true);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(inputs).toHaveLength(1);
    expect(inputs[0].files?.['Core/all-of-me.ly']).toBe('% my edited copy');
  });
});

describe('a Drive-held score stamped with an older Include set engraves with the current one (ruled 2026-12-07)', () => {
  const CURRENT = { includeVersion: 'iv2', files: { 'a.ily': 'A2' } };
  const engineError = (kind: EngineErrorKind) => new LilyPondEngineError({ ...errorInfo(kind, `${kind} failed`, []), exitCode: 1 });

  it('the current set is held: its files are engraved, the score text is its own, the result names the set used', async () => {
    const { renderer, mirror, inputs, generatePDF } = await setup({ libraryIncludeVersion: 'iv2' });
    await mirror.putInclude(CURRENT);
    const result = await renderer.renderChart(tapRequest());
    expect(generatePDF).not.toHaveBeenCalled();
    expect(result).toMatchObject({ engravedHere: true, includeVersion: 'iv2' });
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A2', 'Core/all-of-me.ly': '% all of me core' });
    // The mirror's copy is not restamped.
    expect((await mirror.getScore('drv:f1'))?.includeVersion).toBe('iv1');
  });

  it('an edited copy keeps its own text and takes the current set', async () => {
    const { renderer, mirror, inputs } = await setup({
      scores: [mirrored({ version: '', text: '% my edited copy' })], libraryIncludeVersion: 'iv2',
    });
    await mirror.putInclude(CURRENT);
    const result = await renderer.renderChart(tapRequest());
    expect(result).toMatchObject({ engravedHere: true, includeVersion: 'iv2' });
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A2', 'Core/all-of-me.ly': '% my edited copy' });
    expect((await mirror.getScore('drv:f1'))?.text).toBe('% my edited copy');
  });

  it('the current set is not on the device: engraved with its own set, as before', async () => {
    const { renderer, inputs, generatePDF } = await setup({ libraryIncludeVersion: 'iv2' });
    const result = await renderer.renderChart(tapRequest());
    expect(generatePDF).not.toHaveBeenCalled();
    expect(result).toMatchObject({ engravedHere: true, includeVersion: 'iv1' });
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A' });
  });

  it('the current set is not known (offline start): engraved with its own set', async () => {
    const { renderer, mirror, inputs } = await setup();
    await mirror.putInclude(CURRENT);
    expect(await renderer.renderChart(tapRequest())).toMatchObject({ engravedHere: true, includeVersion: 'iv1' });
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A' });
  });

  it("the score's own set is gone and the current one is held: engraved here, no fallback", async () => {
    const { renderer, mirror, inputs, generatePDF, fallbacks } = await setup({ include: false, libraryIncludeVersion: 'iv2' });
    await mirror.putInclude(CURRENT);
    expect(await renderer.renderChart(tapRequest())).toMatchObject({ engravedHere: true, includeVersion: 'iv2' });
    expect(generatePDF).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([]);
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A2' });
  });

  it('a PDF engraved under the old set is not served once the current set arrives', async () => {
    const { renderer, mirror, engine } = await setup({ libraryIncludeVersion: 'iv2' });
    expect((await renderer.renderChart(tapRequest())).includeVersion).toBe('iv1');
    await mirror.putInclude(CURRENT);
    const after = await renderer.renderChart(tapRequest());
    expect(after).toMatchObject({ cached: false, includeVersion: 'iv2' });
    expect(engine.compile).toHaveBeenCalledTimes(2);
    expect(await renderer.renderChart(tapRequest())).toMatchObject({ cached: true, includeVersion: 'iv2' });
    expect(engine.compile).toHaveBeenCalledTimes(2);
  });

  it('a Drive-only score (opened by its file) takes the current set too', async () => {
    const { renderer, mirror, inputs } = await setup({
      scores: [mirrored({ key: 'drv:f2', fileId: 'f2', chartId: undefined, text: '% my tune' })], libraryIncludeVersion: 'iv2',
    });
    await mirror.putInclude(CURRENT);
    const entry = hosted({ song_id: 'drv:f2', chart_id: undefined, ly_file_id: 'f2', title: 'My Tune' });
    const result = await renderer.renderChart(tapRequest({ title: 'My Tune', entry, availableParams: [] }));
    expect(result).toMatchObject({ engravedHere: true, includeVersion: 'iv2' });
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A2', 'Core/f2.ly': '% my tune' });
  });

  it('never an older release: a current set with a lower ordinal than the score\'s own is passed over', async () => {
    const { renderer, mirror, inputs } = await setup({ include: false, libraryIncludeVersion: 'iv2' });
    await mirror.putInclude({ includeVersion: 'iv1', release: 12, files: { 'a.ily': 'A' } });
    await mirror.putInclude({ ...CURRENT, release: 11 });
    expect((await renderer.renderChart(tapRequest())).includeVersion).toBe('iv1');
    expect(inputs[0].files).toMatchObject({ 'Include/a.ily': 'A' });
  });

  it('a score that does not compile under the current set is engraved with its own', async () => {
    const { renderer, mirror, engine, inputs, generatePDF, fallbacks } = await setup({ libraryIncludeVersion: 'iv2' });
    await mirror.putInclude(CURRENT);
    // The pass loop tries pass one twice (with and without the page-start include) before it gives up.
    engine.compile.mockRejectedValueOnce(engineError('compile')).mockRejectedValueOnce(engineError('compile'));
    const result = await renderer.renderChart(tapRequest());
    expect(result).toMatchObject({ engravedHere: true, includeVersion: 'iv1' });
    expect(engine.compile).toHaveBeenCalledTimes(3);
    // The compile that went through (the fake records only those) had the score's own set.
    expect(inputs.map((i) => i.files?.['Include/a.ily'])).toEqual(['A']);
    expect(generatePDF).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([]);
  });

  it('a crash under the current set is not tried again with the own set', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { renderer, mirror, engine, generatePDF, fallbacks } = await setup({ libraryIncludeVersion: 'iv2' });
      await mirror.putInclude(CURRENT);
      engine.compile.mockRejectedValue(engineError('crash'));
      expect((await renderer.renderChart(tapRequest())).engravedHere).toBe(false);
      expect(engine.compile).toHaveBeenCalledTimes(1);
      expect(generatePDF).toHaveBeenCalledTimes(1);
      expect(fallbacks.map((e) => [e.reason, e.includeVersion])).toEqual([['crash', 'iv2']]);
    } finally {
      warn.mockRestore();
    }
  });

  it('a score that compiles under neither set falls back, and the event names the last set tried', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { renderer, mirror, engine, generatePDF, fallbacks } = await setup({ libraryIncludeVersion: 'iv2' });
      await mirror.putInclude(CURRENT);
      engine.compile.mockRejectedValue(engineError('compile'));
      expect((await renderer.renderChart(tapRequest())).engravedHere).toBe(false);
      // Two engraves, each the pass loop's two tries at pass one.
      expect(engine.compile).toHaveBeenCalledTimes(4);
      expect(generatePDF).toHaveBeenCalledTimes(1);
      expect(fallbacks.map((e) => [e.reason, e.includeVersion])).toEqual([['compile', 'iv1']]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('render crumbs (#911)', () => {
  const LOGS = ['GNU LilyPond 2.26.0', '', 'Processing `score.ly\'', 'Parsing...', 'Core/all-of-me.ly:3:1: error: syntax error', ''];
  const TAIL = 'Processing `score.ly\'\nParsing...\nCore/all-of-me.ly:3:1: error: syntax error';
  const engineError = (kind: EngineErrorKind, exitCode?: number) => new LilyPondEngineError({
    ...errorInfo(kind, `${kind} failed`, LOGS),
    ...(exitCode !== undefined ? { exitCode } : {}),
  });
  const driveScore = mirrored({ key: 'drv:f2', fileId: 'FILEID123abc', chartId: undefined, text: '% my copy' });
  const driveRow = hosted({ song_id: 'drv:f2', chart_id: undefined, ly_file_id: 'f2', title: 'My Tune' });
  const driveRequest = (over: Partial<RenderChartRequest> = {}) => tapRequest({ title: 'My Tune', entry: driveRow, availableParams: [], ...over });
  const event = (over: Partial<EngraveFallbackEvent>) => ({ title: 'All of Me', engineBuild: ENGINE_BUILD, source: 'tap', ms: expect.any(Number), ...over });
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  it('an engrave logs its line, and a PDF cache hit says (cached); no event', async () => {
    const { renderer, lines, fallbacks } = await setup();
    await renderer.renderChart(tapRequest());
    await renderer.renderChart(tapRequest());
    expect(lines).toEqual([
      expect.stringMatching(/^\[render\] All of Me: engraved here \d+ ms$/),
      expect.stringMatching(/^\[render\] All of Me: engraved here \(cached\) \d+ ms$/),
    ]);
    expect(fallbacks).toEqual([]);
  });

  it.each<EngineErrorKind>(['load', 'compile', 'crash', 'protocol', 'timeout', 'worker', 'disposed'])(
    'an engine %s error: one event with the exit code and the log tail, one line', async (kind) => {
      const { renderer, engine, generatePDF, fallbacks, lines } = await setup();
      engine.compile.mockRejectedValue(engineError(kind, 1));
      expect((await renderer.renderChart(tapRequest())).engravedHere).toBe(false);
      expect(generatePDF).toHaveBeenCalledTimes(1);
      expect(fallbacks).toEqual([event({ reason: kind, exitCode: 1, logTail: TAIL, includeVersion: 'iv1' })]);
      expect(lines).toEqual([`[render] All of Me: server (fallback: ${kind}, exit 1)`]);
    },
  );

  it('the Drive file id is scrubbed before the 300-character trim, so no fragment survives', async () => {
    const id = 'FILEID123abc';
    // Unscrubbed, the 300-character trim would begin inside the id and keep its last six characters.
    const logs = [`Core/${id}.ly` + 'y'.repeat(291)];
    const { renderer, engine, fallbacks } = await setup({ scores: [driveScore] });
    engine.compile.mockRejectedValue(new LilyPondEngineError({ ...errorInfo('crash', 'crash failed', logs), exitCode: 1 }));
    await renderer.renderChart(driveRequest());
    const tail = fallbacks[0].logTail ?? '';
    for (let i = 0; i + 6 <= id.length; i++) {
      for (let j = i + 6; j <= id.length; j++) expect(tail).not.toContain(id.slice(i, j));
    }
  });

  it('the event carries the request source: prefetch as sent, tap by default', async () => {
    const { renderer, engine, fallbacks } = await setup();
    engine.compile.mockRejectedValue(engineError('compile', 1));
    await renderer.renderChart(tapRequest({ telemetry: { source: 'prefetch' } }));
    await renderer.renderChart(tapRequest({ title: 'Other', entry: hosted({ title: 'Other' }) }));
    expect(fallbacks.map((e) => [e.title, e.source])).toEqual([['All of Me', 'prefetch'], ['Other', 'tap']]);
  });

  it('a Drive file id in the engine log never reaches the event tail', async () => {
    const logs = ['Processing `score.ly\'', 'Core/FILEID123abc.ly:3:1: error: syntax error'];
    const { renderer, engine, fallbacks, lines } = await setup({ scores: [driveScore] });
    engine.compile.mockRejectedValue(new LilyPondEngineError({ ...errorInfo('crash', 'crash failed', logs), exitCode: 1 }));
    await renderer.renderChart(driveRequest());
    expect(fallbacks).toHaveLength(1);
    expect(fallbacks[0].logTail).toContain('Core/score.ly:3:1');
    expect(fallbacks[0].logTail).not.toContain('FILEID123abc');
    expect(lines).toHaveLength(1);
  });

  it('a re-open that falls back for the same reason logs again but sends no second event', async () => {
    const { renderer, engine, generatePDF, fallbacks, lines } = await setup();
    engine.compile.mockRejectedValue(engineError('compile', 1));
    await renderer.renderChart(tapRequest());
    await renderer.renderChart(tapRequest({ concertKey: 'ef' }));
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expect(fallbacks).toHaveLength(1);
    expect(lines).toEqual([
      '[render] All of Me: server (fallback: compile, exit 1)',
      '[render] All of Me: server (fallback: compile, exit 1)',
    ]);
  });

  it('a score that crashed the engine: crash, then sick-score once on the re-opens', async () => {
    const { renderer, engine, fallbacks, lines } = await setup();
    engine.compile.mockRejectedValueOnce(engineError('crash'));
    await renderer.renderChart(tapRequest());
    await renderer.renderChart(tapRequest({ concertKey: 'ef' }));
    await renderer.renderChart(tapRequest({ concertKey: 'd' }));
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(fallbacks).toEqual([
      event({ reason: 'crash', logTail: TAIL, includeVersion: 'iv1' }),
      event({ reason: 'sick-score', includeVersion: 'iv1' }),
    ]);
    expect(lines).toEqual([
      '[render] All of Me: server (fallback: crash)',
      '[render] All of Me: server (fallback: sick-score)',
      '[render] All of Me: server (fallback: sick-score)',
    ]);
  });

  it('an error from outside the engine is a load failure, its message the tail', async () => {
    const { renderer, engine, fallbacks, lines } = await setup();
    engine.compile.mockRejectedValueOnce(new Error('page-start include: HTTP 404'));
    await renderer.renderChart(tapRequest());
    expect(fallbacks).toEqual([event({ reason: 'load', logTail: 'page-start include: HTTP 404', includeVersion: 'iv1' })]);
    expect(lines).toEqual(['[render] All of Me: server (fallback: load)']);
  });

  it('the engine down: a mirrored hosted chart and a mirrored Drive chart go as engine-down', async () => {
    const { renderer, engine, generatePDF, renderLilypond, fallbacks, lines } = await setup({ scores: [mirrored(), driveScore] });
    engine.compile.mockRejectedValueOnce(engineError('load'));
    await renderer.renderChart(tapRequest());
    await renderer.renderChart(tapRequest({ concertKey: 'ef' }));
    await renderer.renderChart(driveRequest());
    expect(engine.compile).toHaveBeenCalledTimes(1);
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expect(renderLilypond).toHaveBeenCalledTimes(1);
    expect(fallbacks.map((e) => [e.title, e.reason])).toEqual([['All of Me', 'load'], ['All of Me', 'engine-down'], ['My Tune', 'engine-down']]);
    expect(fallbacks[1]).toEqual(event({ reason: 'engine-down', includeVersion: 'iv1' }));
    expect(lines.slice(1)).toEqual(['[render] All of Me: server (fallback: engine-down)', '[render] My Tune: server (fallback: engine-down)']);
  });

  it('a mirrored hosted score without its Include set: no-include, no notice (the #908 case)', async () => {
    const { renderer, generatePDF, notifyOnce, fallbacks, lines } = await setup({ include: false });
    await renderer.renderChart(tapRequest());
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(notifyOnce).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([event({ reason: 'no-include', includeVersion: 'iv1' })]);
    expect(lines).toEqual(['[render] All of Me: server (fallback: no-include)']);
  });

  it('a mirrored hosted score that names no Include set: no-include without an includeVersion', async () => {
    const { renderer, generatePDF, fallbacks } = await setup({ scores: [mirrored({ includeVersion: undefined })] });
    await renderer.renderChart(tapRequest());
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(fallbacks).toEqual([event({ reason: 'no-include' })]);
  });

  it('a mirrored score with no hosted copy and no Include set goes to the ly_source route as no-include', async () => {
    const { renderer, renderLilypond, fallbacks, lines } = await setup({
      scores: [mirrored({ key: 'drv:f7', fileId: 'f7', chartId: 'nico/not-hosted', text: '% unhosted core', includeVersion: undefined })],
    });
    await renderer.renderChart({ title: 'Not Hosted', chartId: 'nico/not-hosted', concertKey: 'c', instrument: piano });
    expect(renderLilypond).toHaveBeenCalledTimes(1);
    expect(fallbacks).toEqual([event({ title: 'Not Hosted', reason: 'no-include' })]);
    expect(lines).toEqual(['[render] Not Hosted: server (fallback: no-include)']);
  });

  it('a Drive row the mirror lacks: not-mirrored, through the ly_source route', async () => {
    const readCore = vi.fn(async () => '% read from Drive');
    const { renderer, renderLilypond, fallbacks, lines } = await setup();
    await renderer.renderChart(driveRequest({ entry: undefined, drive: { fileId: 'f9', readCore, baseOctave: 0 } }));
    expect(renderLilypond).toHaveBeenCalledWith(expect.objectContaining({ lySource: '% read from Drive' }));
    expect(fallbacks).toEqual([event({ title: 'My Tune', reason: 'not-mirrored' })]);
    expect(lines).toEqual(['[render] My Tune: server (fallback: not-mirrored)']);
  });

  it('a Drive-won row the mirror lacks goes to its hosted twin as not-mirrored', async () => {
    const wonRow = hosted({ song_id: 'drv:f1', ly_file_id: 'f1', chart_sha256: 'sha-1', hosted_twin: { song_id: 'S1', title: 'All of Me' } } as Partial<SongSummary>);
    const { renderer, generatePDF, fallbacks, lines } = await setup({ scores: [], catalog: [wonRow] });
    await renderer.renderChart(tapRequest({ entry: wonRow }));
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect(fallbacks).toEqual([event({ reason: 'not-mirrored' })]);
    expect(lines).toEqual(['[render] All of Me: server (fallback: not-mirrored)']);
  });

  it('a hosted chart with no mirrored score, or a title the catalog does not know: a line, no event', async () => {
    const { renderer, generatePDF, fallbacks, lines } = await setup({ scores: [] });
    await renderer.renderChart(tapRequest());
    await renderer.renderChart(tapRequest({ title: 'Unknown Tune', entry: undefined }));
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expect(fallbacks).toEqual([]);
    expect(lines).toEqual(['[render] All of Me: server (not in your library)', '[render] Unknown Tune: server (not in your library)']);
  });

  it('a compile error with no hosted copy fails here: a line, no event, nothing sent to the server', async () => {
    const { renderer, engine, generatePDF, renderLilypond, fallbacks, lines } = await setup({ scores: [mirrored(), driveScore] });
    engine.compile.mockRejectedValue(engineError('compile', 1));
    await expect(renderer.renderChart(driveRequest())).rejects.toThrow('compile failed');
    expect(generatePDF).not.toHaveBeenCalled();
    expect(renderLilypond).not.toHaveBeenCalled();
    expect(fallbacks).toEqual([]);
    expect(lines).toEqual(['[render] My Tune: failed here (compile, exit 1)']);
  });

  it('off the switch: no line, no event', async () => {
    const { renderer, engine, fallbacks, lines } = await setup({ switchOn: false, include: false });
    engine.compile.mockRejectedValue(engineError('crash'));
    await renderer.renderChart(tapRequest());
    await renderer.renderChart(driveRequest({ drive: { fileId: 'f9', readCore: async () => '% core', baseOctave: 0 } }));
    expect(fallbacks).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('a report that throws never blocks a render', async () => {
    const { deps } = await setup({ include: false });
    const throwing: RenderReport = { fallback: () => { throw new Error('beacon'); }, line: () => { throw new Error('console'); } };
    const renderer = createChartRenderer({ ...deps, report: throwing });
    expect(await renderer.renderChart(tapRequest())).toEqual({ ...GENERATED, engravedHere: false, ownsObjectUrl: false });
    await deps.mirror.putInclude({ includeVersion: 'iv1', files: { 'a.ily': 'A' } });
    expect((await renderer.renderChart(tapRequest())).engravedHere).toBe(true);
  });

  it('the session wiring: console.info for each render, one beacon per (title, reason) across renderers', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const generate = vi.spyOn(realApi, 'generatePDF').mockResolvedValue(GENERATED);
    vi.mocked(trackEngraveFallback).mockClear();
    try {
      const entry = hosted({ title: 'Session Tune', chart_id: 'neonscribe/session-tune' });
      const mirror = new InMemoryScoreMirror();
      await mirror.putScores([mirrored({ chartId: 'neonscribe/session-tune' })]);
      const make = () => createSessionChartRenderer({ mirror, switchOn: () => true, catalog: () => [entry], notifyOnce: vi.fn() });
      const first = make();
      const second = make();
      await first.renderer.renderChart(tapRequest({ title: 'Session Tune', entry }));
      await second.renderer.renderChart(tapRequest({ title: 'Session Tune', entry }));
      expect(generate).toHaveBeenCalledTimes(2);
      expect(info.mock.calls).toEqual([
        ['[render] Session Tune: server (fallback: no-include)'],
        ['[render] Session Tune: server (fallback: no-include)'],
      ]);
      expect(vi.mocked(trackEngraveFallback).mock.calls).toEqual([[event({ title: 'Session Tune', reason: 'no-include', includeVersion: 'iv1' })]]);
      first.dispose();
      second.dispose();
    } finally {
      info.mockRestore();
      generate.mockRestore();
    }
  });
});

describe('releaseOwnedUrl (the ownsObjectUrl split, Task 2.10)', () => {
  it('revokes an engraved URL and the ly_source route\'s blob URL, and leaves a server URL alone', () => {
    const revoke = vi.fn();
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    try {
      releaseOwnedUrl({ url: 'blob:engraved', ownsObjectUrl: true });
      releaseOwnedUrl({ url: 'blob:ly-source', ownsObjectUrl: true });
      releaseOwnedUrl({ url: 'https://s3/x.pdf', ownsObjectUrl: false });
      expect(revoke.mock.calls).toEqual([['blob:engraved'], ['blob:ly-source']]);
    } finally {
      URL.revokeObjectURL = original;
    }
  });

  it('each path marks what it owns: engraved and ly_source blob URLs are owned, a generatePDF URL is not', async () => {
    const { renderer, engine } = await setup({ scores: [mirrored(), mirrored({ key: 'drv:f2', fileId: 'f2', chartId: undefined, includeVersion: undefined })] });
    expect(await renderer.renderChart(tapRequest())).toMatchObject({ engravedHere: true, ownsObjectUrl: true });
    expect(await renderer.renderChart(tapRequest({ title: 'Unknown Tune', entry: undefined })))
      .toMatchObject({ engravedHere: false, ownsObjectUrl: false });
    const lySource = await renderer.renderChart(tapRequest({ title: 'Mine', entry: hosted({ song_id: 'drv:f2', chart_id: undefined, ly_file_id: 'f2' }) }));
    expect(lySource).toMatchObject({ engravedHere: false, ownsObjectUrl: true });
    expect(engine.compile).toHaveBeenCalledTimes(1);
  });
});

describe('mirroredCoreText (a Drive chart\'s first open reads its key from the mirror, Task 2.10)', () => {
  it('on the switch: the mirrored text, undefined for a file the mirror lacks', async () => {
    const { renderer } = await setup();
    expect(await renderer.mirroredCoreText!('f1')).toBe('% all of me core');
    expect(await renderer.mirroredCoreText!('nope')).toBeUndefined();
  });

  it('off the switch the mirror is not read', async () => {
    const { renderer, mirror } = await setup({ switchOn: false });
    const getScore = vi.spyOn(mirror, 'getScore');
    expect(await renderer.mirroredCoreText!('f1')).toBeUndefined();
    expect(getScore).not.toHaveBeenCalled();
  });

  it('the module-level reader answers only through an installed renderer', async () => {
    expect(await mirroredCoreText('f1')).toBeUndefined();
    const { renderer } = await setup();
    installChartRenderer(renderer);
    expect(await mirroredCoreText('f1')).toBe('% all of me core');
  });
});

describe('purgeStaleEngineBuilds', () => {
  it('deletes engine entries of other builds from the service worker cache, keeps the current build', async () => {
    const deleted: string[] = [];
    const keys = [
      { url: 'https://musicforge.org/engine/lilypond/0.1.0/worker.mjs' },
      { url: 'https://musicforge.org/engine/lilypond/0.2.0-mf2/worker.mjs' },
    ];
    const open = vi.fn(async () => ({ keys: async () => keys, delete: async (r: { url: string }) => { deleted.push(r.url); return true; } }));
    vi.stubGlobal('caches', { open });
    await purgeStaleEngineBuilds('0.2.0-mf2');
    expect(open).toHaveBeenCalledWith('musicforge-engine-v1');
    expect(deleted).toEqual(['https://musicforge.org/engine/lilypond/0.1.0/worker.mjs']);
  });

  it('is fail-soft without the Cache API or when it throws', async () => {
    vi.stubGlobal('caches', undefined);
    await expect(purgeStaleEngineBuilds()).resolves.toBeUndefined();
    vi.stubGlobal('caches', { open: async () => { throw new Error('denied'); } });
    await expect(purgeStaleEngineBuilds()).resolves.toBeUndefined();
  });
});
