// @vitest-environment jsdom
// The held copy refresh as the device library loop runs it: after a Core pass
// that resolved, with everything on, and once per pass, listing and store.
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredChart } from '@/storage/driveTypes';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { SongSummary } from '@/types/catalog';
import { NO_OPEN_CHARTS, type OpenCharts } from '@/utils/heldCopyRefreshLogic';

const ctx = vi.hoisted(() => ({ mirror: null as unknown, user: { uid: 'uid-1' } as { uid: string } | null }));
vi.mock('@/contexts/MirrorContext', () => ({ useScoreMirror: () => ctx.mirror }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: ctx.user }) }));
const fetchers = vi.hoisted(() => ({ fetchCore: vi.fn(), fetchIncludeZip: vi.fn(), fetchForm: vi.fn() }));
vi.mock('@/services/deviceLibraryFetch', () => fetchers);
const telemetry = vi.hoisted(() => ({ trackLibraryFill: vi.fn(), trackLibrarySkipped: vi.fn(), trackHeldCopyRefresh: vi.fn() }));
vi.mock('@/services/telemetry', () => telemetry);
// As in useDeviceLibrary.test.tsx: jsdom's Uint8Array and Node's SubtleCrypto do not always agree.
vi.mock('@/utils/bundleHash', () => ({
  sha256Hex: async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'),
}));

import { useDeviceLibrary, type HeldCopiesInput } from './useDeviceLibrary';

const IV = 'aaaaaaaaaaa1';
const AT = '2026-11-21T10:00:00.000Z';
const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
const oldText = (n: number) => `% song ${n}, as imported\n`;
const newText = (n: number) => `% song ${n}, corrected\n`;
const chartIdOf = (n: number) => `neonscribe/song-${n}`;
const row = (n: number): SongSummary =>
  ({ title: `Song ${n}`, chart_id: chartIdOf(n), chart_sha256: hashOf(newText(n)) } as unknown as SongSummary);
const ROWS = [row(1), row(2)];
const providers = { standard: { includeVersion: IV } } as ChartProviders;

