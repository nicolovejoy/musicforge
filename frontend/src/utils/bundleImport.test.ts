import { describe, it, expect, vi } from 'vitest';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredFormat } from '@/storage/driveTypes';
import { buildBundleManifest, BundleFormatError } from './bundle';
import { packBundle } from './bundleZip';
import { sha256Hex } from './bundleHash';
import { bundleImportSummary, DEVICE_FILL_CHUNK, importBundleFile, IMPORT_WRITE_CONCURRENCY } from './bundleImport';
import type { ImportedSetlistItem } from './setlistInterchange';
import { strToU8, zipSync, strFromU8, unzipSync } from 'fflate';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { takeMirrorWrites } from '@/storage/mirrorWrites';

interface ChartIn { chartId: string; title: string; format: StoredFormat; text: string }

function setlistJson(name: string, songs: { title: string; chartId?: string; songID?: string }[]): string {
  return JSON.stringify({ format: 'musicforge-setlist', version: 3, name, exportedAt: '2026-10-03T00:00:00Z', songs });
}

async function makeZip(charts: ChartIn[], setlists: { title: string; json: string }[]): Promise<Uint8Array> {
  const withHash = await Promise.all(charts.map(async (c) => {
    const bytes = new TextEncoder().encode(c.text);
    return { ...c, bytes, id: c.chartId, sha256: await sha256Hex(bytes) };
  }));
  const { manifest, setlistPaths } = buildBundleManifest({ charts: withHash, setlists, now: '2026-10-03T00:00:00Z' });
  const chartFiles: Record<string, Uint8Array> = {};
  manifest.charts.forEach((m, i) => { chartFiles[m.path] = withHash[i].bytes; });
  const setlistFiles: Record<string, string> = {};
  setlistPaths.forEach((p, i) => { setlistFiles[p] = setlists[i].json; });
  return packBundle({ manifest, setlists: setlistFiles, charts: chartFiles });
}

const BLUE: ChartIn = { chartId: 'nico/blue-bossa', title: 'Blue Bossa', format: 'barstock', text: 'Title: Blue Bossa\n| Cm7 |' };
const AUTUMN: ChartIn = { chartId: 'nico/autumn-leaves', title: 'Autumn Leaves', format: 'barstock', text: 'Title: Autumn Leaves\n| Am7 |' };
const FRIDAY = setlistJson('Friday', [
  { title: 'Blue Bossa', chartId: 'nico/blue-bossa', songID: 'drv:exporter-1' },
  { title: 'Autumn Leaves', chartId: 'nico/autumn-leaves', songID: 'drv:exporter-2' },
]);

function recorder() {
  const created: { name: string; items: ImportedSetlistItem[] }[] = [];
  const importSetlist = vi.fn(async (name: string, items: ImportedSetlistItem[]) => {
    created.push({ name, items });
    return `sl-${created.length}`;
  });
  return { created, importSetlist };
}

describe('bundleImportSummary', () => {
  it('counts every chart the bundle carried, then the updated and already-held ones', () => {
    expect(bundleImportSummary({ added: 2, revised: 1, skipped: 3 })).toBe('Imported 6 charts (1 updated, 3 already there).');
    expect(bundleImportSummary({ added: 1, revised: 0, skipped: 0 })).toBe('Imported 1 chart (0 updated, 0 already there).');
  });
  it('names the charts a setlist wants that the bundle did not carry', () => {
    expect(bundleImportSummary({ added: 1, revised: 0, skipped: 0, missing: ['eric/ghost'] }))
      .toBe('Imported 1 chart (0 updated, 0 already there). 1 chart in the setlist is not in the bundle: eric/ghost.');
    expect(bundleImportSummary({ added: 0, revised: 0, skipped: 0, missing: ['eric/a', 'eric/b'] }))
      .toBe('Imported 0 charts (0 updated, 0 already there). 2 charts in the setlist are not in the bundle: eric/a, eric/b.');
  });
});

