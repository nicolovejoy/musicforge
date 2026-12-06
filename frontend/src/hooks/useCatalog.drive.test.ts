// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), onSnapshot: vi.fn(() => () => {}), query: vi.fn(), where: vi.fn() }));
vi.mock('@/services/catalogCache', () => ({ getCachedCatalog: vi.fn(async () => null), putCachedCatalog: vi.fn(async () => {}) }));
const apiSongs = [{ title: 'Lush Life', default_key: 'af', format: 'standard' }];
vi.mock('@/services/api', () => ({ api: { getCatalog: vi.fn(async () => ({ songs: apiSongs, providers: {} })) } }));

const storage = vi.hoisted(() => ({
  status: 'connected' as string, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn(),
  store: null as { listCharts: () => Promise<unknown[]>; listCollections: () => Promise<unknown[]> } | null,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'uid-1' } }) }));

import { useCatalog } from './useCatalog';
import type { Instrument } from '@/types/catalog';

// A stable reference, not a literal recreated per render: `useCatalog`'s
// existing "fetch catalog" effect depends on `instrument` by identity
// (pre-existing, unrelated to Drive merge), and the mocked `api.getCatalog`
// below returns a fresh `providers: {}` object every call. A literal passed
// inline to `useCatalog(...)` inside the renderHook callback is a NEW object
// on every render, which reflow-triggers that effect every render and races
// this file's own storage-version effect. Every sibling useCatalog test file
// already hoists its instrument the same way.
const instrument: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

const originalStore = {
  listCharts: vi.fn(async () => [{ id: 'f1', title: 'Blue Bossa', format: 'pdf-upload', createdAt: '', updatedAt: '' }]),
  listCollections: vi.fn(async () => [] as unknown[]),
};

// Each test mutates `storage` in place (that's how these mocks simulate a
// live status/store change without remounting StorageContext); reset it so
// one test's ending state can't leak into the next.
beforeEach(() => {
  storage.status = 'connected';
  storage.version = 0;
  storage.store = originalStore;
  originalStore.listCharts.mockClear();
  originalStore.listCharts.mockImplementation(async () => [{ id: 'f1', title: 'Blue Bossa', format: 'pdf-upload', createdAt: '', updatedAt: '' }]);
});

