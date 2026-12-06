// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useViewerDelete } from './useViewerDelete';
import type { ChartStore } from '@/storage/chartStore';
import { DriveError } from '@/storage/driveTypes';

const DRIVE_PLAN = { kind: 'drive' as const, fileId: 'f1', confirmText: 'Move "Smoke 717" to Drive Trash?' };
const CATALOG_PLAN = { kind: 'catalog' as const, title: 'All of Me', confirmText: 'Delete "All of Me" from the catalog?' };

function harness(over: Partial<Parameters<typeof useViewerDelete>[0]> = {}) {
  const store = { deleteChart: vi.fn(async () => {}), setDraftCatalogStatus: vi.fn(async () => {}) } as unknown as ChartStore;
  const mutate = vi.fn(async <T,>(fn: (s: ChartStore) => Promise<T>) => fn(store)) as unknown as NonNullable<Parameters<typeof useViewerDelete>[0]['mutate']> & ReturnType<typeof vi.fn>;
  const args = {
    plan: DRIVE_PLAN,
    mutate,
    drafts: [] as Parameters<typeof useViewerDelete>[0]['drafts'],
    unpublish: vi.fn(async () => {}),
    close: vi.fn(),
    onDeleted: vi.fn(),
    onError: vi.fn(),
    ...over,
  };
  const hook = renderHook(() => useViewerDelete(args));
  return { ...args, args, store, hook };
}