describe('importBundleFile', () => {
  it('fresh import: adds both charts and creates the setlist with items resolved to drv: ids', async () => {
    const store = new InMemoryChartStore();
    const { created, importSetlist } = recorder();
    const zip = await makeZip([BLUE, AUTUMN], [{ title: 'Friday', json: FRIDAY }]);

    const result = await importBundleFile(zip, { store, importSetlist });

    expect(result).toEqual({ added: 2, revised: 0, skipped: 0, setlistIds: ['sl-1'], setlistsKept: [], missing: [] });
    const held = await store.listCharts();
    expect(held.map((c) => c.chartId).sort()).toEqual(['nico/autumn-leaves', 'nico/blue-bossa']);
    const idOf = (cid: string) => held.find((c) => c.chartId === cid)!.id;
    expect(created[0].name).toBe('Friday');
    expect(created[0].items.map((i) => i.songID)).toEqual([`drv:${idOf('nico/blue-bossa')}`, `drv:${idOf('nico/autumn-leaves')}`]);
  });

  it('a chart the catalog hosts is skipped, its setlist item resolves to the hosted chart, and it is not missing', async () => {
    const ALL_OF_ME: ChartIn = { chartId: 'neonscribe/all-of-me', title: 'All of Me', format: 'lilypond', text: 'songID = "s1"\nrefrainKey = c\n' };
    const zip = await makeZip([ALL_OF_ME, BLUE], [{ title: 'Friday', json: setlistJson('Friday', [
      { title: 'All of Me', chartId: 'neonscribe/all-of-me', songID: 'drv:exporter-9' },
      { title: 'Blue Bossa', chartId: 'nico/blue-bossa', songID: 'drv:exporter-1' },
    ]) }]);
    const store = new InMemoryChartStore();
    const { created, importSetlist } = recorder();
    const hosted = [{ store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'zz' }];

    const result = await importBundleFile(zip, { store, importSetlist, hosted });

    expect(result).toMatchObject({ added: 1, revised: 0, skipped: 1, missing: [] });
    expect((await store.listCharts()).map((c) => c.title)).toEqual(['Blue Bossa']);
    // The exporter's drv: songID is dropped; chartId stays, which is what resolves to the hosted entry.
    expect(created[0].items[0]).toMatchObject({ songTitle: 'All of Me', chartId: 'neonscribe/all-of-me' });
    expect(created[0].items[0].songID).toBeUndefined();
    expect(created[0].items[1].songID).toMatch(/^drv:/);
  });

  it('a setlist item naming a hosted chart the zip does not carry is held, not missing', async () => {
    const zip = await makeZip([], [{ title: 'Friday', json: setlistJson('Friday', [
      { title: 'All of Me', chartId: 'neonscribe/all-of-me', songID: 'drv:exporter-9' },
    ]) }]);
    const store = new InMemoryChartStore();
    const saveSpy = vi.spyOn(store, 'saveImportedChart');
    const updateSpy = vi.spyOn(store, 'updateImportedChart');
    const { created, importSetlist } = recorder();
    const hosted = [{ store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'zz' }];

    const result = await importBundleFile(zip, { store, importSetlist, hosted });

    expect(result).toMatchObject({ added: 0, revised: 0, skipped: 0, missing: [] });
    expect(created[0].items[0]).toMatchObject({ songTitle: 'All of Me', chartId: 'neonscribe/all-of-me' });
    expect(created[0].items[0].songID).toBeUndefined();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('a different hosted chart id does not mask a genuinely missing item', async () => {
    const zip = await makeZip([], [{ title: 'Friday', json: setlistJson('Friday', [
      { title: 'All of Me', chartId: 'neonscribe/all-of-me', songID: 'drv:exporter-9' },
      { title: 'Blue Bossa', chartId: 'nico/blue-bossa', songID: 'drv:exporter-1' },
    ]) }]);
    const { importSetlist } = recorder();
    const hosted = [{ store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me' }];

    const result = await importBundleFile(zip, { store: new InMemoryChartStore(), importSetlist, hosted });

    expect(result.missing).toEqual(['nico/blue-bossa']);
  });

  it('re-importing the same zip skips both charts and still creates a second setlist', async () => {
    const store = new InMemoryChartStore();
    const { created, importSetlist } = recorder();
    const zip = await makeZip([BLUE, AUTUMN], [{ title: 'Friday', json: FRIDAY }]);
    await importBundleFile(zip, { store, importSetlist });

    const again = await importBundleFile(zip, { store, importSetlist });

    expect(again).toEqual({ added: 0, revised: 0, skipped: 2, setlistIds: ['sl-2'], setlistsKept: [], missing: [] });
    expect(await store.listCharts()).toHaveLength(2);
    expect(created[1].items.map((i) => i.songID)).toEqual(created[0].items.map((i) => i.songID));
  });

  it('a new revision of a held chart revises the same Drive file and keeps the recipient title', async () => {
    const store = new InMemoryChartStore();
    const { importSetlist } = recorder();
    await importBundleFile(await makeZip([BLUE], []), { store, importSetlist });
    const [before] = await store.listCharts();

    const result = await importBundleFile(
      await makeZip([{ ...BLUE, title: 'Blue Bossa (new)', text: 'Title: Blue Bossa\n| Cm7 | Fm7 |' }], []),
      { store, importSetlist },
    );

    expect(result).toMatchObject({ added: 0, revised: 1, skipped: 0, setlistIds: [] });
    const after = await store.listCharts();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before.id, title: 'Blue Bossa', chartId: 'nico/blue-bossa' });
    expect(await store.getChartText(before.id)).toContain('Fm7');
    expect(importSetlist).not.toHaveBeenCalled();
  });

  it('a setlist naming a chart the zip lacks lists it as missing and the item has no songID', async () => {
    const store = new InMemoryChartStore();
    const { created, importSetlist } = recorder();
    const json = setlistJson('Gig', [
      { title: 'Blue Bossa', chartId: 'nico/blue-bossa', songID: 'drv:x1' },
      { title: 'Ghost', chartId: 'eric/ghost', songID: 'drv:x2' },
    ]);

    const result = await importBundleFile(await makeZip([BLUE], [{ title: 'Gig', json }]), { store, importSetlist });

    expect(result.missing).toEqual(['eric/ghost']);
    const ghost = created[0].items[1];
    expect(ghost).not.toHaveProperty('songID');
    expect(ghost.chartId).toBe('eric/ghost');
    expect(created[0].items[0].songID).toMatch(/^drv:mem-/);
  });

  it('a setlist naming a chart the recipient already holds but the zip lacks resolves to the held copy', async () => {
    const store = new InMemoryChartStore();
    const autumnBytes = new TextEncoder().encode(AUTUMN.text);
    const heldAutumn = await store.saveImportedChart({
      title: 'Autumn Leaves', format: 'barstock', bytes: autumnBytes,
      identity: { chartId: AUTUMN.chartId, sha256: await sha256Hex(autumnBytes) },
    });
    const { created, importSetlist } = recorder();

    const result = await importBundleFile(await makeZip([BLUE], [{ title: 'Friday', json: FRIDAY }]), { store, importSetlist });

    expect(result.missing).toEqual([]);
    expect(result.added).toBe(1);
    expect(created[0].items[1].songID).toBe(`drv:${heldAutumn.id}`);
    expect(created[0].items[1].chartId).toBe(AUTUMN.chartId);
  });

  it('refuses a zip whose chart bytes do not match the manifest hash, writing nothing', async () => {
    const store = new InMemoryChartStore();
    const { importSetlist } = recorder();
    const good = await makeZip([BLUE], []);
    const entries = unzipSync(good);
    const tampered = zipSync({ ...entries, 'charts/nico/blue-bossa.barstock': strToU8('tampered') });
    expect(strFromU8(entries['manifest.json'])).toContain('blue-bossa');

    await expect(importBundleFile(tampered, { store, importSetlist })).rejects.toBeInstanceOf(BundleFormatError);
    expect(await store.listCharts()).toHaveLength(0);
  });
});

describe('importBundleFile release rule and progress', () => {
  async function zipWithRelease(ordinal: number | null): Promise<Uint8Array> {
    const files = unzipSync(await makeZip([BLUE, AUTUMN], [{ title: 'Friday', json: FRIDAY }]));
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    if (ordinal !== null) manifest.release = { ordinal, tag: `r${ordinal}`, publishedAt: '2026-11-01T00:00:00Z' };
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    return zipSync(files);
  }

  it('an older release is refused before any write', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    const err = await importBundleFile(await zipWithRelease(3), { store, importSetlist, mirror, heldRelease: 5 }).catch((e) => e);
    expect(err).toBeInstanceOf(BundleFormatError);
    expect(err.message).toMatch(/older/);
    expect(await store.listCharts()).toEqual([]);
    expect(await mirror.listHeads()).toEqual([]);
    expect(await mirror.getInclude('inc-v1')).toBeUndefined();
    expect(importSetlist).not.toHaveBeenCalled();
  });

  it('the same or a newer release is accepted', async () => {
    const { importSetlist } = recorder();
    await expect(importBundleFile(await zipWithRelease(5), { store: new InMemoryChartStore(), importSetlist, heldRelease: 5 })).resolves.toMatchObject({ added: 2 });
    await expect(importBundleFile(await zipWithRelease(6), { store: new InMemoryChartStore(), importSetlist, heldRelease: 5 })).resolves.toMatchObject({ added: 2 });
  });

  it('a bundle without release (format 2, user export) is never refused for ordering', async () => {
    const { importSetlist } = recorder();
    await expect(importBundleFile(await zipWithRelease(null), { store: new InMemoryChartStore(), importSetlist, heldRelease: 99 })).resolves.toMatchObject({ added: 2 });
  });

  it('the result carries the manifest release, and none for a user export', async () => {
    const { importSetlist } = recorder();
    expect((await importBundleFile(await zipWithRelease(6), { store: new InMemoryChartStore(), importSetlist })).release)
      .toEqual({ ordinal: 6, tag: 'r6', publishedAt: '2026-11-01T00:00:00Z' });
    expect((await importBundleFile(await zipWithRelease(null), { store: new InMemoryChartStore(), importSetlist })).release).toBeUndefined();
  });

  it('a zip that is not the expected release writes nothing', async () => {
    for (const ordinal of [7, null]) {
      const store = new InMemoryChartStore();
      const mirror = new InMemoryScoreMirror();
      const { importSetlist } = recorder();
      const err = await importBundleFile(await zipWithRelease(ordinal), { store, importSetlist, mirror, expectedReleaseTag: 'r6' }).catch((e) => e);
      expect(err).toBeInstanceOf(BundleFormatError);
      expect(err.message).toBe('That file is not the r6 release.');
      expect(await store.listCharts()).toEqual([]);
      expect(await mirror.listHeads()).toEqual([]);
      expect(await mirror.getInclude('inc-v1')).toBeUndefined();
      expect(importSetlist).not.toHaveBeenCalled();
    }
    const { importSetlist } = recorder();
    await expect(importBundleFile(await zipWithRelease(6), { store: new InMemoryChartStore(), importSetlist, expectedReleaseTag: 'r6' }))
      .resolves.toMatchObject({ added: 2 });
  });

  it('a release import keeps an owned setlist with the same name', async () => {
    const { importSetlist } = recorder();
    const result = await importBundleFile(await zipWithRelease(6), {
      store: new InMemoryChartStore(), importSetlist, ownedSetlistNames: ['  FRIDAY '],
    });
    expect(importSetlist).not.toHaveBeenCalled();
    expect(result).toMatchObject({ added: 2, setlistIds: [], setlistsKept: ['Friday'], missing: [] });
  });

  it('a user bundle still creates a same-named setlist', async () => {
    const { importSetlist } = recorder();
    const result = await importBundleFile(await zipWithRelease(null), {
      store: new InMemoryChartStore(), importSetlist, ownedSetlistNames: ['Friday'],
    });
    expect(importSetlist).toHaveBeenCalledWith('Friday', expect.any(Array));
    expect(result).toMatchObject({ setlistIds: ['sl-1'], setlistsKept: [] });
  });

  it('a null or absent heldRelease never refuses', async () => {
    const { importSetlist } = recorder();
    await expect(importBundleFile(await zipWithRelease(1), { store: new InMemoryChartStore(), importSetlist, heldRelease: null })).resolves.toMatchObject({ added: 2 });
  });

  it('onProgress is called once per step with done/total', async () => {
    const ALL_OF_ME: ChartIn = { chartId: 'neonscribe/all-of-me', title: 'All of Me', format: 'lilypond', text: 'songID = "s1"\n' };
    const zip = await makeZip([ALL_OF_ME, BLUE, AUTUMN], [{ title: 'Friday', json: FRIDAY }]);
    const hosted = [{ store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me' }];
    const calls: [number, number][] = [];
    const { importSetlist } = recorder();
    await importBundleFile(zip, { store: new InMemoryChartStore(), importSetlist, hosted, onProgress: (d, t) => calls.push([d, t]) });
    expect(calls).toEqual([[1, 3], [2, 3], [3, 3]]);
  });

  it('writeHosted writes a hosted chart to Drive instead of skipping it', async () => {
    const ALL_OF_ME: ChartIn = { chartId: 'neonscribe/all-of-me', title: 'All of Me', format: 'lilypond', text: 'songID = "s1"\n' };
    const zip = await makeZip([ALL_OF_ME], []);
    const hosted = [{ store: 'hosted' as const, form: 'lilypond' as const, title: 'All of Me', chartId: 'neonscribe/all-of-me' }];
    const store = new InMemoryChartStore();
    const { importSetlist } = recorder();
    const result = await importBundleFile(zip, { store, importSetlist, hosted, writeHosted: true });
    expect(result).toMatchObject({ added: 1, skipped: 0 });
    expect((await store.listCharts()).map((c) => c.chartId)).toEqual(['neonscribe/all-of-me']);
  });
});

describe('importBundleFile mirror', () => {
  it('notes every mirror key it writes, for the stamp pass (#916): an add, and a skipped chart it refreshes', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    await importBundleFile(await makeZip([BLUE, AUTUMN], []), { store, importSetlist: recorder().importSetlist, mirror });
    const keys = (await store.listCharts()).map((c) => `drv:${c.id}`).sort();
    expect(keys).toHaveLength(2);
    expect([...new Set(takeMirrorWrites(mirror))].sort()).toEqual(keys);
    // The same bundle again: both charts are skipped and their mirrored copies refreshed.
    await importBundleFile(await makeZip([BLUE, AUTUMN], []), { store, importSetlist: recorder().importSetlist, mirror });
    expect([...new Set(takeMirrorWrites(mirror))].sort()).toEqual(keys);
  });

  const INC_A = 'a-include-text';
  const INC_B = 'b-include-text';

  /** A makeZip bundle re-zipped with a release, a base octave on the first chart and an Include set. */
  async function zipWithIncludes(opts: { badHash?: boolean; omit?: string } = {}): Promise<Uint8Array> {
    const files = unzipSync(await makeZip([BLUE, AUTUMN], [{ title: 'Friday', json: FRIDAY }]));
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    manifest.release = { ordinal: 7, tag: 'r7', publishedAt: '2026-11-01T00:00:00Z' };
    manifest.charts[0].baseOctave = 1;
    const a = new TextEncoder().encode(INC_A);
    const b = new TextEncoder().encode(INC_B);
    manifest.lilypond = { includeVersion: 'inc-v1', includes: [
      { path: 'includes/Include/a.ily', sha256: opts.badHash ? 'deadbeef' : await sha256Hex(a) },
      { path: 'includes/Include/sub/b.ily', sha256: await sha256Hex(b) },
    ] };
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    if (opts.omit !== 'a') files['includes/Include/a.ily'] = a;
    if (opts.omit !== 'b') files['includes/Include/sub/b.ily'] = b;
    return zipSync(files);
  }

  it('reports the Include set version it mirrored, and none when the bundle declares none', async () => {
    const withSet = await importBundleFile(await zipWithIncludes(), { store: new InMemoryChartStore(), importSetlist: recorder().importSetlist, mirror: new InMemoryScoreMirror() });
    expect(withSet.includeVersion).toBe('inc-v1');
    const none = await importBundleFile(await makeZip([BLUE], []), { store: new InMemoryChartStore(), importSetlist: recorder().importSetlist, mirror: new InMemoryScoreMirror() });
    expect(none.includeVersion).toBeUndefined();
  });

  it('importBundleFile writes each added and revised chart to the mirror with its sha256 as version', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    await importBundleFile(await zipWithIncludes(), { store, importSetlist, mirror });
    const held = await store.listCharts();
    const blue = held.find((c) => c.chartId === 'nico/blue-bossa')!;
    const autumn = held.find((c) => c.chartId === 'nico/autumn-leaves')!;
    const blueScore = await mirror.getScore(`drv:${blue.id}`);
    expect(blueScore).toMatchObject({
      key: `drv:${blue.id}`, chartId: 'nico/blue-bossa', fileId: blue.id, form: 'barstock',
      version: await sha256Hex(new TextEncoder().encode(BLUE.text)), text: BLUE.text, baseOctave: 1, release: 7, updatedAt: blue.updatedAt,
    });
    // A BarStock score engraves against no Include set.
    expect(blueScore!.includeVersion).toBeUndefined();
    expect((await mirror.getScore(`drv:${autumn.id}`))!.baseOctave).toBeUndefined();

    // A revise: the held copy gets new bytes and the mirror follows.
    const next = await makeZip([{ ...BLUE, text: 'Title: Blue Bossa\n| Dm7 |' }], []);
    await importBundleFile(next, { store, importSetlist, mirror });
    expect(await mirror.getScore(`drv:${blue.id}`)).toMatchObject({ text: 'Title: Blue Bossa\n| Dm7 |', fileId: blue.id });
  });

  const LILY: ChartIn = { chartId: 'eric/all-of-me', title: 'All of Me', format: 'lilypond', text: 'songID = "s1"\n' };
  const SCAN: ChartIn = { chartId: 'nico/scan', title: 'Scan', format: 'pdf-upload', text: '%PDF-1.4 fake' };

  /** A bundle of LILY (and optionally SCAN) with a release, a base octave on LILY and an includeVersion. */
  async function lilyZip(opts: { release: number; baseOctave: number; includeVersion: string; scan?: boolean }): Promise<Uint8Array> {
    const files = unzipSync(await makeZip(opts.scan ? [LILY, SCAN] : [LILY], []));
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    manifest.release = { ordinal: opts.release, tag: `r${opts.release}`, publishedAt: '2026-11-01T00:00:00Z' };
    manifest.charts[0].baseOctave = opts.baseOctave;
    manifest.lilypond = { includeVersion: opts.includeVersion };
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    return zipSync(files);
  }

  it('a LilyPond score is mirrored with the manifest includeVersion', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    await importBundleFile(await lilyZip({ release: 3, baseOctave: -1, includeVersion: 'inc-3' }), { store, importSetlist, mirror });
    const [lily] = await mirror.findByChartId('eric/all-of-me');
    expect(lily).toMatchObject({ form: 'lilypond', includeVersion: 'inc-3', baseOctave: -1, release: 3 });
  });

  it('a skipped chart (same bytes in Drive) refreshes baseOctave, release and includeVersion on its mirrored copy', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    await importBundleFile(await lilyZip({ release: 3, baseOctave: -1, includeVersion: 'inc-3' }), { store, importSetlist, mirror });
    const getText = vi.spyOn(store, 'getChartText');
    const result = await importBundleFile(await lilyZip({ release: 4, baseOctave: 1, includeVersion: 'inc-4' }), { store, importSetlist, mirror });
    expect(result).toMatchObject({ added: 0, revised: 0, skipped: 1 });
    expect(getText).not.toHaveBeenCalled();
    const copies = await mirror.findByChartId('eric/all-of-me');
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ text: LILY.text, baseOctave: 1, release: 4, includeVersion: 'inc-4' });
  });

  it('a skipped chart with no mirrored copy is written to the mirror from the bundle bytes (first switch-on, mid fill)', async () => {
    const store = new InMemoryChartStore();
    const { importSetlist } = recorder();
    await importBundleFile(await lilyZip({ release: 3, baseOctave: -1, includeVersion: 'inc-3' }), { store, importSetlist });
    const [held] = await store.listCharts();
    const mirror = new InMemoryScoreMirror();
    const getText = vi.spyOn(store, 'getChartText');
    await importBundleFile(await lilyZip({ release: 4, baseOctave: 1, includeVersion: 'inc-4' }), { store, importSetlist, mirror });
    expect(getText).not.toHaveBeenCalled();
    expect(await mirror.getScore(`drv:${held.id}`)).toEqual({
      key: `drv:${held.id}`, chartId: 'eric/all-of-me', fileId: held.id, form: 'lilypond',
      version: await sha256Hex(new TextEncoder().encode(LILY.text)), updatedAt: held.updatedAt, text: LILY.text,
      baseOctave: 1, release: 4, includeVersion: 'inc-4',
    });
  });

  it('an uploaded PDF in a bundle never reaches the mirror', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    const result = await importBundleFile(await lilyZip({ release: 3, baseOctave: 0, includeVersion: 'inc-3', scan: true }), { store, importSetlist, mirror });
    expect(result.added).toBe(2);
    expect(await mirror.findByChartId('nico/scan')).toEqual([]);
    expect((await mirror.listHeads()).map((h) => h.key)).toHaveLength(1);
  });

  it("importBundleFile stores the bundle's Include set under its includeVersion", async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    await importBundleFile(await zipWithIncludes(), { store, importSetlist, mirror });
    expect(await mirror.getInclude('inc-v1')).toEqual({
      includeVersion: 'inc-v1', release: 7, files: { 'Include/a.ily': INC_A, 'Include/sub/b.ily': INC_B },
    });
  });

  it('a listed include missing from the zip stores no Include set', async () => {
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    await importBundleFile(await zipWithIncludes({ omit: 'b' }), { store: new InMemoryChartStore(), importSetlist, mirror });
    expect(await mirror.getInclude('inc-v1')).toBeUndefined();
  });

  it('an include whose bytes do not hash to the manifest fails the import before anything is written', async () => {
    const store = new InMemoryChartStore();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    await expect(importBundleFile(await zipWithIncludes({ badHash: true }), { store, importSetlist, mirror }))
      .rejects.toThrow(/damaged/);
    expect(await store.listCharts()).toEqual([]);
    expect(await mirror.listHeads()).toEqual([]);
  });

  it('no mirror dep: import behaves as today', async () => {
    const store = new InMemoryChartStore();
    const { importSetlist } = recorder();
    const result = await importBundleFile(await zipWithIncludes(), { store, importSetlist });
    expect(result).toMatchObject({ added: 2, revised: 0, skipped: 0 });
  });

  it('a mirror that throws does not fail the import', async () => {
    const mirror = new InMemoryScoreMirror();
    vi.spyOn(mirror, 'putScores').mockRejectedValue(new Error('idb'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { importSetlist } = recorder();
    const result = await importBundleFile(await zipWithIncludes(), { store: new InMemoryChartStore(), importSetlist, mirror });
    expect(result.added).toBe(2);
  });
});

