import { describe, it, expect, vi } from 'vitest';
import { strFromU8 } from 'fflate';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { mergeCatalog } from '@/storage/catalogMergeLogic';
import type { SongSummary } from '@/types/catalog';
import { buildSetlistBundle, NO_PUBLISHER_MESSAGE, rowDriveFileId, setlistHoldsDriveCharts, setlistNeedsBundle, setlistNeedsPublisher, shelfHoldsDriveFile } from './bundleExport';
import { unpackBundle } from './bundleZip';
import { unzipSync } from 'fflate';
import { sha256Hex } from './bundleHash';
import { exportSetlist } from './setlistInterchange';

const NOW = () => '2026-10-03T12:00:00.000Z';
const NICO = { slug: 'nico', displayName: 'Nico' };

function item(over: Partial<SetlistItem>): SetlistItem {
  return { id: `i-${Math.random()}`, songTitle: 'x', concertKey: null, position: 0, octaveOffset: null, notes: null, ...over } as SetlistItem;
}

function setlist(name: string, items: SetlistItem[]): Setlist {
  return { id: 'sl-1', name, ownerId: 'u1', shares: [], createdAt: new Date(), updatedAt: new Date(), items } as Setlist;
}

describe('buildSetlistBundle', () => {
  it('a catalog-only setlist exports the plain v1 JSON, as it always has', async () => {
    const sl = setlist('Friday Night', [item({ songTitle: 'All of Me', songID: 'all-of-me' })]);
    const out = await buildSetlistBundle(sl, { store: new InMemoryChartStore(), publisher: null, now: NOW });

    expect('json' in out).toBe(true);
    if (!('json' in out)) return;
    expect(out.fileName).toBe('friday-night.musicforge.json');
    const parsed = JSON.parse(out.json);
    expect(parsed.version).toBe(1);
    const expected = exportSetlist(sl);
    expect({ ...parsed, exportedAt: '' }).toEqual({ ...expected, exportedAt: '' });
  });

  it('a setlist holding a Drive BarStock chart exports a zip with the chart and a v3 setlist', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Águas de Março', 'Title: Águas de Março\n| C |');
    const sl = setlist('Friday', [
      item({ songTitle: 'All of Me', songID: 'all-of-me' }),
      item({ songTitle: 'Águas de Março', songID: `drv:${chart.id}` }),
    ]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    expect('zip' in out).toBe(true);
    if (!('zip' in out)) return;
    expect(out.fileName).toBe('friday.musicforge.zip');
    const raw = unzipSync(out.zip);
    expect(Object.keys(raw).sort()).toEqual(['charts/nico/aguas-de-marco.barstock', 'manifest.json', 'setlists/friday.json']);
    const { manifest, setlists } = unpackBundle(out.zip);
    expect(manifest.exportedAt).toBe('2026-10-03T12:00:00.000Z');
    expect(manifest.exportedBy).toEqual({ publisher: 'nico', displayName: 'Nico' });
    expect(manifest.charts).toEqual([{
      id: 'nico/aguas-de-marco', title: 'Águas de Março', format: 'barstock', path: 'charts/nico/aguas-de-marco.barstock',
      sha256: await sha256Hex(new TextEncoder().encode('Title: Águas de Março\n| C |')),
    }]);
    expect(strFromU8(raw['charts/nico/aguas-de-marco.barstock'])).toBe('Title: Águas de Março\n| C |');
    const setlistJson = JSON.parse(strFromU8(raw['setlists/friday.json']));
    expect(setlistJson.version).toBe(3);
    expect(setlistJson.songs[1].chartId).toBe('nico/aguas-de-marco');
    expect(setlistJson.songs[0]).not.toHaveProperty('chartId');
    expect(setlists['setlists/friday.json'].items[1].chartId).toBe('nico/aguas-de-marco');
  });

  it('keeps a chart’s existing canonical id instead of minting one', async () => {
    const store = new InMemoryChartStore();
    const bytes = new TextEncoder().encode('\\version "2.26.0"');
    const chart = await store.saveImportedChart({ title: 'All of Me', format: 'lilypond', bytes, identity: { chartId: 'eric/all-of-me', sha256: 'stale' } });
    const sl = setlist('Standards', [item({ songTitle: 'All of Me', songID: `drv:${chart.id}` })]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    const { manifest } = unpackBundle(out.zip);
    // The hash is recomputed from the bytes, never copied from Drive metadata.
    expect(manifest.charts[0]).toMatchObject({ id: 'eric/all-of-me', path: 'charts/eric/all-of-me.ly', sha256: await sha256Hex(bytes) });
  });

  it('carries a PDF chart as its bytes', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Scan', new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' }));
    const sl = setlist('Gig', [item({ songTitle: 'Scan', songID: `drv:${chart.id}` })]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    expect(Array.from(unzipSync(out.zip)['charts/nico/scan.pdf'])).toEqual([37, 80, 68, 70]);
  });

  it('an item whose Drive chart is not held exports without a chart entry', async () => {
    const store = new InMemoryChartStore();
    const held = await store.saveBarstockChart('Blue', 'Title: Blue');
    const sl = setlist('Gig', [
      item({ songTitle: 'Blue', songID: `drv:${held.id}` }),
      item({ songTitle: 'Gone', songID: 'drv:not-in-my-drive' }),
    ]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    const { manifest } = unpackBundle(out.zip);
    expect(manifest.charts.map((c) => c.id)).toEqual(['nico/blue']);
    const song = JSON.parse(strFromU8(unzipSync(out.zip)['setlists/gig.json'])).songs[1];
    expect(song.title).toBe('Gone');
    expect(song).not.toHaveProperty('chartId');
  });

  it('in a zip no item carries the exporter\'s drv: songID; catalog songIDs travel', async () => {
    const store = new InMemoryChartStore();
    const held = await store.saveBarstockChart('Blue', 'Title: Blue');
    const sl = setlist('Gig', [
      item({ songTitle: 'Blue', songID: `drv:${held.id}` }),
      item({ songTitle: 'Gone', songID: 'drv:not-in-my-drive' }),
      item({ songTitle: 'All of Me', songID: 'all-of-me' }),
    ]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    const songs = JSON.parse(strFromU8(unzipSync(out.zip)['setlists/gig.json'])).songs;
    expect(songs[0]).not.toHaveProperty('songID');
    expect(songs[0].chartId).toBe('nico/blue');
    expect(songs[1]).not.toHaveProperty('songID');
    expect(songs[2].songID).toBe('all-of-me');
  });

  it('a setlist whose drv: items are all charts no longer held exports plain v1 JSON with no publisher', async () => {
    const sl = setlist('Old Gig', [
      item({ songTitle: 'Gone', songID: 'drv:not-in-my-drive' }),
      item({ songTitle: 'All of Me', songID: 'all-of-me' }),
    ]);

    const out = await buildSetlistBundle(sl, { store: new InMemoryChartStore(), publisher: null, now: NOW });

    if (!('json' in out)) throw new Error('expected JSON');
    expect(out.fileName).toBe('old-gig.musicforge.json');
    const parsed = JSON.parse(out.json);
    expect(parsed.version).toBe(1);
    expect(parsed.songs[0]).not.toHaveProperty('songID');
    expect(parsed.songs[1].songID).toBe('all-of-me');
  });

  it('a second copy of someone else\'s chart is minted under the exporter\'s own publisher', async () => {
    const store = new InMemoryChartStore();
    const pristine = await store.saveImportedChart({ title: 'All of Me', format: 'barstock', bytes: new TextEncoder().encode('a'), identity: { chartId: 'eric/all-of-me', sha256: 'h' } });
    const fork = await store.saveImportedChart({ title: 'All of Me (2)', format: 'barstock', bytes: new TextEncoder().encode('b'), identity: { chartId: 'eric/all-of-me' } });
    const mine = await store.saveImportedChart({ title: 'All of Me (3)', format: 'barstock', bytes: new TextEncoder().encode('c'), identity: { chartId: 'eric/all-of-me' } });
    const sl = setlist('Gig', [
      item({ songTitle: 'All of Me', songID: `drv:${pristine.id}` }),
      item({ songTitle: 'All of Me (2)', songID: `drv:${fork.id}` }),
      item({ songTitle: 'All of Me (3)', songID: `drv:${mine.id}` }),
    ]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    expect(unpackBundle(out.zip).manifest.charts.map((c) => c.id)).toEqual(['eric/all-of-me', 'nico/all-of-me', 'nico/all-of-me-2']);
  });

  it('a setlist with only a missing-chart row exports as a bundle whose setlist carries the chartId', async () => {
    const sl = setlist('Imported', [
      item({ songTitle: 'Ghost', chartId: 'eric/ghost' }),
      item({ songTitle: 'All of Me', songID: 'all-of-me' }),
    ]);

    // No Drive and no publisher needed: there are no chart bytes to carry.
    const out = await buildSetlistBundle(sl, { store: null, publisher: null, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    expect(out.fileName).toBe('imported.musicforge.zip');
    const { manifest, setlists } = unpackBundle(out.zip);
    expect(manifest.charts).toEqual([]);
    expect(manifest).not.toHaveProperty('exportedBy');
    const json = JSON.parse(strFromU8(unzipSync(out.zip)['setlists/imported.json']));
    expect(json.version).toBe(3);
    expect(json.songs[0]).toMatchObject({ title: 'Ghost', chartId: 'eric/ghost' });
    expect(json.songs[0]).not.toHaveProperty('songID');
    expect(json.songs[1]).not.toHaveProperty('chartId');
    expect(setlists['setlists/imported.json'].items[0].chartId).toBe('eric/ghost');
  });

  it('a missing-chart row beside an unheld drv: item still makes a bundle', async () => {
    const sl = setlist('Mixed', [
      item({ songTitle: 'Gone', songID: 'drv:not-in-my-drive' }),
      item({ songTitle: 'Ghost', chartId: 'eric/ghost' }),
    ]);

    const out = await buildSetlistBundle(sl, { store: new InMemoryChartStore(), publisher: null, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    const songs = JSON.parse(strFromU8(unzipSync(out.zip)['setlists/mixed.json'])).songs;
    expect(songs[0]).not.toHaveProperty('songID');
    expect(songs[1].chartId).toBe('eric/ghost');
  });

  it('Drive items with no store connected ask for Drive', async () => {
    const sl = setlist('Gig', [item({ songTitle: 'Blue', songID: 'drv:abc' })]);
    await expect(buildSetlistBundle(sl, { store: null, publisher: null, now: NOW }))
      .rejects.toThrow('Connect Google Drive in Settings to export charts.');
  });

  it('two different charts whose titles slug the same get distinct ids; one chart used twice is packed once', async () => {
    const store = new InMemoryChartStore();
    const a = await store.saveBarstockChart('Blue!', 'a');
    const b = await store.saveBarstockChart('Blue?', 'b');
    const sl = setlist('Gig', [
      item({ songTitle: 'Blue!', songID: `drv:${a.id}` }),
      item({ songTitle: 'Blue?', songID: `drv:${b.id}` }),
      item({ songTitle: 'Blue!', songID: `drv:${a.id}` }),
    ]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    const { manifest } = unpackBundle(out.zip);
    expect(manifest.charts.map((c) => c.id)).toEqual(['nico/blue', 'nico/blue-2']);
  });

  it('writes a minted id and hash back to the exporter\'s chart, so a rename keeps its identity', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    const kept = await store.saveImportedChart({ title: 'All of Me', format: 'barstock', bytes: new TextEncoder().encode('a'), identity: { chartId: 'eric/all-of-me', sha256: 'old' } });
    const spy = vi.spyOn(store, 'setChartIdentity');
    const sl = setlist('Gig', [
      item({ songTitle: 'Blue', songID: `drv:${chart.id}` }),
      item({ songTitle: 'All of Me', songID: `drv:${kept.id}` }),
    ]);

    await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    // Only the chart that had no id is written; one with an id keeps its metadata.
    expect(spy).toHaveBeenCalledTimes(1);
    const sha = await sha256Hex(new TextEncoder().encode('Title: Blue'));
    expect(spy).toHaveBeenCalledWith(chart.id, { chartId: 'nico/blue', sha256: sha });
    expect((await store.listCharts()).find((c) => c.id === chart.id)).toMatchObject({ chartId: 'nico/blue', sha256: sha });

    // Renamed after the export: the next export keeps the written id.
    await store.saveBarstockChart('Blue Monday', 'Title: Blue', chart.id);
    const again = await buildSetlistBundle(setlist('Gig', [item({ songTitle: 'Blue Monday', songID: `drv:${chart.id}` })]), { store, publisher: NICO, now: NOW });
    if (!('zip' in again)) throw new Error('expected a zip');
    expect(unpackBundle(again.zip).manifest.charts[0]).toMatchObject({ id: 'nico/blue', title: 'Blue Monday' });
  });

  it('never mints an id the exporter already holds on another chart', async () => {
    const store = new InMemoryChartStore();
    await store.saveImportedChart({ title: 'Old Blue', format: 'barstock', bytes: new TextEncoder().encode('o'), identity: { chartId: 'nico/blue' } });
    const fresh = await store.saveBarstockChart('Blue', 'Title: Blue');
    const sl = setlist('Gig', [item({ songTitle: 'Blue', songID: `drv:${fresh.id}` })]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    expect(unpackBundle(out.zip).manifest.charts[0].id).toBe('nico/blue-2');
  });

  it('never mints an id the catalog already serves: hosted ids join the taken set, with the same -2 rule', async () => {
    // The exporter's Songwriter chart `nico/blue` is hosted; their Drive chart
    // "Blue" must not export (and be written back) under that id.
    const store = new InMemoryChartStore();
    await store.saveImportedChart({ title: 'Old Blue', format: 'barstock', bytes: new TextEncoder().encode('o'), identity: { chartId: 'nico/blue-2' } });
    const fresh = await store.saveBarstockChart('Blue', 'Title: Blue');
    const hostedBlue = { title: 'Blue', song_id: 'id-nico-blue', chart_id: 'nico/blue', default_key: 'c' } as SongSummary;
    const shelf = [hostedBlue, ...mergeCatalog([], await store.listCharts(), 'u1')];
    const sl = setlist('Gig', [item({ songTitle: 'Blue', songID: `drv:${fresh.id}` })]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, interchange: { catalog: shelf } });

    if (!('zip' in out)) throw new Error('expected a zip');
    expect(unpackBundle(out.zip).manifest.charts.map((c) => c.id)).toEqual(['nico/blue-3']);
    expect((await store.listCharts()).find((c) => c.id === fresh.id)?.chartId).toBe('nico/blue-3');
  });

  it('never mints an id a song of a PDF with many songs holds, on the shelf or only in the store', async () => {
    const store = new InMemoryChartStore();
    const fresh = await store.saveBarstockChart('Wave', 'Title: Wave');
    const col = await store.saveCollection({
      title: 'Fake Book', file: new Blob(['%PDF']), sha256: 'fb', pages: 20, writtenFor: 'C',
      entries: [{ title: 'Wave', first: 7, last: 8 }], publisherSlug: 'nico',
    });
    expect(col.entries[0].chartId).toBe('nico/wave');
    const sl = setlist('Gig', [item({ songTitle: 'Wave', songID: `drv:${fresh.id}` })]);

    // On the shelf: the entry's row carries its chart id.
    const shelf = mergeCatalog([], await store.listCharts(), 'u1', { collections: await store.listCollections() });
    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, interchange: { catalog: shelf } });
    if (!('zip' in out)) throw new Error('expected a zip');
    expect(unpackBundle(out.zip).manifest.charts.map((c) => c.id)).toEqual(['nico/wave-2']);

    // Not on the shelf (its listing failed): the store's own collections still count.
    const store2 = new InMemoryChartStore();
    const fresh2 = await store2.saveBarstockChart('Wave', 'Title: Wave');
    await store2.saveCollection({
      title: 'Fake Book', file: new Blob(['%PDF']), sha256: 'fb', pages: 20, writtenFor: 'C',
      entries: [{ title: 'Wave', first: 7, last: 8 }], publisherSlug: 'nico',
    });
    const sl2 = setlist('Gig', [item({ songTitle: 'Wave', songID: `drv:${fresh2.id}` })]);
    const out2 = await buildSetlistBundle(sl2, { store: store2, publisher: NICO, now: NOW });
    if (!('zip' in out2)) throw new Error('expected a zip');
    expect(unpackBundle(out2.zip).manifest.charts.map((c) => c.id)).toEqual(['nico/wave-2']);
  });

  it('a failed id write-back does not stop the export', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    vi.spyOn(store, 'setChartIdentity').mockRejectedValue(new Error('Drive 500'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sl = setlist('Gig', [item({ songTitle: 'Blue', songID: `drv:${chart.id}` })]);

    const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW });

    if (!('zip' in out)) throw new Error('expected a zip');
    expect(unpackBundle(out.zip).manifest.charts[0].id).toBe('nico/blue');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('refuses to export Drive charts without a claimed publisher', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    const sl = setlist('Gig', [item({ songTitle: 'Blue', songID: `drv:${chart.id}` })]);

    await expect(buildSetlistBundle(sl, { store, publisher: null, now: NOW }))
      .rejects.toThrow('Claim a publisher name in Settings before exporting charts.');
  });

  describe('through the resolver (chart library stage 1)', () => {
    const hosted = (title: string, song_id: string): SongSummary => ({ title, song_id, default_key: 'c' } as SongSummary);

    it('a legacy title-only row that resolves to one of my Drive charts exports a zip with its bytes', async () => {
      const store = new InMemoryChartStore();
      await store.saveBarstockChart('Blue Bossa', 'Title: Blue Bossa\n| Cm7 |');
      const shelf = mergeCatalog([hosted('All of Me', 'id-aom')], await store.listCharts(), 'u1');
      const sl = setlist('Hand Built', [item({ songTitle: 'Blue Bossa' }), item({ songTitle: 'All of Me', songID: 'id-aom' })]);

      expect(setlistNeedsBundle(sl.items, shelf)).toBe(true);
      expect(setlistHoldsDriveCharts(sl.items, shelf)).toBe(true);
      const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, interchange: { catalog: shelf } });

      expect('zip' in out).toBe(true);
      if (!('zip' in out)) return;
      const { manifest, setlists } = unpackBundle(out.zip);
      expect(manifest.charts.map((c) => c.id)).toEqual(['nico/blue-bossa']);
      const songs = Object.values(setlists)[0].items;
      expect(songs[0]).toMatchObject({ songTitle: 'Blue Bossa', chartId: 'nico/blue-bossa' });
      expect(songs[0].songID ?? null).toBeNull(); // the exporter's own file id stays home
      expect(songs[1]).toMatchObject({ songTitle: 'All of Me', songID: 'id-aom' });
    });

    it('title collision: a title-only row that resolves to the hosted chart stays a plain JSON export (Review Focus 2)', async () => {
      const store = new InMemoryChartStore();
      await store.saveBarstockChart('All of Me', 'Title: All of Me\n| C |');
      const shelf = [hosted('All of Me', 'id-aom'), ...mergeCatalog([], await store.listCharts(), 'u1')];
      const sl = setlist('Standards', [item({ songTitle: 'All of Me' })]);

      expect(setlistNeedsBundle(sl.items, shelf)).toBe(false);
      const out = await buildSetlistBundle(sl, { store, publisher: null, now: NOW, interchange: { catalog: shelf } });
      expect('json' in out).toBe(true);
    });

    it('a drv: row still exports when the shelf is empty: the store\'s own list decides (Review Focus 3)', async () => {
      const store = new InMemoryChartStore();
      const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
      const sl = setlist('Early', [item({ songTitle: 'Blue', songID: `drv:${chart.id}` })]);

      expect(setlistNeedsBundle(sl.items, [])).toBe(true);
      const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, interchange: { catalog: [] } });
      expect('zip' in out).toBe(true);
    });

    it('a chartId row held under a different file than its songID names exports the held copy', async () => {
      const store = new InMemoryChartStore();
      const mine = await store.saveImportedChart({ title: 'Blue', format: 'barstock', bytes: new TextEncoder().encode('Title: Blue\n| C |'), identity: { chartId: 'eric/blue', sha256: 'x' } });
      const shelf = mergeCatalog([], await store.listCharts(), 'u1');
      const sl = setlist('Shared', [item({ songTitle: 'Blue', chartId: 'eric/blue', songID: 'drv:the-owners-file' })]);

      expect(rowDriveFileId(sl.items[0], shelf)).toBe(mine.id);
      const out = await buildSetlistBundle(sl, { store, publisher: NICO, now: NOW, interchange: { catalog: shelf } });
      if (!('zip' in out)) throw new Error('expected a zip');
      expect(unpackBundle(out.zip).manifest.charts.map((c) => c.id)).toEqual(['eric/blue']);
    });

    it('a chartId row whose chart is not held travels as a missing row carrying its id, without the stale drv: id', async () => {
      const store = new InMemoryChartStore();
      const sl = setlist('Shared', [item({ songTitle: 'Ghost', chartId: 'eric/ghost', songID: 'drv:the-owners-file' })]);

      const out = await buildSetlistBundle(sl, { store, publisher: null, now: NOW, interchange: { catalog: [] } });
      if (!('zip' in out)) throw new Error('expected a zip');
      const { manifest, setlists } = unpackBundle(out.zip);
      expect(manifest.charts).toEqual([]);
      const song = Object.values(setlists)[0].items[0];
      expect(song).toMatchObject({ songTitle: 'Ghost', chartId: 'eric/ghost' });
      expect(song.songID ?? null).toBeNull();
    });

    it('an uploaded PDF row is a Drive chart whose bytes travel', async () => {
      const store = new InMemoryChartStore();
      const pdf = await store.uploadPdf('Scan', new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' }));
      const shelf = mergeCatalog([], await store.listCharts(), 'u1');
      expect(rowDriveFileId({ songTitle: 'Scan', songID: `drv:${pdf.id}` }, shelf)).toBe(pdf.id);
    });

    it('a catalog row and a title nobody has name no Drive file', () => {
      const shelf = [hosted('All of Me', 'id-aom')];
      expect(rowDriveFileId({ songTitle: 'All of Me', songID: 'id-aom' }, shelf)).toBeNull();
      expect(rowDriveFileId({ songTitle: 'Nope' }, shelf)).toBeNull();
      expect(setlistNeedsBundle([item({ songTitle: 'All of Me', songID: 'id-aom' }), item({ songTitle: 'Nope' })], shelf)).toBe(false);
    });

    // A hosted chart that carries a canonical chart id.
    const hostedBlue = { title: 'Blue', song_id: 'id-blue', chart_id: 'eric/blue', default_key: 'c' } as SongSummary;

    it('a chartId row held as a hosted chart never carries its stale drv: id out in the JSON', async () => {
      const sl = setlist('Hosted', [item({ songTitle: 'Blue', chartId: 'eric/blue', songID: 'drv:old' })]);

      expect(setlistNeedsBundle(sl.items, [hostedBlue])).toBe(true);
      const out = await buildSetlistBundle(sl, { store: new InMemoryChartStore(), publisher: null, now: NOW, interchange: { catalog: [hostedBlue] } });
      if (!('json' in out)) throw new Error('expected JSON');
      expect(out.json).not.toContain('drv:');
    });

    it('a chartId row held as a hosted chart beside a stale drv: row exports the JSON, not an empty zip', async () => {
      const sl = setlist('Hosted', [
        item({ songTitle: 'Blue', chartId: 'eric/blue', songID: 'id-blue' }),
        item({ songTitle: 'Gone', songID: 'drv:gone' }),
      ]);

      const out = await buildSetlistBundle(sl, { store: new InMemoryChartStore(), publisher: null, now: NOW, interchange: { catalog: [hostedBlue] } });
      if (!('json' in out)) throw new Error('expected JSON');
      expect(out.json).not.toContain('drv:');
    });
  });
});

