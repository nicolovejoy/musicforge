// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { InMemoryChartStore, type ImportWriteOptions, type PdfUploadInput } from '@/storage/chartStore';
import { DriveError, type StoredChart } from '@/storage/driveTypes';
import type { ImportItem } from '@/utils/importReviewLogic';

// Every test hands the hook its own readFacts; the real one (and pdfjs) never loads.
vi.mock('@/services/pdfFacts', () => ({ readPdfFacts: vi.fn() }));

import { useImportQueue, type ImportQueueDeps } from './useImportQueue';

const SHA = 'a'.repeat(64);
const TAKEN: ReadonlySet<string> = new Set(['nico/taken']);

function chart(id: string, title: string): StoredChart {
  return { id, title, format: 'pdf-upload', createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z' };
}

function item(n: number, over: Partial<ImportItem> = {}): ImportItem {
  return {
    rowId: `row-${n}`,
    fileName: `Song ${n}.pdf`,
    title: `Song ${n}`,
    pageKey: 'g',
    pages: 2,
    details: { composer: `Composer ${n}`, key: 'f', writtenFor: 'Bb' },
    ...over,
  };
}

function filesOf(items: readonly ImportItem[]): Map<string, File> {
  return new Map(items.map((i) => [i.rowId, new File(['%PDF-1.4'], i.fileName, { type: 'application/pdf' })]));
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function harness(items: readonly ImportItem[], over: Partial<ImportQueueDeps> = {}) {
  const listedLengths: number[] = [];
  let seq = 0;
  const listCharts = vi.fn(async () => [chart('held-1', 'Held')]);
  const upload = vi.fn(async (title: string, _file: File, _input: PdfUploadInput, opts: ImportWriteOptions) => {
    listedLengths.push(opts.listed?.length ?? -1);
    return chart(`saved-${++seq}`, title);
  });
  const readFacts = vi.fn(async () => ({ sha256: SHA as string | null, pages: 2 as number | null }));
  const deps: ImportQueueDeps = { listCharts, upload, readFacts, publisherSlug: 'nico', takenChartIds: TAKEN, ...over };
  const files = filesOf(items);
  const hook = renderHook(() => useImportQueue(files, deps));
  return { hook, deps, listCharts, upload, readFacts, listedLengths, files };
}

const statuses = (h: ReturnType<typeof harness>) =>
  h.hook.result.current.state.items.map((i) => [i.rowId, i.status, i.failure]);

describe('useImportQueue', () => {
  it('uploads every item one after another, in order, with one listing that grows with the batch', async () => {
    const items = [item(0), item(1), item(2)];
    const h = harness(items);
    act(() => h.hook.result.current.start(items));
    expect(h.hook.result.current.running).toBe(true);
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));

    expect(h.upload.mock.calls.map((c) => c[0])).toEqual(['Song 0', 'Song 1', 'Song 2']);
    expect(h.upload.mock.calls.map((c) => c[1])).toEqual(items.map((i) => h.files.get(i.rowId)));
    expect(h.listCharts).toHaveBeenCalledTimes(1);
    expect(h.listedLengths).toEqual([1, 2, 3]);
    expect(statuses(h)).toEqual([
      ['row-0', 'saved', undefined],
      ['row-1', 'saved', undefined],
      ['row-2', 'saved', undefined],
    ]);
    expect(h.upload.mock.calls[1][2]).toEqual({
      composer: 'Composer 1',
      key: 'f',
      writtenFor: 'Bb',
      takenChartIds: TAKEN,
      sha256: SHA,
      pages: 2,
      publisherSlug: 'nico',
    });
  });

  it('a failed file never stops the rest; a retry uploads it alone, after listing Drive again', async () => {
    const items = [item(0), item(1), item(2)];
    const h = harness(items);
    let seq = 0;
    h.upload.mockImplementation(async (title: string, _f: File, _i: PdfUploadInput, opts: ImportWriteOptions) => {
      h.listedLengths.push(opts.listed?.length ?? -1);
      if (title === 'Song 1' && h.upload.mock.calls.length === 2) throw new DriveError('network', 'offline');
      return chart(`saved-${++seq}`, title);
    });
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(statuses(h)).toEqual([
      ['row-0', 'saved', undefined],
      ['row-1', 'failed', 'network'],
      ['row-2', 'saved', undefined],
    ]);
    expect(h.upload).toHaveBeenCalledTimes(3);
    expect(h.listCharts).toHaveBeenCalledTimes(1);

    act(() => h.hook.result.current.retry('row-1'));
    expect(h.hook.result.current.running).toBe(true);
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(h.upload).toHaveBeenCalledTimes(4);
    expect(h.upload.mock.calls[3][0]).toBe('Song 1');
    expect(h.listCharts).toHaveBeenCalledTimes(2);
    expect(statuses(h).map((s) => s[1])).toEqual(['saved', 'saved', 'saved']);
  });

  it('Stop lets the current file finish and marks the rest stopped; Try all again saves them', async () => {
    const items = [item(0), item(1), item(2)];
    const h = harness(items);
    const first = deferred<StoredChart>();
    h.upload.mockImplementationOnce(() => first.promise);
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    expect(h.hook.result.current.state.items[0].status).toBe('saving');

    act(() => h.hook.result.current.stop());
    expect(h.hook.result.current.state.stopping).toBe(true);
    expect(h.hook.result.current.running).toBe(true);
    await act(async () => { first.resolve(chart('saved-0', 'Song 0')); });
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(statuses(h)).toEqual([
      ['row-0', 'saved', undefined],
      ['row-1', 'failed', 'stopped'],
      ['row-2', 'failed', 'stopped'],
    ]);
    expect(h.hook.result.current.state.stopping).toBe(false);
    expect(h.upload).toHaveBeenCalledTimes(1);

    act(() => h.hook.result.current.retryAll());
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(statuses(h).map((s) => s[1])).toEqual(['saved', 'saved', 'saved']);
    expect(h.upload.mock.calls.map((c) => c[0])).toEqual(['Song 0', 'Song 1', 'Song 2']);
    expect(h.listCharts).toHaveBeenCalledTimes(2);
  });

  it('gives two files of one title distinct chart ids, against the real in-memory store', async () => {
    const store = new InMemoryChartStore();
    const items = [
      item(0, { title: 'Wave', details: { writtenFor: 'C', key: 'f' } }),
      item(1, { title: 'Wave', details: { writtenFor: 'Bb', key: 'f' } }),
    ];
    const h = harness(items, {
      listCharts: () => store.listCharts(),
      upload: (t, f, i, o) => store.uploadPdf(t, f, i, o),
    });
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(statuses(h).map((s) => s[1])).toEqual(['saved', 'saved']);
    const held = await store.listCharts();
    expect(held.map((c) => c.chartId)).toEqual(['nico/wave', 'nico/wave-2']);
  });

  it('leaves out a hash and a page count that could not be read, and never counts pages again', async () => {
    const items = [item(0, { pages: 5 })];
    const readFacts = vi.fn(async () => ({ sha256: null, pages: null }));
    const h = harness(items, { readFacts });
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    const input = h.upload.mock.calls[0][2];
    expect('sha256' in input).toBe(false);
    expect('pages' in input).toBe(false);
    expect(readFacts).toHaveBeenCalledTimes(1);
    const [file, readDeps] = readFacts.mock.calls[0] as unknown as [File, { countPages: (b: Blob) => Promise<number | null> }];
    expect(file).toBe(h.files.get('row-0'));
    await expect(readDeps.countPages(file)).resolves.toBe(5);
  });

  it('a failed listing fails every item with its reason and uploads nothing', async () => {
    const items = [item(0), item(1)];
    const h = harness(items, { listCharts: vi.fn(async () => { throw new DriveError('network', 'offline'); }) });
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(statuses(h)).toEqual([
      ['row-0', 'failed', 'network'],
      ['row-1', 'failed', 'network'],
    ]);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('asks before the page is left while a file waits or saves, and not after', async () => {
    const items = [item(0)];
    const h = harness(items);
    const first = deferred<StoredChart>();
    h.upload.mockImplementationOnce(() => first.promise);
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leave()).toBe(true);
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    expect(leave()).toBe(false);
    await act(async () => { first.resolve(chart('saved-0', 'Song 0')); });
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(leave()).toBe(true);
  });

  it('after unmount, dispatches nothing more and starts no further upload; the one in flight completes', async () => {
    const items = [item(0), item(1)];
    const h = harness(items);
    const first = deferred<StoredChart>();
    h.upload.mockImplementationOnce(() => first.promise);
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    const before = h.hook.result.current.state;
    h.hook.unmount();
    const leave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(leave()).toBe(true);
    await act(async () => { first.resolve(chart('saved-0', 'Song 0')); });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.hook.result.current.state).toBe(before);
  });

  it('unmounted while a file is being read before its upload, the upload never starts', async () => {
    const items = [item(0)];
    const facts = deferred<{ sha256: string | null; pages: number | null }>();
    const readFacts = vi.fn(() => facts.promise);
    const h = harness(items, { readFacts });
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(readFacts).toHaveBeenCalledTimes(1));
    h.hook.unmount();
    await act(async () => { facts.resolve({ sha256: SHA, pages: 2 }); });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.upload).not.toHaveBeenCalled();
  });

  it('a file missing from the map fails as other and the rest go on', async () => {
    const items = [item(0), item(1)];
    const h = harness(items);
    h.files.delete('row-0');
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(statuses(h)).toEqual([
      ['row-0', 'failed', 'other'],
      ['row-1', 'saved', undefined],
    ]);
    expect(h.upload).toHaveBeenCalledTimes(1);
  });

  it('start while a batch runs is ignored; one loop at a time', async () => {
    const items = [item(0)];
    const h = harness(items);
    const first = deferred<StoredChart>();
    h.upload.mockImplementationOnce(() => first.promise);
    act(() => h.hook.result.current.start(items));
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    act(() => h.hook.result.current.start([item(5)]));
    expect(h.hook.result.current.state.items.map((i) => i.rowId)).toEqual(['row-0']);
    await act(async () => { first.resolve(chart('saved-0', 'Song 0')); });
    await waitFor(() => expect(h.hook.result.current.running).toBe(false));
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.listCharts).toHaveBeenCalledTimes(1);
  });

  describe('score items (MusicXML import)', () => {
    const BYTES = new Uint8Array([60, 115, 99, 111, 114, 101, 47, 62]);
    const scoreItem = (n: number, over: Partial<ImportItem> = {}) =>
      item(n, {
        fileName: `Tune ${n}.musicxml`, title: `Tune ${n}`, pages: null,
        details: { composer: 'A. Writer', key: 'bf', writtenFor: 'C' },
        score: { barstock: `Title: Tune ${n}\nKey: Bb\n\n| Bb |` },
        ...over,
      });
    const scoreDeps = (store: InMemoryChartStore): Partial<ImportQueueDeps> => ({
      listCharts: () => store.listCharts(),
      upload: (t, f, i, o) => store.uploadPdf(t, f, i, o),
      saveScore: (input, opts) => store.saveScoreWithSource(input, opts),
      readBytes: async () => BYTES,
      hash: async (b) => `hash-of-${b.length}`,
    });

    it('saves a score with its source as picked, beside PDFs, in one listing that grows with the batch', async () => {
      const store = new InMemoryChartStore();
      const save = vi.spyOn(store, 'saveScoreWithSource');
      const listedAtSave: number[] = [];
      const items = [scoreItem(0), item(1, { title: 'Tune 0' })];
      const h = harness(items, {
        ...scoreDeps(store),
        saveScore: (input, opts) => { listedAtSave.push(opts.listed?.length ?? -1); return store.saveScoreWithSource(input, opts); },
      });
      act(() => h.hook.result.current.start(items));
      await waitFor(() => expect(h.hook.result.current.running).toBe(false));

      expect(statuses(h)).toEqual([['row-0', 'saved', undefined], ['row-1', 'saved', undefined]]);
      expect(h.readFacts).toHaveBeenCalledTimes(1);
      const [input] = save.mock.calls[0];
      expect(input).toEqual({
        title: 'Tune 0',
        barstock: 'Title: Tune 0\nKey: Bb\n\n| Bb |',
        source: { fileName: 'Tune 0.musicxml', bytes: BYTES, sha256: 'hash-of-8' },
        publisherSlug: 'nico',
        takenChartIds: TAKEN,
      });
      expect(listedAtSave).toEqual([0]);
      const held = await store.listCharts();
      expect(held.map((c) => [c.title, c.format, c.chartId])).toEqual([
        ['Tune 0', 'barstock', 'nico/tune-0'],
        ['Tune 0', 'pdf-upload', 'nico/tune-0-2'],
      ]);
      expect((await store.listSources()).map((src) => [src.fileName, src.sha256])).toEqual([['Tune 0.musicxml', 'hash-of-8']]);
      expect(h.hook.result.current.state.items[0].sourceNotKept).toBeUndefined();
    });

    it('a score whose source was not kept counts as saved and says so', async () => {
      const store = new InMemoryChartStore();
      store.failNextSourceSave();
      const items = [scoreItem(0)];
      const h = harness(items, scoreDeps(store));
      act(() => h.hook.result.current.start(items));
      await waitFor(() => expect(h.hook.result.current.running).toBe(false));
      expect(statuses(h)).toEqual([['row-0', 'saved', undefined]]);
      expect(h.hook.result.current.state.items[0].sourceNotKept).toBe(true);
      expect((await store.listCharts()).map((c) => c.title)).toEqual(['Tune 0']);
      expect(await store.listSources()).toEqual([]);
    });

    it('a score title already held as a score fails as a duplicate and writes nothing', async () => {
      const store = new InMemoryChartStore();
      await store.saveBarstockChart('tune 0', 'Title: tune 0');
      const items = [scoreItem(0)];
      const h = harness(items, scoreDeps(store));
      act(() => h.hook.result.current.start(items));
      await waitFor(() => expect(h.hook.result.current.running).toBe(false));
      expect(statuses(h)).toEqual([['row-0', 'failed', 'duplicate']]);
      expect(await store.listSources()).toEqual([]);
    });

    it('a score with no way to save it fails as other', async () => {
      const items = [scoreItem(0)];
      const h = harness(items, { readBytes: async () => BYTES, hash: async () => 'h' });
      act(() => h.hook.result.current.start(items));
      await waitFor(() => expect(h.hook.result.current.running).toBe(false));
      expect(statuses(h)).toEqual([['row-0', 'failed', 'other']]);
      expect(h.upload).not.toHaveBeenCalled();
    });
  });
});
