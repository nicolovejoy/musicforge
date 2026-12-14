import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InMemoryChartStore, type ChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { SongSummary } from '@/types/catalog';
import { repointWholeLines, rewriteMovedLines, saveContentsEdit, type ContentsEditDeps } from './contentsEditSave';
import type { repointCollectionLines, rewriteCollectionLines } from './setlistFirestoreService';

type Rewrite = typeof rewriteCollectionLines;
type Repoint = typeof repointCollectionLines;

const UID = 'u1';

// A setlist that fails to rewrite is logged; the cases that make one fail expect it.
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

async function held(): Promise<{ store: InMemoryChartStore; collection: StoredCollection }> {
  const store = new InMemoryChartStore();
  const collection = await store.saveCollection({
    title: 'Real Book', file: new Blob(['%PDF-many'], { type: 'application/pdf' }), sha256: 'h-many', pages: 12,
    writtenFor: 'Bb', publisherSlug: 'nico',
    entries: [{ title: 'All of Me', first: 2, last: 3, key: 'c' }, { title: 'Wave', first: 7, last: 12 }],
  });
  return { store, collection };
}

function line(id: string, songTitle: string, songID: string, pdfPages: string): SetlistItem {
  return { id, songTitle, songID, pdfPages, position: 0, notes: null };
}
function setlist(id: string, ownerId: string, items: SetlistItem[]): Setlist {
  return { id, name: id, ownerId, shares: [], createdAt: new Date(0), updatedAt: new Date(0), items };
}

type Deps = ContentsEditDeps & { rewriteLines: ReturnType<typeof vi.fn<Rewrite>>; repointLines: ReturnType<typeof vi.fn<Repoint>> };

/** The deps of a save: the store's own `mutate`, a `rewriteLines` spy, the owner's two setlists and another person's. */
function deps(store: ChartStore, collectionId: string, over: Partial<ContentsEditDeps> = {}): Deps {
  const wave = line('i1', 'Wave', `drv:${collectionId}#p7-12.e2`, '7-12');
  return {
    mutate: (fn) => fn(store),
    rewriteLines: vi.fn<Rewrite>(async () => {}),
    repointLines: vi.fn<Repoint>(async () => {}),
    setlists: [
      setlist('mine-with-wave', UID, [wave]),
      setlist('mine-without', UID, [line('i2', 'All of Me', `drv:${collectionId}#p2-3.e1`, '2-3')]),
      setlist('theirs-with-wave', 'u2', [wave]),
    ],
    uid: UID, publisherSlug: 'nico', takenChartIds: new Set<string>(),
    ...over,
  } as Deps;
}

