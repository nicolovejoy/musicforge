// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { BundleFormatError } from '@/utils/bundle';
import { CONNECT_DRIVE_TO_IMPORT } from '@/utils/bundleCopy';

const calls = vi.hoisted(() => ({ order: [] as string[], mirror: null as object | null, switchOn: false }));
const mutate = vi.fn();
const storage = { store: {} as object | null, mutate };
const trackDone = vi.fn();
const trackFailed = vi.fn();
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/contexts/MirrorContext', () => ({ useScoreMirror: () => calls.mirror }));
vi.mock('@/contexts/RenderSwitchContext', () => ({ useRenderSwitch: () => calls.switchOn }));
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: [], importSetlist: vi.fn() }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null, setLastImportedRelease: async () => { calls.order.push('profile'); } }) }));
vi.mock('@/utils/includeFillLogic', () => ({ writeFillMarker: () => { calls.order.push('marker'); return true; } }));
vi.mock('@/services/telemetry', () => ({
  trackBundleImportDone: (e: unknown) => trackDone(e),
  trackBundleImportFailed: (e: unknown) => trackFailed(e),
}));

import { useBundleImport } from './useBundleImport';

describe('useBundleImport crumbs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storage.store = {};
    calls.order = []; calls.mirror = null; calls.switchOn = false;
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  it('rethrows a failed import unchanged and reports it', async () => {
    const err = new BundleFormatError('bad zip');
    mutate.mockRejectedValue(err);
    const { result } = renderHook(() => useBundleImport());
    await expect(result.current(new Uint8Array(), { shelf: [], expectedReleaseTag: 'bundle-2' })).rejects.toBe(err);
    expect(trackFailed).toHaveBeenCalledWith(expect.objectContaining({ release: 'bundle-2', errorKind: 'format' }));
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^\[import\] failed after \d+ s: bad zip$/));
  });

  it('reports Drive not connected as no-drive', async () => {
    storage.store = null;
    const { result } = renderHook(() => useBundleImport());
    await expect(result.current(new Uint8Array(), { shelf: [] })).rejects.toThrow(CONNECT_DRIVE_TO_IMPORT);
    const arg = trackFailed.mock.calls[0][0];
    expect(arg.errorKind).toBe('no-drive');
    expect(arg.release).toBeUndefined();
  });

  it('reports a successful import', async () => {
    mutate.mockResolvedValue({ added: 5, revised: 1, skipped: 2, setlistIds: [], setlistsKept: [], missing: [], release: { ordinal: 2, tag: 'bundle-2', publishedAt: '' } });
    const { result } = renderHook(() => useBundleImport());
    await result.current(new Uint8Array(), { shelf: [] });
    expect(trackDone).toHaveBeenCalledWith(expect.objectContaining({ release: 'bundle-2', added: 5, revised: 1, skipped: 2 }));
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/^\[import\] bundle-2: 5 added, 1 revised, 2 skipped in \d+ s$/));
  });

  it('a throwing crumb never replaces the original import error', async () => {
    const err = new BundleFormatError('bad zip');
    mutate.mockRejectedValue(err);
    trackFailed.mockImplementation(() => { throw new Error('beacon broke'); });
    const { result } = renderHook(() => useBundleImport());
    await expect(result.current(new Uint8Array(), { shelf: [] })).rejects.toBe(err);
  });

  it('a throwing done crumb does not fail a finished import', async () => {
    mutate.mockResolvedValue({ added: 1, revised: 0, skipped: 0, setlistIds: [], setlistsKept: [], missing: [], release: { ordinal: 2, tag: 'bundle-2', publishedAt: '' } });
    trackDone.mockImplementation(() => { throw new Error('beacon broke'); });
    const { result } = renderHook(() => useBundleImport());
    const out = await result.current(new Uint8Array(), { shelf: [] });
    expect(out.result.added).toBe(1);
  });

  it('writes the device fill marker before the profile write', async () => {
    calls.mirror = {}; calls.switchOn = true;
    mutate.mockResolvedValue({ added: 1, revised: 0, skipped: 0, setlistIds: [], setlistsKept: [], missing: [], includeVersion: 'inc-2', release: { ordinal: 2, tag: 'bundle-2', publishedAt: '' } });
    const { result } = renderHook(() => useBundleImport());
    await result.current(new Uint8Array(), { shelf: [] });
    expect(calls.order).toEqual(['marker', 'profile']);
  });

  it('does nothing for a second import while one runs, and takes the next once it ends', async () => {
    let finish: (v: unknown) => void = () => {};
    mutate.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = renderHook(() => useBundleImport());
    const second = renderHook(() => useBundleImport());
    const running = first.result.current(new Uint8Array(), { shelf: [] });
    await expect(second.result.current(new Uint8Array(), { shelf: [] })).rejects.toThrow(/already running/);
    // The refused call wrote nothing and was not counted as a failed import.
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(trackFailed).not.toHaveBeenCalled();
    finish({ added: 1, revised: 0, skipped: 0, setlistIds: [], setlistsKept: [], missing: [] });
    await running;
    mutate.mockResolvedValueOnce({ added: 1, revised: 0, skipped: 0, setlistIds: [], setlistsKept: [], missing: [] });
    await expect(second.result.current(new Uint8Array(), { shelf: [] })).resolves.toBeTruthy();
  });

  it('releases the lock when an import fails', async () => {
    mutate.mockRejectedValueOnce(new Error('drive down'));
    const { result } = renderHook(() => useBundleImport());
    await expect(result.current(new Uint8Array(), { shelf: [] })).rejects.toThrow('drive down');
    mutate.mockResolvedValueOnce({ added: 1, revised: 0, skipped: 0, setlistIds: [], setlistsKept: [], missing: [] });
    await expect(result.current(new Uint8Array(), { shelf: [] })).resolves.toBeTruthy();
  });

  it('records the release only after the run that finishes, not after one cut off partway', async () => {
    calls.mirror = {}; calls.switchOn = true;
    mutate
      .mockRejectedValueOnce(new Error('drive down'))
      .mockResolvedValueOnce({ added: 2, revised: 0, skipped: 1, setlistIds: [], setlistsKept: [], missing: [], includeVersion: 'inc-2', release: { ordinal: 2, tag: 'bundle-2', publishedAt: '' } });
    const { result } = renderHook(() => useBundleImport());
    await expect(result.current(new Uint8Array(), { shelf: [] })).rejects.toThrow('drive down');
    expect(calls.order).toEqual([]);
    await result.current(new Uint8Array(), { shelf: [] });
    expect(calls.order).toEqual(['marker', 'profile']);
  });
});
