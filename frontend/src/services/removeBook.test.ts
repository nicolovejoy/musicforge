import { describe, it, expect, vi } from 'vitest';
import { InMemoryChartStore, type ChartStore } from '@/storage/chartStore';
import { notConnectedReason, removeBook, removeBookLines, RemoveBookNotConnectedError } from './removeBook';

async function storeWithBook() {
  const store = new InMemoryChartStore();
  const book = await store.saveCollection({
    title: 'Gig Book', file: new Blob(['%PDF']), sha256: 'a'.repeat(64), pages: 6, writtenFor: 'C',
    entries: [{ title: 'Wave', first: 1, last: 2 }, { title: 'Corcovado', first: 3, last: 6 }],
  });
  const calls = { n: 0 };
  const mutate = <T,>(fn: (s: ChartStore) => Promise<T>): Promise<T> => { calls.n += 1; return fn(store); };
  return { store, book, mutate, calls };
}

describe('removeBook', () => {
  it('removes the PDF with its songs through mutate, and drops the device\'s kept copy', async () => {
    const { store, book, mutate, calls } = await storeWithBook();
    const mirror = { deletePdf: vi.fn(async () => {}) };
    await removeBook({ collectionId: book.id, mutate, mirror });
    expect(calls.n).toBe(1);
    expect(await store.listCollections()).toEqual([]);
    expect(mirror.deletePdf).toHaveBeenCalledWith(book.id);
  });

  it('a failed drop of the kept copy is not a failed remove', async () => {
    const { store, book, mutate } = await storeWithBook();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mirror = { deletePdf: vi.fn(async () => { throw new Error('idb'); }) };
    await expect(removeBook({ collectionId: book.id, mutate, mirror })).resolves.toBeUndefined();
    expect(await store.listCollections()).toEqual([]);
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('rejects with the store\'s error and keeps the kept copy when the PDF was not trashed', async () => {
    const { store, mutate } = await storeWithBook();
    const mirror = { deletePdf: vi.fn(async () => {}) };
    await expect(removeBook({ collectionId: 'not-held', mutate, mirror })).rejects.toThrow('not found');
    expect(await store.listCollections()).toHaveLength(1);
    expect(mirror.deletePdf).not.toHaveBeenCalled();
  });

  it('rejects with a sentence to show when Drive is not connected', async () => {
    const err = await removeBook({ collectionId: 'x', mutate: null }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RemoveBookNotConnectedError);
    expect(notConnectedReason(err)).toBe('Drive is not connected.');
    expect(notConnectedReason(new Error('other'))).toBeNull();
  });
});

describe('removeBookLines', () => {
  const entries = [{ id: 'e1', title: 'Wave', first: 1, last: 2 }];

  it('asks for the lines of each setlist to be removed, with the PDF and its songs as they were', async () => {
    const removeLines = vi.fn(async () => {});
    await expect(removeBookLines({ setlistIds: ['s1', 's2'], collectionId: 'abc', entries, removeLines })).resolves.toEqual([]);
    expect(removeLines.mock.calls).toEqual([['s1', 'abc', entries], ['s2', 'abc', entries]]);
  });

  it('a setlist that fails is warned about and named, and the others are still written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const removeLines = vi.fn(async (id: string) => { if (id === 's1') throw new Error('denied'); });
    await expect(removeBookLines({ setlistIds: ['s1', 's2'], collectionId: 'abc', entries, removeLines })).resolves.toEqual(['s1']);
    expect(removeLines).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('writes nothing with no setlist to change', async () => {
    const removeLines = vi.fn(async () => {});
    await expect(removeBookLines({ setlistIds: [], collectionId: 'abc', entries, removeLines })).resolves.toEqual([]);
    expect(removeLines).not.toHaveBeenCalled();
  });
});