describe('saveContentsEdit, a PDF with many songs', () => {
  it('writes the store, then rewrites the lines of the owner\'s one setlist that names the moved song', async () => {
    const { store, collection } = await held();
    const d = deps(store, collection.id);
    const songs = [
      { entryId: 'e1', title: 'All of Me', first: 2, last: 3 },
      { entryId: 'e2', title: 'Wave', first: 8, last: 12 },
    ];
    const saved = await saveContentsEdit({ kind: 'collection', collection }, songs, d);

    expect(saved.moves).toEqual([{ entryId: 'e2', from: { first: 7, last: 12 }, to: { first: 8, last: 12 } }]);
    expect(saved.failedSetlists).toEqual([]);
    expect(saved.collection.entries.find((e) => e.id === 'e2')).toMatchObject({ first: 8, last: 12 });
    expect(saved.before).toEqual(collection.entries);
    expect(d.rewriteLines).toHaveBeenCalledTimes(1);
    expect(d.rewriteLines).toHaveBeenCalledWith('mine-with-wave', collection.id, collection.entries, saved.moves);
    expect((await store.listCollections())[0].entries.find((e) => e.id === 'e2')).toMatchObject({ first: 8, last: 12 });
  });

  it('a save that moves nothing rewrites no setlist', async () => {
    const { store, collection } = await held();
    const d = deps(store, collection.id);
    const songs = [
      { entryId: 'e1', title: 'All of Me', first: 2, last: 3 },
      { entryId: 'e2', title: 'Wave (Jobim)', first: 7, last: 12 },
      { title: 'Corcovado', first: 4, last: 6 },
    ];
    const saved = await saveContentsEdit({ kind: 'collection', collection }, songs, d);
    expect(saved.moves).toEqual([]);
    expect(d.rewriteLines).not.toHaveBeenCalled();
  });

  it('a store that rejects ends the save with its own rejection and rewrites no setlist', async () => {
    const { store, collection } = await held();
    const d = deps(store, collection.id, {
      mutate: async () => { throw new Error('drive down'); },
    });
    await expect(saveContentsEdit({ kind: 'collection', collection }, [{ entryId: 'e2', title: 'Wave', first: 8, last: 12 }], d))
      .rejects.toThrow('drive down');
    expect(d.rewriteLines).not.toHaveBeenCalled();
  });

  it('a setlist that fails to rewrite is named, the songs stay saved, and a retry writes only the lines', async () => {
    const { store, collection } = await held();
    const second = setlist('mine-also-wave', UID, [line('i3', 'Wave', `drv:${collection.id}#p7-12.e2`, '7-12')]);
    const base = deps(store, collection.id);
    const failing = vi.fn<Rewrite>(async (id) => { if (id === 'mine-also-wave') throw new Error('contention'); });
    const d: ContentsEditDeps = { ...base, rewriteLines: failing, setlists: [...base.setlists, second] };
    let mutations = 0;
    const mutate: ContentsEditDeps['mutate'] = (fn) => { mutations += 1; return fn(store); };
    const songs = [{ entryId: 'e1', title: 'All of Me', first: 2, last: 3 }, { entryId: 'e2', title: 'Wave', first: 8, last: 12 }];

    const saved = await saveContentsEdit({ kind: 'collection', collection }, songs, { ...d, mutate });
    expect(saved.failedSetlists).toEqual(['mine-also-wave']);
    expect(failing).toHaveBeenCalledTimes(2);
    expect((await store.listCollections())[0].entries.find((e) => e.id === 'e2')).toMatchObject({ first: 8, last: 12 });
    expect(mutations).toBe(1);

    const retry = vi.fn<Rewrite>(async () => {});
    const again = await rewriteMovedLines(collection.id, saved.before, saved.moves, saved.failedSetlists, retry);
    expect(again).toEqual([]);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith('mine-also-wave', collection.id, saved.before, saved.moves);
    expect(mutations).toBe(1);
  });
});

describe('rewriteMovedLines', () => {
  it('runs the setlists one after another and collects the ids that fail, never throwing', async () => {
    const order: string[] = [];
    const rewrite = vi.fn<Rewrite>(async (id) => {
      order.push(`start ${id}`);
      await Promise.resolve();
      order.push(`end ${id}`);
      if (id === 'b') throw new Error('x');
    });
    const failed = await rewriteMovedLines('c', [], [], ['a', 'b', 'c2'], rewrite);
    expect(failed).toEqual(['b']);
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b', 'start c2', 'end c2']);
  });
});

describe('saveContentsEdit, a one-chart PDF', () => {
  it('splits it into a collection with the editor\'s page count and rewrites no setlist', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Gig Book', new Blob(['%PDF-1'], { type: 'application/pdf' }), { sha256: 'h', writtenFor: 'Eb', publisherSlug: 'nico' });
    const split = vi.spyOn(store, 'splitPdfIntoCollection');
    const taken = new Set(['nico/wave']);
    const d = deps(store, chart.id, { takenChartIds: taken });
    const songs = [{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }];

    const saved = await saveContentsEdit({ kind: 'chart', chartId: chart.id, pages: 6 }, songs, d);

    expect(split).toHaveBeenCalledWith(chart.id, songs, { publisherSlug: 'nico', takenChartIds: taken, pages: 6 });
    expect(saved.before).toEqual([]);
    expect(saved.moves).toEqual([]);
    expect(saved.failedSetlists).toEqual([]);
    expect(saved.collection.id).toBe(chart.id);
    expect(saved.collection.entries.map((e) => e.title)).toEqual(['Wave', 'Corcovado']);
    expect(d.rewriteLines).not.toHaveBeenCalled();
  });
});