describe('useViewerDelete (#718)', () => {
  it('no plan: no onDelete and no confirm text, so the viewer shows nothing', () => {
    const { hook } = harness({ plan: null });
    expect(hook.result.current.onDelete).toBeUndefined();
    expect(hook.result.current.confirmText).toBeUndefined();
  });

  it('a Drive plan trashes the file through mutate, closes, then reports the delete — never unpublishes', async () => {
    const h = harness();
    expect(h.hook.result.current.confirmText).toBe('Move "Smoke 717" to Drive Trash?');
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.mutate).toHaveBeenCalledTimes(1);
    expect(h.store.deleteChart).toHaveBeenCalledWith('f1');
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.close).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(h.onDeleted).mock.invocationCallOrder[0]);
    expect(h.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
    expect(h.unpublish).not.toHaveBeenCalled();
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('a Drive plan with no store (Drive disconnected) reports an error and stays open', async () => {
    const h = harness({ mutate: null });
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.onError).toHaveBeenCalledWith("Couldn't move the chart to Drive Trash: Drive is not connected.");
    expect(h.close).not.toHaveBeenCalled();
    expect(h.onDeleted).not.toHaveBeenCalled();
  });

  it('a failed trash reports an actionable sentence, not Google\'s text, stays open, and shows no notice', async () => {
    const mutate = vi.fn(async () => { throw new DriveError('unauthorized', '403 insufficient permissions'); });
    const h = harness({ mutate });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.onError).toHaveBeenCalledWith("Couldn't move the chart to Drive Trash: reconnect Google Drive in Settings.");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(h.close).not.toHaveBeenCalled();
    expect(h.onDeleted).not.toHaveBeenCalled();
  });

  it('a non-Drive failure on trash says to try again', async () => {
    const mutate = vi.fn(async () => { throw new Error('boom'); });
    const h = harness({ mutate });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    spy.mockRestore();
    expect(h.onError).toHaveBeenCalledWith("Couldn't move the chart to Drive Trash: try again.");
  });

  it('a catalog plan unpublishes by title, closes, reports — never touches Drive', async () => {
    const h = harness({ plan: CATALOG_PLAN });
    expect(h.hook.result.current.confirmText).toBe('Delete "All of Me" from the catalog?');
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.unpublish).toHaveBeenCalledWith('All of Me');
    expect(h.mutate).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.onDeleted).toHaveBeenCalledWith(CATALOG_PLAN);
  });

  it('a failed unpublish reports the error and stays open', async () => {
    const h = harness({ plan: CATALOG_PLAN, unpublish: vi.fn(async () => { throw new Error('404'); }) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    spy.mockRestore();
    expect(h.onError).toHaveBeenCalledWith("Couldn't remove the song from the catalog: 404");
    expect(h.close).not.toHaveBeenCalled();
    expect(h.onDeleted).not.toHaveBeenCalled();
  });

  // #769: "Save to my charts" leaves a draft pointing at the chart file.
  const POINTING = [
    { id: 'd1', source: 'drive' as const, catalogStatus: 'saved' as const, catalogChartId: 'f1' },
    { id: 'd2', source: 'drive' as const, catalogStatus: 'saved' as const, catalogChartId: 'other' },
  ];

  it('a Drive delete resets the draft that points at the chart to draft, after the trash, in the same mutate (#769)', async () => {
    const h = harness({ drafts: POINTING });
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.mutate).toHaveBeenCalledTimes(1);
    expect(h.store.setDraftCatalogStatus).toHaveBeenCalledTimes(1);
    expect(h.store.setDraftCatalogStatus).toHaveBeenCalledWith('d1', 'draft');
    expect(vi.mocked(h.store.deleteChart).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(h.store.setDraftCatalogStatus).mock.invocationCallOrder[0]);
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('a failed draft reset is logged, and the delete still closes and reports: the chart is gone (#769)', async () => {
    const h = harness({ drafts: POINTING });
    vi.mocked(h.store.setDraftCatalogStatus).mockRejectedValueOnce(new Error('403'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('a failed trash resets no draft (#769)', async () => {
    const h = harness({ drafts: POINTING });
    vi.mocked(h.store.deleteChart).mockRejectedValueOnce(new Error('boom'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    spy.mockRestore();
    expect(h.store.setDraftCatalogStatus).not.toHaveBeenCalled();
    expect(h.onError).toHaveBeenCalledTimes(1);
  });

  it('a new drafts snapshot (an autosave tick) does not change onDelete, and the delete reads the latest one (#769)', async () => {
    const h = harness({ drafts: [] });
    const before = h.hook.result.current.onDelete;
    // The parent re-renders with a fresh drafts array (renderHook's callback reads `args` each render).
    h.args.drafts = POINTING;
    h.hook.rerender();
    expect(h.hook.result.current.onDelete).toBe(before);
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.store.setDraftCatalogStatus).toHaveBeenCalledWith('d1', 'draft');
  });

  it('a catalog plan never touches drafts (#769)', async () => {
    const h = harness({ plan: CATALOG_PLAN, drafts: POINTING });
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.store.setDraftCatalogStatus).not.toHaveBeenCalled();
  });
});

describe('useViewerDelete: one song of a PDF with many songs', () => {
  const ENTRY_PLAN = {
    kind: 'collectionEntry' as const, collectionId: 'abc', entryId: 'e2', title: 'Wave', collectionTitle: 'Standards Vol 1',
    confirmText: 'Remove "Wave" from Standards Vol 1? The PDF stays in your Drive.',
  };
  function entryHarness(left: unknown, over: Partial<Parameters<typeof useViewerDelete>[0]> = {}) {
    const store = {
      deleteChart: vi.fn(async () => {}), deleteCollection: vi.fn(async () => {}), setDraftCatalogStatus: vi.fn(async () => {}),
      removeCollectionEntry: vi.fn(async () => left),
    } as unknown as ChartStore;
    const mutate = vi.fn(async <T,>(fn: (s: ChartStore) => Promise<T>) => fn(store));
    const mirror = { deletePdf: vi.fn(async () => {}) };
    const h = harness({ plan: ENTRY_PLAN, mutate: mutate as never, mirror, ...over });
    return { ...h, store, mutate, mirror };
  }

  it('removes the entry through mutate, never trashes a file, then closes and reports the PDF kept', async () => {
    const h = entryHarness({ id: 'abc', entries: [] });
    expect(h.hook.result.current.confirmText).toBe(ENTRY_PLAN.confirmText);
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.store.removeCollectionEntry).toHaveBeenCalledWith('abc', 'e2');
    expect(h.store.deleteChart).not.toHaveBeenCalled();
    expect(h.store.deleteCollection).not.toHaveBeenCalled();
    expect(h.store.setDraftCatalogStatus).not.toHaveBeenCalled();
    expect(h.mirror.deletePdf).not.toHaveBeenCalled();
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.onDeleted).toHaveBeenCalledWith(ENTRY_PLAN, { pdfTrashed: false });
    expect(h.unpublish).not.toHaveBeenCalled();
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('the last song: the store trashed the PDF, so its kept copy goes and the report says so', async () => {
    const h = entryHarness(null);
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.store.deleteChart).not.toHaveBeenCalled();
    expect(h.mirror.deletePdf).toHaveBeenCalledWith('abc');
    expect(h.onDeleted).toHaveBeenCalledWith(ENTRY_PLAN, { pdfTrashed: true });
  });

  it('a failed remove reports an error, stays open, and shows no notice', async () => {
    const h = entryHarness(null, { mutate: vi.fn(async () => { throw new DriveError('unauthorized', '403'); }) as never });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    spy.mockRestore();
    expect(h.onError).toHaveBeenCalledWith("Couldn't remove the song: reconnect Google Drive in Settings.");
    expect(h.close).not.toHaveBeenCalled();
    expect(h.onDeleted).not.toHaveBeenCalled();
  });

  it('with Drive not connected, reports it and stays open', async () => {
    const h = entryHarness(null, { mutate: null });
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.onError).toHaveBeenCalledWith("Couldn't remove the song: Drive is not connected.");
    expect(h.close).not.toHaveBeenCalled();
  });
});

describe('useViewerDelete: the kept copy of a trashed PDF (Decision 9)', () => {
  it('a successful Drive delete drops the kept copy once', async () => {
    const mirror = { deletePdf: vi.fn(async () => {}) };
    const h = harness({ mirror });
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(mirror.deletePdf).toHaveBeenCalledTimes(1);
    expect(mirror.deletePdf).toHaveBeenCalledWith('f1');
    expect(h.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
  });

  it('a failed Drive delete keeps the copy', async () => {
    const mirror = { deletePdf: vi.fn(async () => {}) };
    const h = harness({ mirror, mutate: vi.fn(async () => { throw new Error('boom'); }) });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    spy.mockRestore();
    expect(mirror.deletePdf).not.toHaveBeenCalled();
  });

  it('a failed drop of the copy is not a failed delete', async () => {
    const mirror = { deletePdf: vi.fn(async () => { throw new Error('idb'); }) };
    const h = harness({ mirror });
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await act(async () => { await h.hook.result.current.onDelete!(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    spy.mockRestore();
    expect(h.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('no mirror (null or absent) is fine', async () => {
    const h = harness({ mirror: null });
    await act(async () => { await h.hook.result.current.onDelete!(); });
    expect(h.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
    const h2 = harness();
    await act(async () => { await h2.hook.result.current.onDelete!(); });
    expect(h2.onDeleted).toHaveBeenCalledWith(DRIVE_PLAN);
  });
});