// #1043: the one question "does this export need a publisher name?", asked by
// the builder (with the store's fresh list) and by the Export button before a
// run starts (with the shelf's Drive rows).
describe('setlistNeedsPublisher', () => {
  const hosted = (title: string, song_id: string): SongSummary => ({ title, song_id, default_key: 'c' } as SongSummary);
  const none = () => false;
  const all = () => true;

  it('a row playing a held Drive chart needs one', () => {
    const items = [item({ songTitle: 'Blue', songID: 'drv:abc' })];
    expect(setlistNeedsPublisher(items, [], (id) => id === 'abc')).toBe(true);
  });

  it('a row naming a Drive file that is not held needs none', () => {
    const items = [item({ songTitle: 'Gone', songID: 'drv:gone' })];
    expect(setlistHoldsDriveCharts(items, [])).toBe(true); // the two conditions differ here
    expect(setlistNeedsPublisher(items, [], none)).toBe(false);
  });

  it('missing-chart rows alone need none, whatever is held', () => {
    const items = [item({ songTitle: 'Ghost', chartId: 'eric/ghost' })];
    expect(setlistNeedsPublisher(items, [], all)).toBe(false);
  });

  it('catalog rows and set breaks need none', () => {
    const shelf = [hosted('All of Me', 'id-aom')];
    const items = [item({ songTitle: 'All of Me', songID: 'id-aom' }), item({ songTitle: 'Set 2', songID: 'drv:abc', isSetBreak: true })];
    expect(setlistNeedsPublisher(items, shelf, all)).toBe(false);
  });

  it('one held chart among unheld ones is enough', () => {
    const items = [item({ songTitle: 'Gone', songID: 'drv:gone' }), item({ songTitle: 'Blue', songID: 'drv:abc' })];
    expect(setlistNeedsPublisher(items, [], (id) => id === 'abc')).toBe(true);
  });

  it('agrees with the builder: it refuses exactly when the answer over the store\'s list is yes', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    const heldIds = new Set((await store.listCharts()).map((c) => c.id));
    const isHeld = (id: string) => heldIds.has(id);
    const held = setlist('Held', [item({ songTitle: 'Blue', songID: `drv:${chart.id}` })]);
    const unheld = setlist('Unheld', [item({ songTitle: 'Ghost', chartId: 'eric/ghost' }), item({ songTitle: 'Gone', songID: 'drv:gone' })]);

    expect(setlistNeedsPublisher(held.items, [], isHeld)).toBe(true);
    await expect(buildSetlistBundle(held, { store, publisher: null, now: NOW })).rejects.toThrow(NO_PUBLISHER_MESSAGE);
    expect(setlistNeedsPublisher(unheld.items, [], isHeld)).toBe(false);
    expect('zip' in await buildSetlistBundle(unheld, { store, publisher: null, now: NOW })).toBe(true);
  });
});