describe('saveContentsEdit, a one-chart PDF whose whole-PDF lines are pointed at a song', () => {
  async function oneChart() {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Gig Book', new Blob(['%PDF-1'], { type: 'application/pdf' }), { sha256: 'h', writtenFor: 'Eb', publisherSlug: 'nico' });
    const whole = (id: string): SetlistItem => ({ id, songTitle: 'Gig Book', songID: `drv:${chart.id}`, position: 0, notes: null });
    const setlists = [
      setlist('a', UID, [whole('i1'), whole('i2')]),
      setlist('b', 'u2', [whole('i3')]),
      setlist('c', UID, [line('i4', 'Other', 'drv:other#p1-1', '1-1')]),
      setlist('d', UID, [whole('i5')]),
    ];
    const songs = [{ title: 'Wave', first: 2, last: 3 }, { title: ' Corcovado ', first: 4, last: 6 }];
    return { store, chart, setlists, songs };
  }
  const target = (chartId: string) => ({ kind: 'chart' as const, chartId, pages: 6 });

  it('splits, then repoints once per setlist of the owner that has a whole-PDF line, at the saved entry', async () => {
    const { store, chart, setlists, songs } = await oneChart();
    const d = deps(store, chart.id, { setlists });
    const saved = await saveContentsEdit({ ...target(chart.id), pointWholeLinesAt: { title: 'Corcovado', first: 4, last: 6 } }, songs, d);

    const entry = saved.collection.entries.find((e) => e.title === 'Corcovado')!;
    expect(saved.repointedTo).toEqual(entry);
    expect(saved.failedSetlists).toEqual([]);
    expect(d.repointLines).toHaveBeenCalledTimes(2);
    expect(d.repointLines).toHaveBeenNthCalledWith(1, 'a', chart.id, entry);
    expect(d.repointLines).toHaveBeenNthCalledWith(2, 'd', chart.id, entry);
    expect(d.rewriteLines).not.toHaveBeenCalled();
  });

  it('never repoints when no song is named', async () => {
    const { store, chart, setlists, songs } = await oneChart();
    const d = deps(store, chart.id, { setlists });
    const saved = await saveContentsEdit(target(chart.id), songs, d);
    expect(saved.repointedTo).toBeUndefined();
    expect(d.repointLines).not.toHaveBeenCalled();
  });

  it('a store that rejects ends the save and repoints nothing', async () => {
    const { store, chart, setlists, songs } = await oneChart();
    const d = deps(store, chart.id, { setlists, mutate: async () => { throw new Error('drive down'); } });
    await expect(saveContentsEdit({ ...target(chart.id), pointWholeLinesAt: { title: 'Wave', first: 2, last: 3 } }, songs, d))
      .rejects.toThrow('drive down');
    expect(d.repointLines).not.toHaveBeenCalled();
  });

  it('a setlist that fails to repoint is named, the collection stays saved, and a retry writes only the lines', async () => {
    const { store, chart, setlists, songs } = await oneChart();
    const failing = vi.fn<Repoint>(async (id) => { if (id === 'd') throw new Error('contention'); });
    let mutations = 0;
    const mutate: ContentsEditDeps['mutate'] = (fn) => { mutations += 1; return fn(store); };
    const d = deps(store, chart.id, { setlists, repointLines: failing, mutate });
    const saved = await saveContentsEdit({ ...target(chart.id), pointWholeLinesAt: { title: 'Wave', first: 2, last: 3 } }, songs, d);

    expect(saved.failedSetlists).toEqual(['d']);
    expect(failing).toHaveBeenCalledTimes(2);
    expect((await store.listCollections())[0].entries.map((e) => e.title)).toEqual(['Wave', 'Corcovado']);
    expect(mutations).toBe(1);

    const retry = vi.fn<Repoint>(async () => {});
    const again = await repointWholeLines(chart.id, saved.repointedTo!, saved.failedSetlists, retry);
    expect(again).toEqual([]);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledWith('d', chart.id, saved.repointedTo);
    expect(mutations).toBe(1);
  });
});

