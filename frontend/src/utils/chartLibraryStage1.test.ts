// The stage 1 done-test, as far as it can run without Drive or Firestore
// (docs/superpowers/specs/2026-10-05-chart-ref-stage-1-design.md, "Done when"):
// a setlist built by hand from a Drive BarStock chart exports a
// .musicforge.zip, imports on a second account, and a second import adds no
// duplicate chart.

import { describe, it, expect } from 'vitest';
import { InMemoryChartStore } from '@/storage/chartStore';
import { mergeCatalog } from '@/storage/catalogMergeLogic';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { buildSetlistBundle } from './bundleExport';
import { importBundleFile } from './bundleImport';
import { rowPointer, rowPointerForOpenChart } from './chartRowPointer';
import { resolveRow } from './chartHolding';
import type { ImportedSetlistItem } from './setlistInterchange';
import { routeRow } from '@/components/setlistRowLogic';

const BLUE = 'Title: Blue Bossa\nKey: Cm\n\n| Cm7 | Gm7 | Fm7 G7 | Cm7 |';

function row(pointer: { songTitle: string; songID?: string | null; chartId?: string }): SetlistItem {
  return { id: `i-${pointer.songTitle}`, ...pointer, position: 0, notes: null, rendition: { title: pointer.songTitle, concertKey: 'c', octaveOffset: 0 } } as SetlistItem;
}
function setlistOf(items: SetlistItem[]): Setlist {
  return { id: 'sl-1', name: 'Friday Gig', ownerId: 'a', shares: [], createdAt: new Date(), updatedAt: new Date(), items };
}

async function exportThenImportTwice(items: SetlistItem[], storeA: InMemoryChartStore) {
  const shelfA = mergeCatalog([], await storeA.listCharts(), 'a');
  const out = await buildSetlistBundle(setlistOf(items), {
    store: storeA, publisher: { slug: 'nico', displayName: 'Nico' }, now: () => '2026-10-05T00:00:00.000Z',
    interchange: { catalog: shelfA },
  });
  if (!('zip' in out)) throw new Error(`expected a zip, got ${out.fileName}`);

  const storeB = new InMemoryChartStore();
  const created: ImportedSetlistItem[][] = [];
  const importSetlist = async (_name: string, imported: ImportedSetlistItem[]) => { created.push(imported); return `sl-b-${created.length}`; };
  const first = await importBundleFile(out.zip, { store: storeB, importSetlist });
  const second = await importBundleFile(out.zip, { store: storeB, importSetlist });
  return { out, storeB, created, first, second };
}

describe('chart library stage 1: the done-test', () => {
  it('a row added from the BarStock viewer exports a zip, imports on a second account, and a second import adds no duplicate', async () => {
    const storeA = new InMemoryChartStore();
    const chart = await storeA.saveBarstockChart('Blue Bossa', BLUE);
    const shelfA = mergeCatalog([], await storeA.listCharts(), 'a');

    // What the BarStock viewer's Add to Setlist writes now: the chart's own songID.
    const pointer = rowPointerForOpenChart({ songTitle: 'Blue Bossa', songID: `drv:${chart.id}` }, shelfA);
    expect(pointer).toEqual({ songTitle: 'Blue Bossa', songID: `drv:${chart.id}` });

    const { out, storeB, created, first, second } = await exportThenImportTwice([row(pointer)], storeA);
    expect(out.fileName).toBe('friday-gig.musicforge.zip');

    expect(first).toMatchObject({ added: 1, revised: 0, skipped: 0, missing: [] });
    expect(second).toMatchObject({ added: 0, revised: 0, skipped: 1, missing: [] });
    const held = await storeB.listCharts();
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ title: 'Blue Bossa', format: 'barstock', chartId: 'nico/blue-bossa' });

    // The recipient's row points at their own copy and names the chart.
    expect(created[0][0]).toMatchObject({ songTitle: 'Blue Bossa', songID: `drv:${held[0].id}`, chartId: 'nico/blue-bossa' });

    // …and it resolves and opens on the recipient's shelf.
    const shelfB = mergeCatalog([], held, 'b');
    const importedRow = rowPointer(created[0][0]);
    const res = resolveRow(importedRow, shelfB);
    expect(res.held && `${res.holding.store}:${res.holding.form}`).toBe('drive:barstock');
    expect(routeRow(importedRow, shelfB).route).toBe('barstock');

    // The export wrote the minted id back onto the exporter's chart, so the
    // next row added from the viewer carries it.
    const shelfA2 = mergeCatalog([], await storeA.listCharts(), 'a');
    expect(rowPointerForOpenChart({ songTitle: 'Blue Bossa', songID: `drv:${chart.id}` }, shelfA2).chartId).toBe('nico/blue-bossa');
  });

  it('a legacy title-only row (what the BarStock viewer wrote before stage 1) takes the same path', async () => {
    const storeA = new InMemoryChartStore();
    await storeA.saveBarstockChart('Blue Bossa', BLUE);

    const { storeB, created, first, second } = await exportThenImportTwice([row({ songTitle: 'Blue Bossa' })], storeA);

    expect(first.added).toBe(1);
    expect(second).toMatchObject({ added: 0, skipped: 1 });
    expect(await storeB.listCharts()).toHaveLength(1);
    expect(created[0][0].chartId).toBe('nico/blue-bossa');
  });

  it('a second export after the first re-uses the chart id, so the recipient still holds one chart', async () => {
    const storeA = new InMemoryChartStore();
    const chart = await storeA.saveBarstockChart('Blue Bossa', BLUE);
    const items = [row({ songTitle: 'Blue Bossa', songID: `drv:${chart.id}` })];
    const firstRound = await exportThenImportTwice(items, storeA);

    const shelfA = mergeCatalog([], await storeA.listCharts(), 'a');
    const again = await buildSetlistBundle(setlistOf(items), {
      store: storeA, publisher: { slug: 'nico' }, now: () => '2026-10-06T00:00:00.000Z', interchange: { catalog: shelfA },
    });
    if (!('zip' in again)) throw new Error('expected a zip');
    const third = await importBundleFile(again.zip, { store: firstRound.storeB, importSetlist: async () => 'sl-b-3' });

    expect(third).toMatchObject({ added: 0, skipped: 1 });
    expect(await firstRound.storeB.listCharts()).toHaveLength(1);
  });
});