describe('importBundleFile: one listing, a few writes at a time', () => {
  const song = (i: number): ChartIn => ({ chartId: `nico/song-${i}`, title: `Song ${i}`, format: 'barstock', text: `Title: Song ${i}\n| C${i} |` });
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  /** Every save waits on a gate the test opens, counting the saves in flight. */
  class GatedStore extends InMemoryChartStore {
    gates: (() => void)[] = [];
    calls = 0;
    inFlight = 0;
    maxInFlight = 0;
    failOn?: number;
    override async saveImportedChart(...args: Parameters<InMemoryChartStore['saveImportedChart']>) {
      const n = ++this.calls;
      this.inFlight++;
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
      await new Promise<void>((r) => this.gates.push(r));
      this.inFlight--;
      if (n === this.failOn) throw new Error('drive down');
      return super.saveImportedChart(...args);
    }
  }

  it('lists once and hands that listing to every save and update', async () => {
    const store = new InMemoryChartStore();
    const blueBytes = new TextEncoder().encode(BLUE.text);
    await store.saveImportedChart({ title: BLUE.title, format: 'barstock', bytes: blueBytes, identity: { chartId: BLUE.chartId, sha256: 'old' } });
    const listSpy = vi.spyOn(store, 'listCharts');
    const saveSpy = vi.spyOn(store, 'saveImportedChart');
    const updateSpy = vi.spyOn(store, 'updateImportedChart');
    const { importSetlist } = recorder();

    const result = await importBundleFile(await makeZip([BLUE, song(1), song(2), song(3), song(4)], []), { store, importSetlist });

    expect(result).toMatchObject({ added: 4, revised: 1, skipped: 0 });
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledTimes(4);
    expect(updateSpy).toHaveBeenCalledTimes(1);
    const listed = updateSpy.mock.calls[0][2]?.listed;
    expect(Array.isArray(listed)).toBe(true);
    for (const call of saveSpy.mock.calls) expect(call[1]?.listed).toBe(listed);
    // The working listing ends up holding every chart the import wrote.
    expect(listed!.map((c) => c.title).sort()).toEqual(['Blue Bossa', 'Song 1', 'Song 2', 'Song 3', 'Song 4']);
  });

  it('keeps at most IMPORT_WRITE_CONCURRENCY saves in flight and reports progress 1..total in order', async () => {
    const store = new GatedStore();
    const progress: [number, number][] = [];
    const { importSetlist } = recorder();
    let finished = false;
    const run = importBundleFile(await makeZip(Array.from({ length: 10 }, (_, i) => song(i)), []), {
      store, importSetlist, onProgress: (d, t) => progress.push([d, t]),
    }).finally(() => { finished = true; });
    while (!finished) {
      await flush();
      store.gates.shift()?.();
    }
    expect(await run).toMatchObject({ added: 10 });
    expect(IMPORT_WRITE_CONCURRENCY).toBe(4);
    expect(store.maxInFlight).toBe(4);
    expect(progress).toEqual(Array.from({ length: 10 }, (_, i) => [i + 1, 10]));
    expect(await store.listCharts()).toHaveLength(10);
  });

  it('a title used twice in one bundle writes both, the second suffixed by the plan, with every write in flight at once', async () => {
    const store = new GatedStore();
    const { importSetlist } = recorder();
    const twin: ChartIn = { chartId: 'eric/blue-bossa', title: ' blue bossa', format: 'barstock', text: 'Title: Blue Bossa\n| Dm7 |' };
    let finished = false;
    const run = importBundleFile(await makeZip([BLUE, twin], []), { store, importSetlist }).finally(() => { finished = true; });
    while (store.gates.length < 2) await flush();
    for (const open of store.gates.splice(0)) open();
    await run;
    expect(finished).toBe(true);
    expect((await store.listCharts()).map((c) => c.title).sort()).toEqual([' blue bossa (2)', 'Blue Bossa']);
  });

  it('a failed write starts no new step, rethrows, and leaves the finished writes in place', async () => {
    const store = new GatedStore();
    store.failOn = 2;
    const { importSetlist } = recorder();
    const run = importBundleFile(await makeZip(Array.from({ length: 8 }, (_, i) => song(i)), [{ title: 'Friday', json: FRIDAY }]), { store, importSetlist })
      .catch((e) => e);
    while (store.gates.length < 4) await flush();
    // The second save fails first; then the other three in flight finish.
    store.gates.splice(1, 1)[0]();
    await flush();
    for (const open of store.gates.splice(0)) open();

    const err = await run;
    expect(err).toEqual(new Error('drive down'));
    expect(store.calls).toBe(4);
    expect((await store.listCharts()).map((c) => c.title).sort()).toEqual(['Song 0', 'Song 2', 'Song 3']);
    expect(importSetlist).not.toHaveBeenCalled();
  });
});