describe('saveContentsEdit, a one-chart PDF that lines name by its chart id', () => {
  const CHART_ID = 'nico/gig-book';
  async function oneChart() {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Gig Book', new Blob(['%PDF-1'], { type: 'application/pdf' }), { sha256: 'h', writtenFor: 'Eb', publisherSlug: 'nico' });
    const byDrive: SetlistItem = { id: 'i1', songTitle: 'Gig Book', songID: `drv:${chart.id}`, position: 0, notes: null };
    const byChart = (id: string): SetlistItem => ({ id, songTitle: 'Gig Book', chartId: CHART_ID, position: 0, notes: null });
    const setlists = [
      setlist('by-drive', UID, [byDrive]),
      setlist('by-chart', UID, [byChart('i2')]),
      setlist('theirs-by-chart', 'u2', [byChart('i3')]),
      setlist('other-chart', UID, [{ ...byChart('i4'), chartId: 'nico/other' }]),
    ];
    const songs = [{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }];
    const target = { kind: 'chart' as const, chartId: chart.id, pages: 6, pointWholeLinesAt: { title: 'Wave', first: 2, last: 3 } };
    return { store, chart, setlists, songs, target };
  }

  const heldRow = (fileId: string, title: string) =>
    ({ title, format: 'pdf-upload', song_id: `drv:${fileId}`, pdf_file_id: fileId, chart_id: CHART_ID }) as SongSummary;
  /** The match for the PDF `fileId`, alone under its chart id or with a second file held under it. */
  const byChartOf = (fileId: string, withSecond = false) => ({
    chartId: CHART_ID,
    rows: [heldRow(fileId, 'Gig Book'), ...(withSecond ? [heldRow('second', 'Gig Book, Sunday')] : [])],
  });

  it('repoints the owner\'s setlists that hold such a line too, and hands the chart id to the rewrite', async () => {
    const { store, chart, setlists, songs, target } = await oneChart();
    const d = deps(store, chart.id, { setlists });
    const BY_CHART = byChartOf(chart.id);
    const saved = await saveContentsEdit({ ...target, linesByChart: BY_CHART }, songs, d);

    const entry = saved.collection.entries.find((e) => e.title === 'Wave')!;
    expect(saved.repointedByChart).toEqual(BY_CHART);
    expect(d.repointLines).toHaveBeenCalledTimes(2);
    expect(d.repointLines).toHaveBeenNthCalledWith(1, 'by-drive', chart.id, entry, BY_CHART);
    expect(d.repointLines).toHaveBeenNthCalledWith(2, 'by-chart', chart.id, entry, BY_CHART);
  });

  it('leaves a setlist whose only such line names another file the person holds under the chart id', async () => {
    const { store, chart, setlists, songs, target } = await oneChart();
    const second: SetlistItem = { id: 'i5', songTitle: 'Gig Book', songID: 'drv:second', chartId: CHART_ID, position: 0, notes: null };
    const copied: SetlistItem = { ...second, id: 'i6', songID: 'drv:their-file' };
    // No Drive id of either file: the line's title is the second file's, so it opens that one.
    const sunday: SetlistItem = { id: 'i7', songTitle: 'Gig Book, Sunday', chartId: CHART_ID, position: 0, notes: null };
    const d = deps(store, chart.id, {
      setlists: [...setlists, setlist('second-file', UID, [second]), setlist('copied', UID, [copied]), setlist('by-title', UID, [sunday])],
    });
    const twoHeld = byChartOf(chart.id, true);
    const saved = await saveContentsEdit({ ...target, linesByChart: twoHeld }, songs, d);

    expect(saved.repointedByChart).toEqual(twoHeld);
    expect(d.repointLines.mock.calls.map((c) => c[0])).toEqual(['by-drive', 'by-chart', 'copied']);
    expect(d.repointLines.mock.calls.every((c) => c[3] === twoHeld)).toBe(true);
  });

  it('without the PDF\'s chart id, repoints only the setlists whose lines name the file', async () => {
    const { store, chart, setlists, songs, target } = await oneChart();
    const d = deps(store, chart.id, { setlists });
    const saved = await saveContentsEdit(target, songs, d);
    expect(saved.repointedByChart).toBeUndefined();
    expect(d.repointLines).toHaveBeenCalledTimes(1);
    expect(d.repointLines).toHaveBeenCalledWith('by-drive', chart.id, saved.repointedTo);
  });

  it('a retry names the chart id, and the rows held under it, again', async () => {
    const { store, chart, setlists, songs, target } = await oneChart();
    const failing = vi.fn<Repoint>(async (id) => { if (id === 'by-chart') throw new Error('contention'); });
    const twoHeld = byChartOf(chart.id, true);
    const saved = await saveContentsEdit({ ...target, linesByChart: twoHeld }, songs, deps(store, chart.id, { setlists, repointLines: failing }));
    expect(saved.failedSetlists).toEqual(['by-chart']);
    const retry = vi.fn<Repoint>(async () => {});
    expect(await repointWholeLines(chart.id, saved.repointedTo!, saved.failedSetlists, retry, saved.repointedByChart)).toEqual([]);
    expect(retry).toHaveBeenCalledWith('by-chart', chart.id, saved.repointedTo, twoHeld);
  });
});

describe('repointWholeLines', () => {
  it('runs the setlists one after another and collects the ids that fail, never throwing', async () => {
    const entry = { id: 'e1', title: 'Wave', first: 2, last: 3 };
    const repoint = vi.fn<Repoint>(async (id) => { if (id === 'b') throw new Error('x'); });
    expect(await repointWholeLines('c', entry, ['a', 'b', 'c2'], repoint)).toEqual(['b']);
    expect(repoint.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c2']);
  });
});
