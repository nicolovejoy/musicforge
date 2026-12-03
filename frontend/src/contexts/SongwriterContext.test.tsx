// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/e2e/seam', () => ({ IS_E2E: false }));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u' } }) }));
const fsService = vi.hoisted(() => ({
  subscribeToDrafts: vi.fn((_uid: string, cb: (d: unknown[]) => void) => { cb([]); return () => {}; }),
  createDraft: vi.fn(async () => 'fs-1'), updateDraftContent: vi.fn(async () => {}), deleteDraft: vi.fn(async () => {}),
}));
vi.mock('@/services/songwriterFirestoreService', () => fsService);
type MockStore = {
  listDrafts: ReturnType<typeof vi.fn>;
  createDraft: ReturnType<typeof vi.fn>;
  updateDraftContent: ReturnType<typeof vi.fn>;
  deleteDraft: ReturnType<typeof vi.fn>;
};

const storage = vi.hoisted(() => ({
  status: 'connected' as string, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(),
  store: null as MockStore | null,
  prepareDraftStorage: vi.fn(async () => ({ ownerId: 'u', status: storage.status, remembered: !!storage.store, hasConnectedBefore: !!storage.store, store: storage.store })),
  mutate: vi.fn(async (fn: (s: unknown) => Promise<unknown>) => fn(storage.store)),
}));
vi.mock('./StorageContext', () => ({ useStorage: () => storage }));