describe('a song of a PDF with many songs is left out of a bundle\'s charts', () => {
  const waveEntry = {
    title: 'Wave', song_id: 'drv:abc#p7-12', format: 'pdf-upload', pdf_file_id: 'abc', default_key: '', chart_id: 'nico/wave',
    chart_sha256: 'h', pdf_pages: { first: 7, last: 12 }, collection_id: 'abc',
  } as SongSummary;
  const plainPdf = { title: 'Scan', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', default_key: '' } as SongSummary;
  const all = () => true;

  it('rowDriveFileId is null for a row naming an entry, resolved or not; a plain PDF still names its file', () => {
    expect(rowDriveFileId({ songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave' }, [waveEntry, plainPdf])).toBeNull();
    expect(rowDriveFileId({ songTitle: 'Wave', songID: 'drv:abc#p7-12' }, [])).toBeNull();
    // The entry-id form (2026-12-07) is an entry's id too: never the whole PDF as a chart.
    const minted = { ...waveEntry, song_id: 'drv:abc#p7-12.e2', collection_entry_id: 'e2' } as SongSummary;
    expect(rowDriveFileId({ songTitle: 'Wave', songID: 'drv:abc#p7-12.e2', chartId: 'nico/wave' }, [minted, plainPdf])).toBeNull();
    expect(rowDriveFileId({ songTitle: 'Wave', songID: 'drv:abc#p7-12.e2' }, [minted])).toBeNull();
    expect(rowDriveFileId({ songTitle: 'Wave', songID: 'drv:abc#p7-12.e2' }, [])).toBeNull();
    expect(rowDriveFileId({ songTitle: 'Wave', songID: 'drv:abc#p7-12' }, [minted])).toBeNull();
    expect(rowDriveFileId({ songTitle: 'Scan', songID: 'drv:p1' }, [waveEntry, plainPdf])).toBe('p1');
  });

  it('a setlist of entries only needs no publisher, and still exports as a bundle so its drv: ids are stripped', () => {
    const items = [item({ songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave', pdfSha256: 'h', pdfPages: '7-12' })];
    expect(setlistNeedsPublisher(items, [waveEntry], all)).toBe(false);
    expect(setlistNeedsPublisher(items, [], all)).toBe(false);
    expect(setlistNeedsBundle(items, [waveEntry])).toBe(true);
  });

  it('the export carries the entry as a title-only row, with no chart, no chart id and no drv: id', async () => {
    const store = new InMemoryChartStore();
    const sl = setlist('Entries', [item({ songTitle: 'Wave', songID: 'drv:abc#p7-12', chartId: 'nico/wave', pdfSha256: 'h', pdfPages: '7-12' })]);
    const out = await buildSetlistBundle(sl, { store, publisher: null, now: NOW, interchange: { catalog: [waveEntry] } });
    expect('json' in out).toBe(true);
    const json = (out as { json: string }).json;
    expect(json).not.toContain('drv:');
    expect(json).not.toContain('nico/wave');
    expect(json).toContain('Wave');
  });
});

describe('shelfHoldsDriveFile', () => {
  it('holds the files behind the shelf\'s Drive rows, and no others', async () => {
    const store = new InMemoryChartStore();
    const blue = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    const pdf = await store.uploadPdf('Scan', new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' }));
    const shelf = mergeCatalog([{ title: 'All of Me', song_id: 'id-aom', default_key: 'c' } as SongSummary], await store.listCharts(), 'u1');
    const isHeld = shelfHoldsDriveFile(shelf);

    expect(isHeld(blue.id)).toBe(true);
    expect(isHeld(pdf.id)).toBe(true);
    expect(isHeld('gone')).toBe(false);
    expect(isHeld('id-aom')).toBe(false);
  });

  it('an empty shelf holds nothing', () => {
    expect(shelfHoldsDriveFile([])('abc')).toBe(false);
  });

  it('with the shelf\'s rows, a title-only row that resolves to my Drive chart needs a publisher', async () => {
    const store = new InMemoryChartStore();
    await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    const shelf = mergeCatalog([], await store.listCharts(), 'u1');
    expect(setlistNeedsPublisher([item({ songTitle: 'Blue' })], shelf, shelfHoldsDriveFile(shelf))).toBe(true);
  });
});
