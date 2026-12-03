import { describe, it, expect } from 'vitest';
import { BundleFormatError, buildBundleManifest, planBundleImport, resolveImportedItems, suffixedTitle, verifyBundleHashes, verifyBundleIncludeHashes } from './bundle';
import { holdingOfStoredChart, type Holding } from './chartHolding';
import type { StoredChart } from '@/storage/driveTypes';
import { BUNDLE_FORMAT, type BundleManifest } from './bundleManifest';
import { sha256Hex } from './bundleHash';

const manifest = (charts: BundleManifest['charts']): BundleManifest =>
  ({ format: 'musicforge-bundle/2', exportedAt: 'x', charts, setlists: [] });
const c = (id: string, sha256: string, title = id): BundleManifest['charts'][number] =>
  ({ id, title, format: 'lilypond', path: `charts/${id}.ly`, sha256 });
/** Stored charts as the import sees them: Drive holdings. */
const holdings = (charts: Pick<StoredChart, 'id' | 'title' | 'format' | 'chartId' | 'sha256'>[]): Holding[] =>
  charts.map(holdingOfStoredChart);

describe('planBundleImport', () => {
  it('skip keys on id+hash, not title', () => {
    const held = holdings([{ id: 'd1', title: 'Renamed', format: 'lilypond', chartId: 'eric/a', sha256: 'h1' }]);
    const plan = planBundleImport(manifest([c('eric/a', 'h1', 'All of Me')]), held, new Set(['charts/eric/a.ly']));
    expect(plan.steps).toEqual([{ kind: 'skip', chartId: 'eric/a', driveId: 'd1' }]);
  });
  it('same id, new hash → revise in place', () => {
    const held = holdings([{ id: 'd1', title: 'A', format: 'lilypond', chartId: 'eric/a', sha256: 'old' }]);
    const plan = planBundleImport(manifest([c('eric/a', 'new')]), held, new Set(['charts/eric/a.ly']));
    expect(plan.steps[0]).toMatchObject({ kind: 'revise', driveId: 'd1', sha256: 'new' });
  });
  it('unknown id → add, with a suffixed title when the title is taken', () => {
    const held = holdings([{ id: 'd9', title: 'All of Me', format: 'pdf-upload' }]);
    const plan = planBundleImport(manifest([c('eric/a', 'h', 'All of Me')]), held, new Set(['charts/eric/a.ly']));
    expect(plan.steps[0]).toMatchObject({ kind: 'add', title: 'All of Me (2)' });
  });
  it('a chart the zip advertises but does not carry is not planned', () => {
    const plan = planBundleImport(manifest([c('eric/a', 'h')]), [], new Set());
    expect(plan.steps).toEqual([]);
  });
  it('two added charts with the same title get distinct titles', () => {
    const plan = planBundleImport(
      manifest([c('eric/a', 'h', 'Blue'), c('nico/a', 'h2', 'Blue')]), [],
      new Set(['charts/eric/a.ly', 'charts/nico/a.ly']));
    expect(plan.steps.map((s) => (s.kind === 'add' ? s.title : null))).toEqual(['Blue', 'Blue (2)']);
  });
  it('held id without hash → add with suffixed title', () => {
    // The recipient edited their copy, which dropped its hash: diverged.
    const held = holdings([{ id: 'd1', title: 'All of Me', format: 'lilypond', chartId: 'eric/a' }]);
    const plan = planBundleImport(manifest([c('eric/a', 'h', 'All of Me')]), held, new Set(['charts/eric/a.ly']));
    expect(plan.steps).toEqual([{ kind: 'add', chartId: 'eric/a', path: 'charts/eric/a.ly', title: 'All of Me (2)', format: 'lilypond', sha256: 'h' }]);
  });
  it('held id in another format → add with suffixed title, not revise', () => {
    const held = holdings([{ id: 'd1', title: 'All of Me', format: 'pdf-upload', chartId: 'eric/a', sha256: 'old' }]);
    const plan = planBundleImport(manifest([c('eric/a', 'new', 'All of Me')]), held, new Set(['charts/eric/a.ly']));
    expect(plan.steps[0]).toMatchObject({ kind: 'add', title: 'All of Me (2)', format: 'lilypond' });
  });
  it('a diverged copy beside an untouched import of the same id: the untouched one is skipped or revised', () => {
    const held = holdings([
      { id: 'edited', title: 'A', format: 'lilypond', chartId: 'eric/a' },
      { id: 'clean', title: 'A (2)', format: 'lilypond', chartId: 'eric/a', sha256: 'h1' },
    ]);
    const present = new Set(['charts/eric/a.ly']);
    expect(planBundleImport(manifest([c('eric/a', 'h1')]), held, present).steps).toEqual([{ kind: 'skip', chartId: 'eric/a', driveId: 'clean' }]);
    expect(planBundleImport(manifest([c('eric/a', 'h2')]), held, present).steps[0]).toMatchObject({ kind: 'revise', driveId: 'clean' });
  });
  it('compares hashes case-insensitively', () => {
    const held = holdings([{ id: 'd1', title: 'A', format: 'lilypond', chartId: 'eric/a', sha256: 'ABC' }]);
    const plan = planBundleImport(manifest([c('eric/a', 'abc')]), held, new Set(['charts/eric/a.ly']));
    expect(plan.steps[0].kind).toBe('skip');
  });

  it('a chart the catalog hosts under the same id is a hosted step, even when a Drive copy also exists', () => {
    const manifest: BundleManifest = {
      format: BUNDLE_FORMAT, exportedAt: '2026-10-03T00:00:00Z',
      charts: [{ id: 'neonscribe/all-of-me', title: 'All of Me', format: 'lilypond' as const, path: 'charts/neonscribe/all-of-me.ly', sha256: 'aa' }],
      setlists: [],
    };
    const hosted = { store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'bb' };
    const drive = { store: 'drive' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'aa', fileId: 'f1' };
    expect(planBundleImport(manifest, [drive, hosted], new Set([manifest.charts[0].path])).steps)
      .toEqual([{ kind: 'hosted', chartId: 'neonscribe/all-of-me' }]);
  });

  describe('on the render switch (writeHosted)', () => {
    const hostedManifest: BundleManifest = {
      format: BUNDLE_FORMAT, exportedAt: '2026-10-03T00:00:00Z',
      charts: [{ id: 'neonscribe/all-of-me', title: 'All of Me', format: 'lilypond' as const, path: 'charts/neonscribe/all-of-me.ly', sha256: 'aa' }],
      setlists: [],
    };
    const present = new Set([hostedManifest.charts[0].path]);
    const hosted = { store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'bb' };

    it('planBundleImport: hosted id is a hosted step off the switch', () => {
      expect(planBundleImport(hostedManifest, [hosted], present).steps).toEqual([{ kind: 'hosted', chartId: 'neonscribe/all-of-me' }]);
      expect(planBundleImport(hostedManifest, [hosted], present, { writeHosted: false }).steps).toEqual([{ kind: 'hosted', chartId: 'neonscribe/all-of-me' }]);
    });

    it('hosted id is an add on the switch', () => {
      const plan = planBundleImport(hostedManifest, [hosted], present, { writeHosted: true });
      expect(plan.steps).toEqual([{
        kind: 'add', chartId: 'neonscribe/all-of-me', path: 'charts/neonscribe/all-of-me.ly', title: 'All of Me', format: 'lilypond', sha256: 'aa',
      }]);
    });

    it('hosted id already in Drive with the same hash is a skip on the switch', () => {
      const drive = { store: 'drive' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'aa', fileId: 'f1' };
      expect(planBundleImport(hostedManifest, [drive, hosted], present, { writeHosted: true }).steps)
        .toEqual([{ kind: 'skip', chartId: 'neonscribe/all-of-me', driveId: 'f1' }]);
    });
  });

  it('a hosted holding with a different id does not claim the chart', () => {
    const manifest: BundleManifest = {
      format: BUNDLE_FORMAT, exportedAt: '2026-10-03T00:00:00Z',
      charts: [{ id: 'nico/all-of-me', title: 'All of Me', format: 'barstock' as const, path: 'charts/nico/all-of-me.chart', sha256: 'aa' }],
      setlists: [],
    };
    const hosted = { store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me' };
    const plan = planBundleImport(manifest, [hosted], new Set([manifest.charts[0].path]));
    expect(plan.steps[0].kind).toBe('add');
    // A catalog title does not take a Drive title: the import keeps its own name.
    expect(plan.steps[0]).toMatchObject({ title: 'All of Me' });
  });

  it('only Drive titles take a title: a hosted collision keeps the name, a Drive collision gets " (2)"', () => {
    const manifest: BundleManifest = {
      format: BUNDLE_FORMAT, exportedAt: '2026-10-03T00:00:00Z',
      charts: [
        { id: 'nico/autumn-leaves', title: 'Autumn Leaves', format: 'barstock' as const, path: 'charts/nico/autumn-leaves.chart', sha256: 'aa' },
        { id: 'nico/blue-bossa', title: 'Blue Bossa', format: 'barstock' as const, path: 'charts/nico/blue-bossa.chart', sha256: 'bb' },
      ],
      setlists: [],
    };
    const held: Holding[] = [
      { store: 'hosted', form: 'lilypond', title: 'Autumn Leaves', chartId: 'neonscribe/autumn-leaves' },
      { store: 'drive', form: 'barstock', title: 'Blue Bossa', fileId: 'f9' },
    ];
    const plan = planBundleImport(manifest, held, new Set(manifest.charts.map((ch) => ch.path)));
    expect(plan.steps.map((s) => (s.kind === 'add' ? s.title : s.kind))).toEqual(['Autumn Leaves', 'Blue Bossa (2)']);
  });
});

describe('resolveImportedItems', () => {
  it('rewrites chartId to the recipient drv: id; unknown chartId becomes a missing item', () => {
    const items = [{ songTitle: 'A', chartId: 'eric/a', songID: 'drv:theirs', concertKey: null, octaveOffset: 0, notes: null },
                   { songTitle: 'B', chartId: 'eric/b', concertKey: null, octaveOffset: 0, notes: null }];
    const out = resolveImportedItems(items, new Map([['eric/a', 'd1']]));
    expect(out[0].songID).toBe('drv:d1');
    expect(out[1].songID ?? null).toBeNull();
    expect(out[1].chartId).toBe('eric/b');   // kept so the row can say which chart is missing
  });
  it('strips an unresolvable drv: songID even without a chartId, and never touches a catalog songID', () => {
    const items = [{ songTitle: 'A', songID: 'drv:theirs', concertKey: null, octaveOffset: 0, notes: null },
                   { songTitle: 'Cat', songID: 'song-1', chartId: 'eric/x', concertKey: null, octaveOffset: 0, notes: null }];
    const out = resolveImportedItems(items, new Map());
    expect(out[0]).not.toHaveProperty('songID');
    expect(out[1].songID).toBe('song-1');
    expect(out[1].chartId).toBe('eric/x');
  });
  it('drops the exporter drv: id on an unresolved chartId and leaves catalog items alone', () => {
    const items = [{ songTitle: 'A', chartId: 'eric/a', songID: 'drv:theirs', concertKey: null, octaveOffset: 0, notes: null },
                   { songTitle: 'Cat', songID: 'song-1', concertKey: null, octaveOffset: 0, notes: null }];
    const out = resolveImportedItems(items, new Map());
    expect(out[0]).not.toHaveProperty('songID');
    expect(out[1].songID).toBe('song-1');
  });
});

describe('buildBundleManifest', () => {
  it('lists charts and setlist paths', () => {
    const { manifest: m, setlistPaths } = buildBundleManifest({
      charts: [{ title: 'A', format: 'barstock', chartId: 'nico/a', sha256: 'h' }],
      setlists: [{ title: 'Friday' }, { title: 'Friday' }], now: 'T' });
    expect(m.charts[0].path).toBe('charts/nico/a.barstock');
    expect(setlistPaths).toEqual(['setlists/friday.json', 'setlists/friday-2.json']);
    expect(m.setlists).toEqual([{ path: 'setlists/friday.json', title: 'Friday' }, { path: 'setlists/friday-2.json', title: 'Friday' }]);
    expect(m.exportedAt).toBe('T');
    expect(m.format).toBe('musicforge-bundle/3');
    expect(m.release).toBeUndefined();
  });
  it('refuses two charts with the same canonical id', () => {
    expect(() => buildBundleManifest({
      charts: [{ title: 'A', format: 'barstock', chartId: 'nico/a', sha256: 'h' },
               { title: 'B', format: 'barstock', chartId: 'nico/a', sha256: 'h2' }],
      setlists: [], now: 'T' })).toThrow(BundleFormatError);
  });
});

describe('verifyBundleHashes', () => {
  it('flags mismatched and missing', async () => {
    const bytes = new TextEncoder().encode('x');
    const m = manifest([c('eric/a', await sha256Hex(bytes)), c('eric/b', 'nope'), c('eric/c', 'h')]);
    const r = await verifyBundleHashes(m, { 'charts/eric/a.ly': bytes, 'charts/eric/b.ly': bytes });
    expect(r).toEqual({ ok: false, mismatched: ['charts/eric/b.ly'], missing: ['charts/eric/c.ly'] });
  });
  it('passes when every chart matches', async () => {
    const bytes = new TextEncoder().encode('x');
    const r = await verifyBundleHashes(manifest([c('eric/a', (await sha256Hex(bytes)).toUpperCase())]), { 'charts/eric/a.ly': bytes });
    expect(r).toEqual({ ok: true, mismatched: [], missing: [] });
  });
});

describe('verifyBundleIncludeHashes', () => {
  const inc = (path: string, sha256: string) => ({ path, sha256 });
  it('flags a listed include whose bytes do not hash to the claim, tolerates an absent one', async () => {
    const bytes = new TextEncoder().encode('inc');
    const m = { ...manifest([]), lilypond: { includes: [
      inc('includes/Include/a.ily', (await sha256Hex(bytes)).toUpperCase()),
      inc('includes/Include/b.ily', 'nope'),
      inc('includes/Include/c.ily', 'h'),
    ] } };
    const r = await verifyBundleIncludeHashes(m, { 'includes/Include/a.ily': bytes, 'includes/Include/b.ily': bytes });
    expect(r).toEqual({ mismatched: ['includes/Include/b.ily'], missing: ['includes/Include/c.ily'] });
  });
});

describe('suffixedTitle', () => {
  it('skips every title already taken, case-insensitively', () => {
    expect(suffixedTitle('All of Me', new Set(['all of me', 'all of me (2)']))).toBe('All of Me (3)');
    expect(suffixedTitle('Free', new Set())).toBe('Free');
  });
});
