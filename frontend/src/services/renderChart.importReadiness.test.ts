// The claim behind the import's "ready to open now" line (library onboarding,
// Task 4): once the import's device phase is done, a hosted catalog row of the
// library engraves on this device from the score the import mirrored ahead of
// Drive, while its Drive write has not landed (the Drive listing lacks it).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { CompileInput } from '@/engine/lilypond/lilypondEngineLogic';
import { InMemoryChartStore } from '@/storage/chartStore';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { buildBundleManifest } from '@/utils/bundle';
import { sha256Hex } from '@/utils/bundleHash';
import { importBundleFile, type ImportPhase } from '@/utils/bundleImport';
import { packBundle } from '@/utils/bundleZip';

vi.mock('../firebase', () => ({ auth: { currentUser: null } }));
vi.mock('@/engine/lilypond/measureCrop', () => ({ measureCrop: vi.fn(async () => null) }));
vi.mock('@/components/pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async () => null),
  putCachedPdf: vi.fn(async () => true),
}));
vi.mock('@/utils/pdfLoadTiming', () => ({ beginPdfLoadTiming: vi.fn() }));

import { createChartRenderer, type ChartRendererDeps } from './renderChart';

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const CHART_ID = 'neonscribe/all-of-me';
const CORE = '% all of me core\n';
const INCLUDE = '% include text\n';

/** Eric's library as one release zip: one LilyPond Core and a one-file Include set. */
async function releaseZip(): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(CORE);
  const { manifest } = buildBundleManifest({
    charts: [{ chartId: CHART_ID, title: 'All of Me', format: 'lilypond', sha256: await sha256Hex(bytes) }],
    setlists: [],
    now: '2026-11-06T00:00:00Z',
  });
  const files = unzipSync(await packBundle({ manifest, setlists: {}, charts: { [manifest.charts[0].path]: bytes } }));
  const m = JSON.parse(strFromU8(files['manifest.json']));
  m.release = { ordinal: 2, tag: 'bundle-2', publishedAt: '2026-11-06T00:00:00Z' };
  const inc = new TextEncoder().encode(INCLUDE);
  m.lilypond = { includeVersion: 'inc-2', includes: [{ path: 'includes/Include/a.ily', sha256: await sha256Hex(inc) }] };
  files['manifest.json'] = strToU8(JSON.stringify(m));
  files['includes/Include/a.ily'] = inc;
  return zipSync(files);
}

/** Every Drive save waits on a gate the test opens. */
class GatedDrive extends InMemoryChartStore {
  gates: (() => void)[] = [];
  override async saveImportedChart(...args: Parameters<InMemoryChartStore['saveImportedChart']>) {
    await new Promise<void>((r) => this.gates.push(r));
    return super.saveImportedChart(...args);
  }
}

const hostedRow = { title: 'All of Me', default_key: 'c', song_id: 'S1', chart_id: CHART_ID } as SongSummary;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:engraved');
});

describe('a hosted row engraves from the mirror while its Drive write is pending', () => {
  it('after the device phase, before any Drive save lands', async () => {
    const drive = new GatedDrive();
    const mirror = new InMemoryScoreMirror();
    const phases: [number, number, ImportPhase][] = [];
    const importSetlist = vi.fn(async () => 'sl');
    const run = importBundleFile(await releaseZip(), {
      store: drive,
      importSetlist,
      mirror,
      // On the switch: the catalog hosts the chart, and the import writes it to Drive too.
      hosted: [{ store: 'hosted', form: 'lilypond', title: 'All of Me', chartId: CHART_ID }],
      writeHosted: true,
      onProgress: (d, t, phase) => { phases.push([d, t, phase]); },
    });
    while (drive.gates.length < 1) await flush();

    expect(phases).toEqual([[0, 1, 'device'], [1, 1, 'device']]);
    expect(await drive.listCharts()).toEqual([]);

    const inputs: CompileInput[] = [];
    const engine = {
      load: vi.fn(), dispose: vi.fn(), stats: vi.fn(),
      compile: vi.fn(async (input: CompileInput) => {
        inputs.push(input);
        return { pdf: new TextEncoder().encode('%PDF-engraved'), files: { 'score.pagestarts': new TextEncoder().encode('pages 1\nend\n') }, logs: [], ms: 5 };
      }),
    };
    const generatePDF = vi.fn();
    const renderLilypond = vi.fn();
    const renderer = createChartRenderer({
      api: { generatePDF, renderLilypond } as unknown as ChartRendererDeps['api'],
      engine: () => engine as unknown as ReturnType<ChartRendererDeps['engine']>,
      mirror,
      switchOn: () => true,
      catalog: () => [hostedRow],
      pageStartInclude: async () => '% page start',
      notifyOnce: vi.fn(),
    });

    const result = await renderer.renderChart({ title: 'All of Me', entry: hostedRow, concertKey: 'c', instrument: piano });

    expect(result).toMatchObject({ engravedHere: true, includeVersion: 'inc-2' });
    expect(generatePDF).not.toHaveBeenCalled();
    expect(renderLilypond).not.toHaveBeenCalled();
    const files = Object.values(inputs[0].files ?? {});
    expect(files).toContain(CORE);
    expect(files).toContain(INCLUDE);
    // Still nothing in Drive: the engrave read the mirror alone.
    expect(await drive.listCharts()).toEqual([]);

    drive.gates.splice(0).forEach((open) => open());
    expect(await run).toMatchObject({ added: 1 });
    expect(phases.at(-1)).toEqual([1, 1, 'drive']);
  });
});