describe('useDeviceLibrary: the held copy refresh', () => {
  let mirror: InMemoryScoreMirror;
  let store: InMemoryChartStore;
  let listed: StoredChart[];
  let update: MockInstance<InMemoryChartStore['updateImportedChart']>;
  let info: MockInstance<typeof console.info>;
  let onRefreshed: ReturnType<typeof vi.fn<() => void>>;
  const heldLines = () => info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[held]'));

  beforeEach(async () => {
    mirror = new InMemoryScoreMirror();
    await mirror.putInclude({ includeVersion: IV, files: { 'Include/a.ily': 'a' } });
    listed = [1, 2].map((n) => ({
      id: `f${n}`, title: `Song ${n}`, format: 'lilypond' as const, chartId: chartIdOf(n), sha256: hashOf(oldText(n)), updatedAt: AT, createdAt: AT,
    }));
    store = new InMemoryChartStore({ charts: listed });
    // The device's own copies, as the Drive sync left them.
    await mirror.putScores([1, 2].map((n) => ({
      key: `drv:f${n}`, chartId: chartIdOf(n), fileId: `f${n}`, form: 'lilypond' as const, version: hashOf(oldText(n)), updatedAt: AT, text: oldText(n),
    })));
    ctx.mirror = mirror;
    ctx.user = { uid: 'uid-1' };
    fetchers.fetchCore.mockReset().mockImplementation(async (sha: string) => {
      const n = [1, 2].find((i) => hashOf(newText(i)) === sha);
      return n ? new TextEncoder().encode(newText(n)) : null;
    });
    fetchers.fetchIncludeZip.mockReset().mockResolvedValue(null);
    fetchers.fetchForm.mockReset().mockResolvedValue(null);
    localStorage.clear();
    update = vi.spyOn(store, 'updateImportedChart');
    info = vi.spyOn(console, 'info').mockImplementation(() => {});
    onRefreshed = vi.fn<() => void>();
    telemetry.trackHeldCopyRefresh.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  const heldOf = (over: Partial<HeldCopiesInput> = {}): HeldCopiesInput => ({
    renderOnDevice: true, switchOn: true, store, listed, open: () => NO_OPEN_CHARTS, onRefreshed, ...over,
  });
  interface Props { hostedRows: readonly SongSummary[]; enabled: boolean; heldCopies?: HeldCopiesInput }
  const mount = (initial: Partial<Props> = {}) =>
    renderHook((p: Props) => useDeviceLibrary({ ...p, providers, status: 'live' }), {
      initialProps: { hostedRows: ROWS, enabled: true, heldCopies: heldOf(), ...initial },
    });
  const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
  const tagOf = async (n: number) => (await store.listCharts())[n - 1].sha256;

  it('after the Core pass, rewrites the unchanged copies, logs one line and asks for a re-list once', async () => {
    mount();
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(2);
    expect(await store.getChartText('f1')).toBe(newText(1));
    expect(await tagOf(2)).toBe(hashOf(newText(2)));
    expect(await mirror.getScore('drv:f1')).toMatchObject({ version: hashOf(newText(1)), text: newText(1), includeVersion: IV });
    expect(heldLines()).toHaveLength(1);
    expect(heldLines()[0]).toMatch(/^\[held\] 2 refreshed, 0 failed, 0 edited, 0 untagged, /);
  });

  it('runs nothing when the caller hands it no Drive', async () => {
    mount({ heldCopies: undefined });
    await settle();
    expect(update).not.toHaveBeenCalled();
    expect(heldLines()).toEqual([]);
  });

  it.each([
    ['the heldCopyRefresh switch off', { switchOn: false }],
    ['render on device off', { renderOnDevice: false }],
    ['Drive not connected', { store: null }],
    ['no Drive listing from this session', { listed: null }],
  ] as const)('runs nothing with %s', async (_name, over) => {
    const listHeads = vi.spyOn(mirror, 'listHeads');
    mount({ heldCopies: heldOf(over) });
    await settle();
    expect(update).not.toHaveBeenCalled();
    expect(onRefreshed).not.toHaveBeenCalled();
    expect(listHeads).toHaveBeenCalledTimes(1); // the Core pass's own
  });

  it('runs nothing with the device library off', async () => {
    mount({ enabled: false });
    await settle();
    expect(update).not.toHaveBeenCalled();
  });

  it('runs nothing after a Core pass that failed', async () => {
    fetchers.fetchIncludeZip.mockResolvedValue(null);
    await mirror.putInclude({ includeVersion: 'ffffffffffff', files: {} });
    const bare = new InMemoryScoreMirror(); // no Include set: the pass throws
    await bare.putScores([{ key: 'drv:f1', chartId: chartIdOf(1), fileId: 'f1', form: 'lilypond', version: hashOf(oldText(1)), updatedAt: AT, text: oldText(1) }]);
    ctx.mirror = bare;
    mount();
    await settle();
    expect(update).not.toHaveBeenCalled();
  });

  it('runs when Drive lists after the Core pass has settled', async () => {
    const { rerender } = mount({ heldCopies: heldOf({ listed: null }) });
    await settle();
    expect(update).not.toHaveBeenCalled();
    rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf() });
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(2);
    expect(fetchers.fetchCore).toHaveBeenCalledTimes(2); // no second Core pass
  });

  it('runs again on the next synced listing, for a device copy that was behind Drive', async () => {
    // The device has not caught up with f2's listed file yet.
    await mirror.putScores([{ ...(await mirror.getScore('drv:f2'))!, updatedAt: '2026-11-01T00:00:00.000Z' }]);
    const { rerender } = mount();
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
    expect(await tagOf(2)).toBe(hashOf(oldText(2)));
    // The re-list's sync brings f2 in, and the caller hands over that listing.
    await mirror.putScores([{ ...(await mirror.getScore('drv:f2'))!, updatedAt: AT }]);
    rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf({ listed: await store.listCharts() }) });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(await tagOf(2)).toBe(hashOf(newText(2)));
  });

  it('does not run twice for the same pass, listing and store', async () => {
    const held = heldOf();
    const { rerender } = mount({ heldCopies: held });
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    const listHeads = vi.spyOn(mirror, 'listHeads');
    rerender({ hostedRows: ROWS, enabled: true, heldCopies: { ...held } });
    rerender({ hostedRows: ROWS, enabled: true, heldCopies: { ...held, open: () => NO_OPEN_CHARTS } });
    await settle();
    expect(listHeads).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('a failed write is not tried again until something changes, then is', async () => {
    update.mockRejectedValueOnce(new Error('network error'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { rerender } = mount();
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    await settle();
    expect(update).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(heldLines()[0]).toMatch(/^\[held\] 1 refreshed, 1 failed, /);
    // The re-list the refresh asked for: the copy that failed is written, and nothing else.
    rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf({ listed: await store.listCharts() }) });
    await waitFor(() => expect(update).toHaveBeenCalledTimes(3));
    expect(await tagOf(1)).toBe(hashOf(newText(1)));
    expect(await tagOf(2)).toBe(hashOf(newText(2)));
  });

  it('leaves a copy whose Drive file changed since the listing, and the line says so', async () => {
    const stale = listed.map((c) => ({ ...c }));
    store.changeBehindListing('f1', { updatedAt: '2026-12-20T08:00:00.000Z' });
    mount({ heldCopies: heldOf({ listed: stale }) });
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
    expect(await tagOf(1)).toBe(hashOf(oldText(1)));
    expect(await tagOf(2)).toBe(hashOf(newText(2)));
    expect(heldLines()[0]).toMatch(/^\[held\] 1 refreshed, 0 failed, 0 edited, 0 untagged, 1 changed in Drive, /);
  });

  it('leaves the chart on screen, read when the refresh runs', async () => {
    const open = (): OpenCharts => ({ fileIds: ['f1'], chartIds: [] });
    mount({ heldCopies: heldOf({ open }) });
    await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(1);
    expect(await tagOf(1)).toBe(hashOf(oldText(1)));
    expect(await tagOf(2)).toBe(hashOf(newText(2)));
  });

  it('a sign-out during the refresh logs nothing and asks for no re-list', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const real = InMemoryChartStore.prototype.updateImportedChart.bind(store); // `store.updateImportedChart` is the spy
    update.mockImplementation(async (id, input, opts) => { await gate; return real(id, input, opts); });
    const { rerender } = mount();
    await waitFor(() => expect(update).toHaveBeenCalled());
    ctx.user = null;
    rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf() });
    release();
    await settle();
    expect(onRefreshed).not.toHaveBeenCalled();
    expect(heldLines()).toEqual([]);
  });
  describe('the held_copy_refresh beacon', () => {
    const ZEROS = { refreshed: '0', failed: '0', changed: '0', edited: '0', untagged: '0', notReady: '0', open: '0' };
    const sent = () => telemetry.trackHeldCopyRefresh.mock.calls.map((c) => c[0]);

    it('sends one per finished pass: the counts as strings, nothing that names a chart', async () => {
      mount();
      await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
      await settle();
      expect(sent()).toEqual([{ ...ZEROS, refreshed: '2' }]);
      expect(JSON.stringify(sent())).not.toMatch(/f1|f2|Song|neonscribe/);
    });

    it('sends a pass that wrote nothing, which logs no line', async () => {
      // Both copies already carry the catalog's hash.
      listed = listed.map((c, i) => ({ ...c, sha256: hashOf(newText(i + 1)) }));
      mount({ heldCopies: heldOf({ listed }) });
      await waitFor(() => expect(sent()).toEqual([ZEROS]));
      expect(update).not.toHaveBeenCalled();
      expect(heldLines()).toEqual([]);
    });

    it('sends the copies left alone', async () => {
      const open = (): OpenCharts => ({ fileIds: ['f1'], chartIds: [] });
      mount({ heldCopies: heldOf({ open }) });
      await waitFor(() => expect(sent()).toEqual([{ ...ZEROS, refreshed: '1', open: '1' }]));
    });

    it('sends the reason of a pass Drive refused, then nothing for the passes that no longer start', async () => {
      const { DriveError } = await import('@/storage/driveTypes');
      update.mockRejectedValue(new DriveError('unauthorized', 'no'));
      const { rerender } = mount();
      await waitFor(() => expect(sent()).toHaveLength(1));
      expect(sent()[0]).toMatchObject({ refreshed: '0', stopped: 'refused' });
      expect(Number(sent()[0].failed)).toBeGreaterThan(0);
      rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf({ listed: [...listed] }) });
      await settle();
      expect(sent()).toHaveLength(1);
    });

    it.each([
      ['the heldCopyRefresh switch off', { switchOn: false }],
      ['render on device off', { renderOnDevice: false }],
      ['Drive not connected', { store: null }],
      ['no Drive listing from this session', { listed: null }],
      ['a Drive that lists no chart', { listed: [] }],
    ] as const)('sends nothing with %s', async (_name, over) => {
      mount({ heldCopies: heldOf(over) });
      await settle();
      expect(sent()).toEqual([]);
    });

    it('sends nothing when the caller hands it no Drive, or the device library is off', async () => {
      mount({ heldCopies: undefined });
      mount({ enabled: false });
      await settle();
      expect(sent()).toEqual([]);
    });

    it('sends nothing for a pass that could not read the device', async () => {
      const { rerender } = mount({ heldCopies: heldOf({ listed: null }) });
      await settle(); // the Core pass, and no refresh yet
      vi.spyOn(mirror, 'listHeads').mockRejectedValue(new Error('idb'));
      rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf() });
      await waitFor(() => expect(info.mock.calls.map((c) => String(c[0]))).toContain('[held] skipped: idb'));
      expect(sent()).toEqual([]);
    });

    it('sends nothing after a sign-out during the refresh', async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const real = InMemoryChartStore.prototype.updateImportedChart.bind(store);
      update.mockImplementation(async (id, input, opts) => { await gate; return real(id, input, opts); });
      const { rerender } = mount();
      await waitFor(() => expect(update).toHaveBeenCalled());
      ctx.user = null;
      rerender({ hostedRows: ROWS, enabled: true, heldCopies: heldOf() });
      release();
      await settle();
      expect(sent()).toEqual([]);
    });

    it('a beacon that throws is never the refresh\'s failure', async () => {
      telemetry.trackHeldCopyRefresh.mockImplementation(() => { throw new Error('beacon'); });
      mount();
      await waitFor(() => expect(onRefreshed).toHaveBeenCalledTimes(1));
      expect(update).toHaveBeenCalledTimes(2);
    });
  });
});