describe('importBundleFile: the mirror fills before Drive', () => {
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  const LILY: ChartIn = { chartId: 'eric/all-of-me', title: 'All of Me', format: 'lilypond', text: 'songID = "s1"\n' };
  const SCAN: ChartIn = { chartId: 'nico/scan', title: 'Scan', format: 'pdf-upload', text: '%PDF-1.4 fake' };
  const song = (i: number): ChartIn => ({ chartId: `nico/song-${i}`, title: `Song ${i}`, format: 'barstock', text: `Title: Song ${i}\n| C${i} |` });
  const INC = 'include-text';

  /** Every Drive write (save and update) waits on a gate the test opens; a write for `failTitle` then fails. */
  class GateAll extends InMemoryChartStore {
    gates: (() => void)[] = [];
    failTitle?: string;
    reservedIds: string[] = [];
    override async reserveIds(count: number) {
      const ids = await super.reserveIds(count);
      this.reservedIds.push(...ids);
      return ids;
    }
    override async saveImportedChart(...args: Parameters<InMemoryChartStore['saveImportedChart']>) {
      await new Promise<void>((r) => this.gates.push(r));
      if (args[0].title === this.failTitle) throw new Error('drive down');
      return super.saveImportedChart(...args);
    }
    override async updateImportedChart(...args: Parameters<InMemoryChartStore['updateImportedChart']>) {
      await new Promise<void>((r) => this.gates.push(r));
      return super.updateImportedChart(...args);
    }
  }

  /** makeZip with a release and a one-file Include set. */
  async function zipOf(charts: ChartIn[]): Promise<Uint8Array> {
    const files = unzipSync(await makeZip(charts, []));
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    manifest.release = { ordinal: 5, tag: 'r5', publishedAt: '2026-11-06T00:00:00Z' };
    const inc = new TextEncoder().encode(INC);
    manifest.lilypond = { includeVersion: 'inc-5', includes: [{ path: 'includes/Include/a.ily', sha256: await sha256Hex(inc) }] };
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    files['includes/Include/a.ily'] = inc;
    return zipSync(files);
  }

  it('holds every score under its final key, and the Include set, before any Drive write resolves', async () => {
    // A held copy of BLUE with other bytes: this import revises it.
    const blueOld = {
      id: 'held-blue', title: BLUE.title, format: 'barstock' as const, chartId: BLUE.chartId, sha256: 'old',
      content: 'Title: Blue Bossa\n| old |', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
    };
    const store = new GateAll({ charts: [blueOld] });
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    let finished = false;
    const run = importBundleFile(await zipOf([LILY, BLUE, AUTUMN, SCAN]), { store, importSetlist, mirror })
      .finally(() => { finished = true; });
    while (store.gates.length < 4) await flush();
    expect(finished).toBe(false);

    // Three adds (pdf-upload included) took ids issued in advance.
    expect(store.reservedIds).toHaveLength(3);
    const [lilyId, autumnId, scanId] = store.reservedIds;
    expect(await mirror.getInclude('inc-5')).toEqual({ includeVersion: 'inc-5', release: 5, files: { 'Include/a.ily': INC } });
    const lily = await mirror.getScore(`drv:${lilyId}`);
    expect(lily).toMatchObject({
      key: `drv:${lilyId}`, fileId: lilyId, chartId: LILY.chartId, form: 'lilypond', text: LILY.text, updatedAt: '',
      version: await sha256Hex(new TextEncoder().encode(LILY.text)), release: 5, includeVersion: 'inc-5',
    });
    expect(typeof lily!.pendingSince).toBe('string');
    expect(await mirror.getScore(`drv:${autumnId}`)).toMatchObject({ text: AUTUMN.text, form: 'barstock', updatedAt: '' });
    // A revise goes under the held file's key with the new text, not pending.
    const blue = await mirror.getScore(`drv:${blueOld.id}`);
    expect(blue).toMatchObject({ text: BLUE.text, updatedAt: '', chartId: BLUE.chartId });
    expect(blue).not.toHaveProperty('pendingSince');
    // An uploaded PDF is never mirrored.
    expect(await mirror.getScore(`drv:${scanId}`)).toBeUndefined();
    // A hosted row finds the added chart while its Drive write is still pending.
    expect((await mirror.findByChartId(LILY.chartId)).map((s) => s.key)).toEqual([`drv:${lilyId}`]);

    for (const open of store.gates.splice(0)) open();
    expect(await run).toMatchObject({ added: 3, revised: 1, skipped: 0 });

    const held = await store.listCharts();
    const lilyHeld = held.find((c) => c.chartId === LILY.chartId)!;
    expect(lilyHeld.id).toBe(lilyId);
    expect(held.find((c) => c.chartId === SCAN.chartId)!.id).toBe(scanId);
    const final = await mirror.getScore(`drv:${lilyId}`);
    expect(final!.updatedAt).toBe(lilyHeld.updatedAt);
    expect(final!.updatedAt).not.toBe('');
    expect(final).not.toHaveProperty('pendingSince');
    expect((await mirror.getScore(`drv:${blueOld.id}`))!.updatedAt).not.toBe('');
  });

  it('a failed add removes its pending entry, and so does every add that never started', async () => {
    const store = new GateAll();
    store.failTitle = 'Song 1';
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    const run = importBundleFile(await zipOf(Array.from({ length: 6 }, (_, i) => song(i))), { store, importSetlist, mirror })
      .catch((e) => e);
    while (store.gates.length < 4) await flush();
    const ids = [...store.reservedIds];
    expect((await mirror.listHeads()).map((h) => h.key).sort()).toEqual(ids.map((id) => `drv:${id}`).sort());
    // Song 1's write fails first: its entry goes at once, the others in flight keep theirs.
    store.gates.splice(1, 1)[0]();
    await flush();
    expect(await mirror.getScore(`drv:${ids[1]}`)).toBeUndefined();
    expect(await mirror.getScore(`drv:${ids[0]}`)).toMatchObject({ pendingSince: expect.any(String) });
    for (const open of store.gates.splice(0)) open();

    expect(await run).toEqual(new Error('drive down'));
    const held = await store.listCharts();
    expect(held.map((c) => c.title).sort()).toEqual(['Song 0', 'Song 2', 'Song 3']);
    // What remains in the mirror is exactly what Drive holds, each a final record.
    const heads = await mirror.listHeads();
    expect(heads.map((h) => h.key).sort()).toEqual(held.map((c) => `drv:${c.id}`).sort());
    for (const h of heads) {
      expect(h.pendingSince).toBeUndefined();
      expect(h.updatedAt).not.toBe('');
    }
  });

  it('without a mirror, every add still saves with an id issued in one request; no adds, no request', async () => {
    const store = new InMemoryChartStore();
    const reserve = vi.spyOn(store, 'reserveIds');
    const save = vi.spyOn(store, 'saveImportedChart');
    const { importSetlist } = recorder();
    await importBundleFile(await makeZip([BLUE, SCAN], []), { store, importSetlist });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledWith(2);
    const ids = await reserve.mock.results[0].value;
    expect(save.mock.calls.map((c) => c[0].id)).toEqual(ids);

    reserve.mockClear();
    const again = await importBundleFile(await makeZip([BLUE, SCAN], []), { store, importSetlist });
    expect(again).toMatchObject({ added: 0, skipped: 2 });
    expect(reserve).not.toHaveBeenCalled();
  });

  it('an import cut off after k of n writes resumes: the second run adds n - k, skips k, and nothing doubles', async () => {
    const n = 7;
    const k = 3;
    class FailsAfter extends InMemoryChartStore {
      calls = 0;
      allowed = k;
      override async saveImportedChart(...args: Parameters<InMemoryChartStore['saveImportedChart']>) {
        if (++this.calls > this.allowed) throw new Error('drive down');
        return super.saveImportedChart(...args);
      }
    }
    const store = new FailsAfter();
    const mirror = new InMemoryScoreMirror();
    const { importSetlist } = recorder();
    const zip = await zipOf(Array.from({ length: n }, (_, i) => song(i)));

    const err = await importBundleFile(zip, { store, importSetlist, mirror }).catch((e) => e);
    expect(err).toEqual(new Error('drive down'));
    expect(await store.listCharts()).toHaveLength(k);
    // The cut-off run leaves the mirror holding exactly what Drive holds.
    expect(await mirror.listHeads()).toHaveLength(k);

    store.allowed = Infinity;
    const second = await importBundleFile(zip, { store, importSetlist, mirror });
    expect(second).toMatchObject({ added: n - k, revised: 0, skipped: k, release: { ordinal: 5 } });

    const held = await store.listCharts();
    expect(held).toHaveLength(n);
    expect(new Set(held.map((c) => c.chartId)).size).toBe(n);
    const heads = await mirror.listHeads();
    expect(heads).toHaveLength(n);
    expect(new Set(heads.map((h) => h.key)).size).toBe(n);
    expect(heads.map((h) => h.key).sort()).toEqual(held.map((c) => `drv:${c.id}`).sort());
    const scores = await Promise.all(heads.map((h) => mirror.getScore(h.key)));
    expect(new Set(scores.map((s) => s!.chartId)).size).toBe(n);
    for (const h of heads) expect(h.pendingSince).toBeUndefined();
  });

  describe('progress phases', () => {
    type Tick = [number, number, string];
    const ticksOf = () => {
      const ticks: Tick[] = [];
      return { ticks, onProgress: (d: number, t: number, phase: string) => { ticks.push([d, t, phase]); } };
    };

    it('device ticks (scores mirrored ahead of Drive) all come before the first drive tick, each counted in its own phase', async () => {
      const store = new GateAll();
      const mirror = new InMemoryScoreMirror();
      const { importSetlist } = recorder();
      const { ticks, onProgress } = ticksOf();
      let finished = false;
      const run = importBundleFile(await zipOf([LILY, BLUE, AUTUMN, SCAN]), { store, importSetlist, mirror, onProgress })
        .finally(() => { finished = true; });
      while (store.gates.length < 4) await flush();
      // The device phase is complete while every Drive write is still waiting.
      expect(finished).toBe(false);
      expect(ticks).toEqual([[0, 3, 'device'], [3, 3, 'device']]);
      for (const open of store.gates.splice(0)) open();
      await run;
      // Four plan steps (the uploaded PDF too); the PDF is not a mirrored score.
      expect(ticks.slice(2)).toEqual([[1, 4, 'drive'], [2, 4, 'drive'], [3, 4, 'drive'], [4, 4, 'drive']]);
    });

    it('the device phase ticks once per chunk of DEVICE_FILL_CHUNK scores', async () => {
      const mirror = new InMemoryScoreMirror();
      const putScores = vi.spyOn(mirror, 'putScores');
      const { importSetlist } = recorder();
      const { ticks, onProgress } = ticksOf();
      const n = DEVICE_FILL_CHUNK * 2 + 3;
      await importBundleFile(await zipOf(Array.from({ length: n }, (_, i) => song(i))), { store: new InMemoryChartStore(), importSetlist, mirror, onProgress });
      expect(ticks.filter((t) => t[2] === 'device')).toEqual([
        [0, n, 'device'], [DEVICE_FILL_CHUNK, n, 'device'], [DEVICE_FILL_CHUNK * 2, n, 'device'], [n, n, 'device'],
      ]);
      // Three chunks ahead of Drive, then one write per score as its Drive write lands.
      expect(putScores.mock.calls.slice(0, 3).map((c) => c[0].length)).toEqual([DEVICE_FILL_CHUNK, DEVICE_FILL_CHUNK, 3]);
      expect(ticks.filter((t) => t[2] === 'drive')).toHaveLength(n);
      expect(ticks.findIndex((t) => t[2] === 'drive')).toBe(4);
    });

    it('no device phase when the Include set does not read back: the scores are still mirrored', async () => {
      const mirror = new InMemoryScoreMirror();
      vi.spyOn(mirror, 'putInclude').mockResolvedValue(undefined); // a mirror with no IndexedDB
      const { importSetlist } = recorder();
      const { ticks, onProgress } = ticksOf();
      await importBundleFile(await zipOf([LILY, BLUE]), { store: new InMemoryChartStore(), importSetlist, mirror, onProgress });
      expect(ticks).toEqual([[1, 2, 'drive'], [2, 2, 'drive']]);
      expect(await mirror.findByChartId(LILY.chartId)).toHaveLength(1);
    });

    it('a bundle with no Include set (BarStock only) still has a device phase', async () => {
      const mirror = new InMemoryScoreMirror();
      const { importSetlist } = recorder();
      const { ticks, onProgress } = ticksOf();
      await importBundleFile(await makeZip([BLUE, AUTUMN], []), { store: new InMemoryChartStore(), importSetlist, mirror, onProgress });
      expect(ticks).toEqual([[0, 2, 'device'], [2, 2, 'device'], [1, 2, 'drive'], [2, 2, 'drive']]);
    });

    it('a chunk that does not read back ends the device phase short of its total', async () => {
      const mirror = new InMemoryScoreMirror();
      vi.spyOn(mirror, 'getScore').mockResolvedValue(undefined);
      const { importSetlist } = recorder();
      const { ticks, onProgress } = ticksOf();
      const result = await importBundleFile(await zipOf([LILY, BLUE]), { store: new InMemoryChartStore(), importSetlist, mirror, onProgress });
      expect(result).toMatchObject({ added: 2 });
      expect(ticks).toEqual([[0, 2, 'device'], [1, 2, 'drive'], [2, 2, 'drive']]);
    });

    it('a chunk write that throws ends the device phase; the import still completes', async () => {
      const mirror = new InMemoryScoreMirror();
      vi.spyOn(mirror, 'putScores').mockRejectedValue(new Error('idb'));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { importSetlist } = recorder();
      const { ticks, onProgress } = ticksOf();
      const result = await importBundleFile(await zipOf([LILY, BLUE]), { store: new InMemoryChartStore(), importSetlist, mirror, onProgress });
      expect(result).toMatchObject({ added: 2 });
      expect(ticks).toEqual([[0, 2, 'device'], [1, 2, 'drive'], [2, 2, 'drive']]);
    });

    it('no mirror, or nothing new to mirror: drive ticks only', async () => {
      const store = new InMemoryChartStore();
      const { importSetlist } = recorder();
      const first = ticksOf();
      await importBundleFile(await zipOf([LILY, BLUE]), { store, importSetlist, onProgress: first.onProgress });
      expect(first.ticks).toEqual([[1, 2, 'drive'], [2, 2, 'drive']]);

      // The same release again with a mirror: every step is a skip.
      const again = ticksOf();
      await importBundleFile(await zipOf([LILY, BLUE]), { store, importSetlist, mirror: new InMemoryScoreMirror(), onProgress: again.onProgress });
      expect(again.ticks).toEqual([[1, 2, 'drive'], [2, 2, 'drive']]);
    });
  });
});
