// @vitest-environment happy-dom
//
// #291 — what `useCatalog` REPORTS when the backend is unreachable.
//
// The fallback itself is old (`cf8d864`, three weeks before the outage this
// issue was filed from) and is not what was missing. What was missing is any
// way for the rest of the app to know it happened, so a session serving a
// week-old snapshot looked exactly like a healthy one, and a session with no
// snapshot at all looked like a session still loading. Both are pinned here.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { api } from '@/services/api';
import { getCachedCatalog, putCachedCatalog } from '@/services/catalogCache';
import { useCatalog } from './useCatalog';
import type { SongSummary, Instrument } from '@/types/catalog';

vi.mock('@/services/api', () => ({
  api: { getCatalog: vi.fn() },
}));

vi.mock('@/services/catalogCache', () => ({
  getCachedCatalog: vi.fn(),
  putCachedCatalog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  onSnapshot: vi.fn(() => vi.fn()),
}));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ status: 'disconnected', store: null, version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(), mutate: vi.fn() }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

const instrument: Instrument = {
  id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble',
};

const songs: SongSummary[] = [
  { title: 'All of Me', default_key: 'c' },
  { title: 'Autumn Leaves', default_key: 'gm' },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCachedCatalog).mockResolvedValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useCatalog status (#291)', () => {
  it('starts loading and reports live once the fetch lands', async () => {
    vi.mocked(api.getCatalog).mockResolvedValue({ songs, total: songs.length });
    const { result } = renderHook(() => useCatalog(instrument));

    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('live'));
    expect(result.current.catalog).toHaveLength(2);
  });

  it('reports cached — not live — when the fetch fails and a snapshot answers', async () => {
    vi.mocked(api.getCatalog).mockRejectedValue(new Error('Failed to fetch catalog'));
    vi.mocked(getCachedCatalog).mockResolvedValue({ songs, providers: undefined });

    const { result } = renderHook(() => useCatalog(instrument));

    await waitFor(() => expect(result.current.status).toBe('cached'));
    // The fallback still works — that half was never broken.
    expect(result.current.catalog).toHaveLength(2);
    // And a failed fetch must never overwrite the good snapshot with nothing.
    expect(putCachedCatalog).not.toHaveBeenCalled();
  });

  it('reports unavailable when the fetch fails with no snapshot to fall back to', async () => {
    vi.mocked(api.getCatalog).mockRejectedValue(new Error('Failed to fetch catalog'));
    vi.mocked(getCachedCatalog).mockResolvedValue(null);

    const { result } = renderHook(() => useCatalog(instrument));

    await waitFor(() => expect(result.current.status).toBe('unavailable'));
    expect(result.current.catalog).toEqual([]);
  });

  it('clears the degraded status when a later fetch succeeds', async () => {
    vi.mocked(api.getCatalog).mockRejectedValueOnce(new Error('503'));
    vi.mocked(getCachedCatalog).mockResolvedValue({ songs, providers: undefined });

    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.status).toBe('cached'));

    vi.mocked(api.getCatalog).mockResolvedValue({ songs, total: songs.length });
    await act(async () => { await result.current.retry(); });

    await waitFor(() => expect(result.current.status).toBe('live'));
  });

  it('retry re-fetches and can recover an unavailable session', async () => {
    vi.mocked(api.getCatalog).mockRejectedValueOnce(new Error('503'));
    const { result } = renderHook(() => useCatalog(instrument));
    await waitFor(() => expect(result.current.status).toBe('unavailable'));
    expect(api.getCatalog).toHaveBeenCalledTimes(1);

    vi.mocked(api.getCatalog).mockResolvedValue({ songs, total: songs.length });
    await act(async () => { await result.current.retry(); });

    expect(api.getCatalog).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current.status).toBe('live'));
    expect(result.current.catalog).toHaveLength(2);
  });

  it('does not report an outage before any fetch has been attempted', async () => {
    const { result } = renderHook(() => useCatalog(null));
    await act(async () => { await Promise.resolve(); });
    expect(api.getCatalog).not.toHaveBeenCalled();
    expect(result.current.status).toBe('loading');
  });
});