describe('useCatalog with Drive', () => {
  it('merges Drive charts into the catalog', async () => {
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog.map((s) => s.title)).toEqual(['Blue Bossa', 'Lush Life']));
    expect(result.current.catalog[0]).toMatchObject({ song_id: 'drv:f1', owner_id: 'uid-1' });
  });
  it('re-lists when the storage version changes', async () => {
    const { result, rerender } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog).toHaveLength(2));
    originalStore.listCharts.mockResolvedValueOnce([]);
    storage.version = 1;
    rerender();
    await waitFor(() => expect(result.current.catalog).toHaveLength(1));
  });

  // Review finding #2: a token refresh failure ('error' status, `store` goes
  // null) must not empty the Drive charts the user was already seeing — only
  // an explicit disconnect should.
  it('keeps the last-known Drive charts when status flips to error with store null (token refresh failure)', async () => {
    const { result, rerender } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog).toHaveLength(2));
    storage.status = 'error';
    storage.store = null;
    rerender();
    // Give the effect a tick to (not) run its clear branch, then assert the
    // Drive chart is still merged in.
    await waitFor(() => expect(result.current.catalog.map((s) => s.title)).toEqual(['Blue Bossa', 'Lush Life']));
  });

  it('clears Drive charts when status becomes disconnected (smoke step 5)', async () => {
    const { result, rerender } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog).toHaveLength(2));
    storage.status = 'disconnected';
    storage.store = null;
    rerender();
    await waitFor(() => expect(result.current.catalog).toHaveLength(1));
    expect(result.current.catalog.map((s) => s.title)).toEqual(['Lush Life']);
  });

  it('surfaces a listCharts failure and keeps the last-known Drive charts', async () => {
    const { result, rerender } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.catalog).toHaveLength(2));
    expect(result.current.driveListError).toBeNull();
    originalStore.listCharts.mockRejectedValueOnce(new Error('boom'));
    storage.version = 1;
    rerender();
    await waitFor(() => expect(result.current.driveListError).toBe('boom'));
    expect(result.current.catalog.map((s) => s.title)).toEqual(['Blue Bossa', 'Lush Life']);
  });

  // #491: a stale list failure from just before the connection dropped must
  // not linger alongside (or instead of) the #481 reconnect stripe once
  // status flips to 'error' — the store going null for any reason clears it.
  it('clears a stale list error when status flips to error with store null', async () => {
    originalStore.listCharts.mockRejectedValueOnce(new Error('boom'));
    const { result, rerender } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.driveListError).toBe('boom'));
    storage.status = 'error';
    storage.store = null;
    rerender();
    await waitFor(() => expect(result.current.driveListError).toBeNull());
    // The last-known Drive charts are unaffected by this — only the error is cleared.
    expect(result.current.catalog.map((s) => s.title)).toEqual(['Lush Life']);
  });

  // Chart library stage 1: a setlist row's drv: id the shelf does not hold is
  // only "missing" once this device's Drive list is known.
  describe('driveListed', () => {
    it('is false while the first listing is in flight, true once it resolves', async () => {
      let resolve!: (charts: never[]) => void;
      originalStore.listCharts.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
      const { result } = renderHook(() => useCatalog(instrument));
      expect(result.current.driveListed).toBe(false);
      await act(async () => { resolve([]); });
      expect(result.current.driveListed).toBe(true);
    });
    it('stays true across a version re-list, and on a re-list failure', async () => {
      const { result, rerender } = renderHook(() => useCatalog(instrument));
      await waitFor(() => expect(result.current.driveListed).toBe(true));
      originalStore.listCharts.mockImplementationOnce(() => new Promise(() => {}));
      storage.version = 1;
      rerender();
      expect(result.current.driveListed).toBe(true);
      originalStore.listCharts.mockRejectedValueOnce(new Error('boom'));
      storage.version = 2;
      rerender();
      await waitFor(() => expect(result.current.driveListError).toBe('boom'));
      expect(result.current.driveListed).toBe(true);
    });
    it('is false while a new store\'s first listing is in flight', async () => {
      const { result, rerender } = renderHook(() => useCatalog(instrument));
      await waitFor(() => expect(result.current.driveListed).toBe(true));
      storage.store = { listCharts: vi.fn(() => new Promise<unknown[]>(() => {})), listCollections: vi.fn(async () => [] as unknown[]) };
      rerender();
      expect(result.current.driveListed).toBe(false);
    });
    it('is false while the store is absent for a transient reason', async () => {
      const { result, rerender } = renderHook(() => useCatalog(instrument));
      await waitFor(() => expect(result.current.driveListed).toBe(true));
      storage.status = 'error';
      storage.store = null;
      rerender();
      expect(result.current.driveListed).toBe(false);
      storage.status = 'connecting';
      rerender();
      expect(result.current.driveListed).toBe(false);
    });
    it.each(['disconnected', 'unconfigured'])('is true when status is %s: no store will list', async (status) => {
      storage.status = status;
      storage.store = null;
      const { result } = renderHook(() => useCatalog(instrument));
      expect(result.current.driveListed).toBe(true);
      // Let the catalog fetch settle here, so its re-render cannot land in
      // the next test after `storage` has been reset under this hook.
      await waitFor(() => expect(result.current.catalog).toHaveLength(1));
    });
  });

  it('retryDrive re-lists and clears the error on success', async () => {
    originalStore.listCharts.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.driveListError).toBe('boom'));
    expect(result.current.catalog.map((s) => s.title)).toEqual(['Lush Life']);
    act(() => result.current.retryDrive());
    await waitFor(() => expect(result.current.driveListError).toBeNull());
    expect(result.current.catalog.map((s) => s.title)).toEqual(['Blue Bossa', 'Lush Life']);
  });
});
