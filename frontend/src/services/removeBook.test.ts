import { describe, it, expect, vi } from 'vitest';
import { InMemoryChartStore, type ChartStore } from '@/storage/chartStore';
import { notConnectedReason, removeBook, RemoveBookNotConnectedError } from './removeBook';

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