function makeStore(): MockStore {
  return {
    listDrafts: vi.fn(async () => [{ id: 'd-1', title: 'Drive Tune', content: 'Title: Drive Tune\n', catalogStatus: 'draft', createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-01T00:00:00Z' }]),
    createDraft: vi.fn(async (content: string) => ({ id: 'd-2', title: 'New', content, catalogStatus: 'draft', createdAt: '', updatedAt: '' })),
    updateDraftContent: vi.fn(async () => {}), deleteDraft: vi.fn(async () => {}),
  };
}

import { SongwriterProvider, useSongwriter } from './SongwriterContext';
const wrapper = ({ children }: { children: ReactNode }) => <SongwriterProvider>{children}</SongwriterProvider>;

// Clear call history (not implementations — vi.fn(impl) survives clearAllMocks)
// between tests so `.not.toHaveBeenCalled()` assertions aren't polluted by an
// earlier test in the same file. `storage` is reassigned fresh too so a test
// that flips status/store to simulate a disconnect or a token-refresh error
// can't leak that into the next test.
beforeEach(() => {
  vi.clearAllMocks();
  storage.status = 'connected';
  storage.version = 0;
  storage.store = makeStore();
});

describe('SongwriterContext with Drive', () => {
  it('lists Drive drafts tagged with their source', async () => {
    const { result } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    expect(result.current.drafts[0]).toMatchObject({ id: 'd-1', source: 'drive' });
  });

  it('creates a Drive draft and reflects it in `drafts` immediately, without a re-list', async () => {
    const { result } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(1)); // initial d-1 landed
    storage.store!.listDrafts.mockClear(); // ignore the mount-time list call
    let id = '';
    await act(async () => { id = await result.current.createDraft('Title: New\n'); });
    expect(id).toBe('d-2');
    expect(fsService.createDraft).not.toHaveBeenCalled();
    expect(storage.mutate).not.toHaveBeenCalled();
    expect(storage.store!.listDrafts).not.toHaveBeenCalled(); // no version-bump re-list
    expect(result.current.drafts.find((d) => d.id === 'd-2')).toMatchObject({ source: 'drive' });
  });

  it('routes update to Drive directly, without bumping mutate (no re-list on autosave)', async () => {
    const { result } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    storage.store!.listDrafts.mockClear(); // ignore the mount-time list call
    await act(async () => { await result.current.updateContent('d-1', 'Title: Updated\n'); });
    expect(storage.store!.updateDraftContent).toHaveBeenCalledWith('d-1', 'Title: Updated\n');
    expect(storage.mutate).not.toHaveBeenCalled();
    expect(storage.store!.listDrafts).not.toHaveBeenCalled(); // idle autosave must not refetch the folder
    expect(result.current.drafts.find((d) => d.id === 'd-1')).toMatchObject({ title: 'Updated', source: 'drive' });
  });

  it('routes delete through mutate and removes it from local state immediately', async () => {
    const { result } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    await act(async () => { await result.current.deleteDraft('d-1'); });
    expect(storage.store!.deleteDraft).toHaveBeenCalledWith('d-1');
    expect(fsService.deleteDraft).not.toHaveBeenCalled();
    expect(storage.mutate).toHaveBeenCalled();
    expect(result.current.drafts.some((d) => d.id === 'd-1')).toBe(false);
  });

  it('a Drive listDrafts rejection leaves existing Firestore drafts intact', async () => {
    fsService.subscribeToDrafts.mockImplementationOnce((_uid: string, cb: (d: unknown[]) => void) => {
      cb([{
        id: 'fs-1', ownerId: 'u', title: 'Firestore Tune', content: '', source: 'firestore',
        createdAt: new Date('2026-09-01T00:00:00Z'), updatedAt: new Date('2026-09-01T00:00:00Z'),
      }]);
      return () => {};
    });
    storage.store!.listDrafts.mockRejectedValueOnce(new Error('drive down'));
    const { result } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    expect(result.current.drafts[0]).toMatchObject({ id: 'fs-1', source: 'firestore' });
  });

  // Review finding #2: a token refresh failure ('error' status, `store` goes
  // null) must not empty the Drive drafts the user was already seeing.
  it('keeps the last-known Drive drafts when status flips to error with store null', async () => {
    const { result, rerender } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    storage.status = 'error';
    storage.store = null;
    rerender();
    await waitFor(() => expect(result.current.drafts.find((d) => d.id === 'd-1')).toMatchObject({ source: 'drive' }));
  });

  it('clears Drive drafts when status becomes disconnected', async () => {
    fsService.subscribeToDrafts.mockImplementationOnce((_uid: string, cb: (d: unknown[]) => void) => {
      cb([{
        id: 'fs-1', ownerId: 'u', title: 'Firestore Tune', content: '', source: 'firestore',
        createdAt: new Date('2026-09-01T00:00:00Z'), updatedAt: new Date('2026-09-01T00:00:00Z'),
      }]);
      return () => {};
    });
    const { result, rerender } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts).toHaveLength(2)); // fs-1 + d-1
    storage.status = 'disconnected';
    storage.store = null;
    rerender();
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    expect(result.current.drafts[0]).toMatchObject({ id: 'fs-1' });
  });

  // Review finding #4: the refresh counter must bump BEFORE the store-null
  // early return, or a slow listDrafts from before a disconnect can resolve
  // afterward and repopulate drafts post-disconnect.
  it('a slow in-flight listDrafts cannot repopulate drafts after a disconnect resolves', async () => {
    let resolveList!: (v: Array<Record<string, unknown>>) => void;
    storage.store!.listDrafts.mockImplementationOnce(() => new Promise((resolve) => { resolveList = resolve; }));
    const { result, rerender } = renderHook(() => useSongwriter(), { wrapper });
    // The initial mount kicked off the slow listDrafts above; before it
    // resolves, the user disconnects.
    storage.status = 'disconnected';
    storage.store = null;
    rerender();
    await waitFor(() => expect(result.current.drafts).toHaveLength(0));
    // Now the stale request resolves — it must be ignored.
    resolveList([{ id: 'd-1', title: 'Drive Tune', content: 'Title: Drive Tune\n', catalogStatus: 'draft', createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-01T00:00:00Z' }]);
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current.drafts).toHaveLength(0);
  });

  // Review finding #3: `sourceOf` must consult every id ever seen as
  // Drive-backed, not the live `driveDrafts` list — which can be emptied by
  // an intervening disconnect while the store is later null again (e.g. a
  // second, transient 'error' after reconnecting was itself interrupted).
  // Simulated here by going connected -> disconnected (clears the list, by
  // design) -> store null again with a non-clearing status, then calling
  // updateContent for the id that was Drive's all along.
  it('updateContent still recognizes a Drive-backed id after the live list has been cleared by a disconnect', async () => {
    const { result, rerender } = renderHook(() => useSongwriter(), { wrapper });
    await waitFor(() => expect(result.current.drafts.find((d) => d.id === 'd-1')).toBeTruthy());

    // Disconnect: driveDrafts intentionally clears.
    storage.status = 'disconnected';
    storage.store = null;
    rerender();
    await waitFor(() => expect(result.current.drafts).toHaveLength(0));

    // Store never comes back this session (still null), but status moves to
    // 'error' rather than staying 'disconnected' — updateContent must still
    // route 'd-1' to Drive (and fail loudly, since store is null) rather
    // than silently falling through to the Firestore service, which never
    // had a document for this id.
    storage.status = 'error';
    rerender();

    await expect(result.current.updateContent('d-1', 'Title: Updated\n'))
      .rejects.toThrow('Storage is not connected');
    expect(fsService.updateDraftContent).not.toHaveBeenCalled();
  });

  describe('moveDraftToDrive (#481)', () => {
    const fsDraft = { id: 'fs-1', ownerId: 'u', title: 'Stuck', content: 'Title: Stuck\n', source: 'firestore', createdAt: new Date(0), updatedAt: new Date(0) };

    it('creates the Drive draft, then deletes the Firestore one, and reports the new id', async () => {
      fsService.subscribeToDrafts.mockImplementationOnce((_uid: string, cb: (d: unknown[]) => void) => { cb([fsDraft]); return () => {}; });
      const { result } = renderHook(() => useSongwriter(), { wrapper });
      await waitFor(() => expect(result.current.drafts.some((d) => d.id === 'fs-1')).toBe(true));
      let outcome: { id: string; duplicateLeftBehind: boolean } | undefined;
      await act(async () => { outcome = await result.current.moveDraftToDrive('fs-1'); });
      expect(outcome).toEqual({ id: 'd-2', duplicateLeftBehind: false });
      expect(storage.store!.createDraft).toHaveBeenCalledWith('Title: Stuck\n');
      expect(fsService.deleteDraft).toHaveBeenCalledWith('fs-1');
      expect(storage.store!.createDraft.mock.invocationCallOrder[0]).toBeLessThan(fsService.deleteDraft.mock.invocationCallOrder[0]);
      expect(result.current.drafts.some((d) => d.id === 'd-2' && d.source === 'drive')).toBe(true);
    });

    // #484 review: the Drive create succeeded but the Firestore delete threw
    // (permissions blip, transient network error). The draft now genuinely
    // exists in both places — moveDraftToDrive must report that rather than
    // letting the delete's rejection propagate and read as a total failure.
    it('reports a leftover duplicate, but still switches to the new Drive draft, when the create succeeds and the delete fails', async () => {
      fsService.subscribeToDrafts.mockImplementationOnce((_uid: string, cb: (d: unknown[]) => void) => { cb([fsDraft]); return () => {}; });
      fsService.deleteDraft.mockRejectedValueOnce(new Error('permission-denied'));
      const { result } = renderHook(() => useSongwriter(), { wrapper });
      await waitFor(() => expect(result.current.drafts.some((d) => d.id === 'fs-1')).toBe(true));
      let outcome: { id: string; duplicateLeftBehind: boolean } | undefined;
      await act(async () => { outcome = await result.current.moveDraftToDrive('fs-1'); });
      expect(outcome).toEqual({ id: 'd-2', duplicateLeftBehind: true });
      expect(storage.store!.createDraft).toHaveBeenCalledWith('Title: Stuck\n');
      expect(fsService.deleteDraft).toHaveBeenCalledWith('fs-1');
      // Both copies exist now: the Drive draft is in local state, and the
      // Firestore one hasn't been removed from the subscription's data.
      expect(result.current.drafts.some((d) => d.id === 'd-2' && d.source === 'drive')).toBe(true);
    });

    it('a failed Drive create leaves the Firestore draft untouched', async () => {
      fsService.subscribeToDrafts.mockImplementationOnce((_uid: string, cb: (d: unknown[]) => void) => { cb([fsDraft]); return () => {}; });
      storage.store!.createDraft.mockRejectedValueOnce(new Error('quota'));
      const { result } = renderHook(() => useSongwriter(), { wrapper });
      await waitFor(() => expect(result.current.drafts.some((d) => d.id === 'fs-1')).toBe(true));
      await expect(result.current.moveDraftToDrive('fs-1')).rejects.toThrow('quota');
      expect(fsService.deleteDraft).not.toHaveBeenCalled();
    });

    it('refuses while storage is not connected', async () => {
      storage.store = null;
      storage.status = 'error';
      const { result } = renderHook(() => useSongwriter(), { wrapper });
      await expect(result.current.moveDraftToDrive('fs-1')).rejects.toThrow('not connected');
      expect(fsService.deleteDraft).not.toHaveBeenCalled();
    });

    // #484 smoke: a second tap (or double tap) while the first move is still
    // in flight must not run createDraft twice — that produced two Drive
    // files with the same content plus the Firestore original gone.
    it('two concurrent moveDraftToDrive calls for the same id create one Drive draft and delete Firestore once', async () => {
      fsService.subscribeToDrafts.mockImplementationOnce((_uid: string, cb: (d: unknown[]) => void) => { cb([fsDraft]); return () => {}; });
      let resolveCreate!: (d: { id: string; title: string; content: string; catalogStatus: string; createdAt: string; updatedAt: string }) => void;
      storage.store!.createDraft.mockImplementationOnce(() => new Promise((resolve) => { resolveCreate = resolve; }));
      const { result } = renderHook(() => useSongwriter(), { wrapper });
      await waitFor(() => expect(result.current.drafts.some((d) => d.id === 'fs-1')).toBe(true));

      let outcome1: { id: string; duplicateLeftBehind: boolean } | undefined;
      let outcome2: { id: string; duplicateLeftBehind: boolean } | undefined;
      await act(async () => {
        const p1 = result.current.moveDraftToDrive('fs-1').then((r) => { outcome1 = r; });
        const p2 = result.current.moveDraftToDrive('fs-1').then((r) => { outcome2 = r; });
        resolveCreate({ id: 'd-2', title: 'Stuck', content: 'Title: Stuck\n', catalogStatus: 'draft', createdAt: '', updatedAt: '' });
        await Promise.all([p1, p2]);
      });

      expect(storage.store!.createDraft).toHaveBeenCalledTimes(1);
      expect(fsService.deleteDraft).toHaveBeenCalledTimes(1);
      expect(outcome1).toEqual({ id: 'd-2', duplicateLeftBehind: false });
      expect(outcome2).toEqual({ id: 'd-2', duplicateLeftBehind: false });
    });
  });
});
