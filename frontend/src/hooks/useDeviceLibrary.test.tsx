// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { InMemoryScoreMirror, releaseKeyOf, type MirroredScore } from '@/storage/scoreMirror';
import type { CatalogStatus } from './catalogStatusLogic';
import type { ChartProviders } from '@/components/setlistPrefetch';
import type { SongSummary } from '@/types/catalog';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';

const ctx = vi.hoisted(() => ({
  mirror: null as unknown,
  user: { uid: 'uid-1' } as { uid: string } | null,
}));
vi.mock('@/contexts/MirrorContext', () => ({ useScoreMirror: () => ctx.mirror }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: ctx.user }) }));
const fetchers = vi.hoisted(() => ({ fetchCore: vi.fn(), fetchIncludeZip: vi.fn(), fetchForm: vi.fn() }));
vi.mock('@/services/deviceLibraryFetch', () => fetchers);
const telemetry = vi.hoisted(() => ({ trackLibraryFill: vi.fn(), trackLibrarySkipped: vi.fn(), trackHeldCopyRefresh: vi.fn() }));
vi.mock('@/services/telemetry', () => telemetry);
// jsdom's Uint8Array is another realm's, and Node's SubtleCrypto.digest refuses it on
// some Node versions (the useIncludeStamp.import.test.tsx failure on the laptop): the
// pass's hash check runs on node:crypto here. runLibraryPass's own tests cover WebCrypto.
vi.mock('@/utils/bundleHash', () => ({
  sha256Hex: async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'),
}));

import { useDeviceLibrary } from './useDeviceLibrary';

const IV1 = 'aaaaaaaaaaa1';
const IV2 = 'aaaaaaaaaaa2';
const text = (n: number, rev = 0) => `% core ${n} rev ${rev}`;
const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
const canthelpForm = parseCoreForm(canthelp)!;
const formOf = (sha: string): CoreForm => ({ ...canthelpForm, coreSha256: sha });
const row = (n: number, rev = 0): SongSummary =>
  ({ title: `Song ${n}`, chart_id: `neonscribe/song-${n}`, chart_sha256: hashOf(text(n, rev)) } as unknown as SongSummary);
const providersOf = (includeVersion: string): ChartProviders => ({ standard: { includeVersion } } as ChartProviders);

/** Every Core the tests name, by hash. */
const coreBytes = new Map<string, Uint8Array>();
for (let n = 1; n <= 120; n++) for (let rev = 0; rev <= 1; rev++) coreBytes.set(hashOf(text(n, rev)), new TextEncoder().encode(text(n, rev)));

interface Props { hostedRows: readonly SongSummary[]; providers: ChartProviders | undefined; status: CatalogStatus; enabled: boolean }
/** A rerender that names no `enabled` keeps the loop on. */
type RerenderProps = Omit<Props, 'enabled'> & { enabled?: boolean };

describe('useDeviceLibrary', () => {
  let mirror: InMemoryScoreMirror;
  let info: MockInstance<typeof console.info>;
  const libraryLines = () => info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[library]'));
  const formLines = () => info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[forms]'));
  const relKeys = async () => (await mirror.listHeads()).map((h) => h.key).filter((k) => k.startsWith('rel:')).sort();
  const ROWS = [row(1), row(2), row(3)];

  beforeEach(async () => {
    mirror = new InMemoryScoreMirror();
    // The Include sets are held already: the tests count Core fetches.
    await mirror.putInclude({ includeVersion: IV1, files: { 'Include/a.ily': 'a' } });
    await mirror.putInclude({ includeVersion: IV2, files: { 'Include/a.ily': 'b' } });
    ctx.mirror = mirror;
    ctx.user = { uid: 'uid-1' };
    fetchers.fetchCore.mockReset().mockImplementation(async (sha: string) => coreBytes.get(sha) ?? null);
    fetchers.fetchIncludeZip.mockReset().mockResolvedValue(null);
    fetchers.fetchForm.mockReset().mockImplementation(async (sha: string) => formOf(sha));
    localStorage.clear();
    telemetry.trackLibraryFill.mockReset();
    telemetry.trackLibrarySkipped.mockReset();
    info = vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const mount = (initial: Partial<Props> = {}) => {
    const defaults: Props = { hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: true };
    const hook = renderHook((p: Props) => useDeviceLibrary(p), { initialProps: { ...defaults, ...initial } });
    return { ...hook, rerender: (p: RerenderProps) => hook.rerender({ enabled: true, ...p }) };
  };
  const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

  it('runs no pass without a mirror', async () => {
    ctx.mirror = null;
    const { result } = mount();
    await settle();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    expect(fetchers.fetchIncludeZip).not.toHaveBeenCalled();
    expect(result.current.lastFetch).toBeNull();
    expect(libraryLines()).toEqual([]);
  });

  it('runs no pass until the catalog is live', async () => {
    const listHeads = vi.spyOn(mirror, 'listHeads');
    const { rerender, result } = mount({ status: 'loading' });
    await settle();
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'cached' });
    await settle();
    expect(listHeads).not.toHaveBeenCalled();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    expect(fetchers.fetchCore).toHaveBeenCalledTimes(3);
    expect(listHeads).toHaveBeenCalledTimes(1);
  });

  it('runs no pass without an Include version', async () => {
    mount({ providers: undefined });
    await settle();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
  });

  it('runs no pass on an empty row list', async () => {
    const held: MirroredScore = {
      key: releaseKeyOf('neonscribe/song-1'), chartId: 'neonscribe/song-1', fileId: '', form: 'lilypond',
      version: hashOf(text(1)), updatedAt: '', text: text(1), includeVersion: IV1,
    };
    await mirror.putScores([held]);
    const deleteScores = vi.spyOn(mirror, 'deleteScores');
    mount({ hostedRows: [] });
    await settle();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    expect(deleteScores).not.toHaveBeenCalled();
    expect(await relKeys()).toEqual(['rel:neonscribe/song-1']);
  });

  it('fills, logs one line, and reports the fetch', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    expect(libraryLines()).toHaveLength(1);
    expect(libraryLines()[0]).toMatch(/^\[library\] fill: 3 fetched \(0 changed\), 0 restamped, 0 removed, 0 missing, Include aaaaaaaaaaa1, /);
    expect(result.current.lastFetch!.result).toMatchObject({ fetched: 3, replaced: 0, missing: 0, firstFill: true });
    expect(await relKeys()).toEqual(['rel:neonscribe/song-1', 'rel:neonscribe/song-2', 'rel:neonscribe/song-3']);
    // The fetchers are handed the pass's abort signal.
    expect(fetchers.fetchCore).toHaveBeenCalledWith(hashOf(text(1)), expect.any(AbortSignal));
  });

  it('logs nothing and reports nothing for a pass that changed nothing', async () => {
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    fetchers.fetchCore.mockClear();
    const listHeads = vi.spyOn(mirror, 'listHeads');
    // Same content, a new array: one more pass, which finds everything current.
    rerender({ hostedRows: [...ROWS], providers: providersOf(IV1), status: 'live' });
    await waitFor(() => expect(listHeads).toHaveBeenCalledTimes(1));
    await settle();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    expect(libraryLines()).toHaveLength(1);
    expect(result.current.lastFetch?.seq).toBe(1);
  });

  it("runs again when a row's hash changes", async () => {
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    fetchers.fetchCore.mockClear();
    rerender({ hostedRows: [row(1), row(2, 1), row(3)], providers: providersOf(IV1), status: 'live' });
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(2));
    expect(fetchers.fetchCore).toHaveBeenCalledTimes(1);
    expect(fetchers.fetchCore).toHaveBeenCalledWith(hashOf(text(2, 1)), expect.any(AbortSignal));
    expect(libraryLines()[1]).toMatch(/^\[library\] update: 1 fetched \(1 changed\)/);
    expect((await mirror.getScore('rel:neonscribe/song-2'))!.version).toBe(hashOf(text(2, 1)));
  });

  it('runs again when the Include version changes', async () => {
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    rerender({ hostedRows: ROWS, providers: providersOf(IV2), status: 'live' });
    await waitFor(() => expect(libraryLines()).toHaveLength(2));
    expect(libraryLines()[1]).toMatch(/^\[library\] update: 0 fetched \(0 changed\), 3 restamped, .* Include aaaaaaaaaaa2, /);
    expect((await mirror.getScore('rel:neonscribe/song-1'))!.includeVersion).toBe(IV2);
    expect(result.current.lastFetch?.seq).toBe(1); // nothing fetched: not reported
  });

  it('does not retry a failed pass on a re-render with the same inputs', async () => {
    const listHeads = vi.spyOn(mirror, 'listHeads').mockRejectedValueOnce(new Error('idb'));
    const { result, rerender } = mount();
    await waitFor(() => expect(libraryLines()).toEqual(['[library] skipped: idb']));
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
    rerender({ hostedRows: ROWS, providers: { ...providersOf(IV1) }, status: 'live' });
    await settle();
    expect(listHeads).toHaveBeenCalledTimes(1);
    expect(libraryLines()).toHaveLength(1);
    expect(result.current.lastFetch).toBeNull();
    // A new row list is a new attempt.
    rerender({ hostedRows: [...ROWS], providers: providersOf(IV1), status: 'live' });
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
  });

  describe('telemetry', () => {
    it('sends one library_fill for a first fill, with the counts and the Include version', async () => {
      const { result } = mount();
      await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
      expect(telemetry.trackLibraryFill).toHaveBeenCalledTimes(1);
      expect(telemetry.trackLibraryFill).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'fill', fetched: 3, changed: 0, restamped: 0, removed: 0, missing: 0, includeVersion: IV1, includeFetched: false, ms: expect.any(Number),
      }));
      expect(telemetry.trackLibrarySkipped).not.toHaveBeenCalled();
    });

    it('sends one library_fill for an update that fetched something', async () => {
      const { result, rerender } = mount();
      await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
      rerender({ hostedRows: [row(1), row(2, 1), row(3)], providers: providersOf(IV1), status: 'live' });
      await waitFor(() => expect(result.current.lastFetch?.seq).toBe(2));
      expect(telemetry.trackLibraryFill).toHaveBeenCalledTimes(2);
      expect(telemetry.trackLibraryFill).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'update', fetched: 1, changed: 1 }));
    });

    it('sends nothing for an update that did nothing', async () => {
      const { result, rerender } = mount();
      await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
      const listHeads = vi.spyOn(mirror, 'listHeads');
      rerender({ hostedRows: [...ROWS], providers: providersOf(IV1), status: 'live' });
      await waitFor(() => expect(listHeads).toHaveBeenCalledTimes(1));
      await settle();
      expect(telemetry.trackLibraryFill).toHaveBeenCalledTimes(1); // the first fill only
    });

    it('a Core the bucket does not hold yet reports once, not on every load', async () => {
      fetchers.fetchCore.mockImplementation(async (sha: string) => (sha === hashOf(text(3)) ? null : coreBytes.get(sha) ?? null));
      const { result, rerender } = mount();
      await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
      expect(telemetry.trackLibraryFill).toHaveBeenCalledTimes(1);
      expect(telemetry.trackLibraryFill).toHaveBeenLastCalledWith(expect.objectContaining({ fetched: 2, missing: 1 }));
      // Two more loads: the missing Core is planned again, fetches nothing, and is not news.
      for (let load = 0; load < 2; load++) {
        const listHeads = vi.spyOn(mirror, 'listHeads');
        rerender({ hostedRows: [...ROWS], providers: providersOf(IV1), status: 'live' });
        await waitFor(() => expect(listHeads).toHaveBeenCalled());
        await settle();
        listHeads.mockRestore();
      }
      expect(telemetry.trackLibraryFill).toHaveBeenCalledTimes(1);
    });

    it('sends one library_skipped with the message for a failed pass', async () => {
      vi.spyOn(mirror, 'listHeads').mockRejectedValueOnce(new Error('idb'));
      mount();
      await waitFor(() => expect(telemetry.trackLibrarySkipped).toHaveBeenCalledTimes(1));
      expect(telemetry.trackLibrarySkipped).toHaveBeenCalledWith({ message: 'idb' });
      expect(telemetry.trackLibraryFill).not.toHaveBeenCalled();
    });

    it('sends nothing for a pass a sign-out aborted', async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      fetchers.fetchCore.mockImplementation(async (sha: string) => { await gate; return coreBytes.get(sha) ?? null; });
      const { rerender } = mount();
      await waitFor(() => expect(fetchers.fetchCore).toHaveBeenCalledTimes(3));
      ctx.user = null;
      ctx.mirror = null;
      rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
      release();
      await settle();
      expect(telemetry.trackLibraryFill).not.toHaveBeenCalled();
      expect(telemetry.trackLibrarySkipped).not.toHaveBeenCalled();
    });

    it('a throwing telemetry call neither breaks the app nor the fill', async () => {
      telemetry.trackLibraryFill.mockImplementation(() => { throw new Error('beacon'); });
      const { result } = mount();
      await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
      expect(await relKeys()).toHaveLength(3);
    });
  });

  it('a change during a pass is picked up when it ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const realHeads = mirror.listHeads.bind(mirror);
    const listHeads = vi.spyOn(mirror, 'listHeads').mockImplementationOnce(async () => { const h = await realHeads(); await gate; return h; });
    const { result, rerender } = mount();
    await waitFor(() => expect(listHeads).toHaveBeenCalledTimes(1));
    rerender({ hostedRows: [row(1), row(2), row(3, 1)], providers: providersOf(IV1), status: 'live' });
    await settle();
    expect(listHeads).toHaveBeenCalledTimes(1); // one pass at a time
    release();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(2));
    expect(listHeads).toHaveBeenCalledTimes(2);
    expect(libraryLines()[1]).toMatch(/^\[library\] update: 1 fetched \(1 changed\)/);
    expect((await mirror.getScore('rel:neonscribe/song-3'))!.version).toBe(hashOf(text(3, 1)));
  });

  it('a new sign-in forgets the last fetch, and its own fetch reports a higher seq', async () => {
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    // Another user signs in: a new uid and a new, empty mirror.
    const other = new InMemoryScoreMirror();
    await other.putInclude({ includeVersion: IV1, files: { 'Include/a.ily': 'a' } });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const realHeads = other.listHeads.bind(other);
    vi.spyOn(other, 'listHeads').mockImplementationOnce(async () => { const h = await realHeads(); await gate; return h; });
    ctx.user = { uid: 'uid-2' };
    ctx.mirror = other;
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
    expect(result.current.lastFetch).toBeNull();
    release();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(2));
    expect(await other.getScore('rel:neonscribe/song-1')).toBeDefined();
  });

  it('a sign-out during a pass logs nothing', async () => {
    const signals: AbortSignal[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    fetchers.fetchCore.mockImplementation(async (sha: string, signal: AbortSignal) => {
      signals.push(signal);
      await gate;
      return coreBytes.get(sha) ?? null;
    });
    const putScores = vi.spyOn(mirror, 'putScores');
    const { result, rerender } = mount();
    await waitFor(() => expect(fetchers.fetchCore).toHaveBeenCalledTimes(3));
    ctx.user = null;
    ctx.mirror = null;
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
    expect(signals.every((s) => s.aborted)).toBe(true);
    release();
    await settle();
    expect(putScores).not.toHaveBeenCalled();
    expect(libraryLines()).toEqual([]);
    expect(result.current.lastFetch).toBeNull();
  });

  it('runs no pass while disabled', async () => {
    mount({ enabled: false });
    await settle();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    expect(libraryLines()).toEqual([]);
    expect(await relKeys()).toEqual([]);
  });

  it('a running pass is aborted when disabled: it writes nothing more and logs no line', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    fetchers.fetchCore.mockImplementation(async (sha: string) => { await held; return coreBytes.get(sha) ?? null; });
    const { rerender } = mount();
    await waitFor(() => expect(fetchers.fetchCore).toHaveBeenCalled());
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: false });
    release();
    await settle();
    expect(libraryLines()).toEqual([]);
    expect(await relKeys()).toEqual([]);
  });

  it('enabled again runs a pass from the latest rows', async () => {
    const { rerender } = mount({ enabled: false });
    await settle();
    const later = [row(1), row(2, 1), row(3)];
    rerender({ hostedRows: later, providers: providersOf(IV1), status: 'live', enabled: false });
    await settle();
    rerender({ hostedRows: later, providers: providersOf(IV1), status: 'live', enabled: true });
    await waitFor(() => expect(libraryLines()).toHaveLength(1));
    expect(libraryLines()[0]).toMatch(/^\[library\] fill: 3 fetched/);
    expect(fetchers.fetchCore).toHaveBeenCalledWith(hashOf(text(2, 1)), expect.anything());
  });

  it('enabled again after a finished pass runs one pass for the rows that changed while off', async () => {
    const { rerender } = mount();
    await waitFor(() => expect(libraryLines()).toHaveLength(1));
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: false });
    fetchers.fetchCore.mockClear();
    const later = [row(1), row(2, 1), row(3)];
    rerender({ hostedRows: later, providers: providersOf(IV1), status: 'live', enabled: false });
    await settle();
    expect(libraryLines()).toHaveLength(1);
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    rerender({ hostedRows: later, providers: providersOf(IV1), status: 'live', enabled: true });
    await waitFor(() => expect(libraryLines()).toHaveLength(2));
    expect(libraryLines()[1]).toMatch(/^\[library\] update: 1 fetched \(1 changed\)/);
    expect(fetchers.fetchCore).toHaveBeenCalledTimes(1);
    expect(fetchers.fetchCore).toHaveBeenCalledWith(hashOf(text(2, 1)), expect.anything());
  });

  it('off then on while the aborted pass unwinds: one pass runs, under the new session', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const signals: AbortSignal[] = [];
    fetchers.fetchCore.mockImplementation(async (sha: string, signal: AbortSignal) => {
      signals.push(signal);
      await held;
      return coreBytes.get(sha) ?? null;
    });
    const { rerender } = mount();
    await waitFor(() => expect(fetchers.fetchCore).toHaveBeenCalled());
    const firstRound = signals.length;
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: false });
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: true });
    release();
    await waitFor(() => expect(libraryLines()).toHaveLength(1));
    expect(libraryLines()[0]).toMatch(/^\[library\] fill: 3 fetched/);
    expect(await relKeys()).toHaveLength(3);
    await settle();
    expect(libraryLines()).toHaveLength(1);
    expect(signals.slice(0, firstRound).every((s) => s.aborted)).toBe(true);
    expect(signals.slice(firstRound).length).toBeGreaterThan(0);
    expect(signals.slice(firstRound).every((s) => !s.aborted)).toBe(true);
  });

  it('reads no last fetch while disabled, and the same one again when enabled', async () => {
    const { result, rerender } = mount();
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    const before = result.current.lastFetch;
    fetchers.fetchCore.mockClear();
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: false });
    expect(result.current.lastFetch).toBeNull();
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: true });
    await settle();
    expect(result.current.lastFetch).toEqual(before);
    expect(result.current.lastFetch?.seq).toBe(1);
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
  });

  it('disabled after a finished pass, then enabled with the same rows: nothing is fetched again', async () => {
    const { rerender } = mount();
    await waitFor(() => expect(libraryLines()).toHaveLength(1));
    const calls = fetchers.fetchCore.mock.calls.length;
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: false });
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: true });
    await settle();
    expect(fetchers.fetchCore.mock.calls.length).toBe(calls);
    expect(await relKeys()).toHaveLength(3);
  });

  it('disabled after a failed pass, then enabled with the same rows: one pass runs again', async () => {
    vi.spyOn(mirror, 'listHeads').mockRejectedValueOnce(new Error('idb'));
    const { result, rerender } = mount();
    await waitFor(() => expect(libraryLines()).toEqual(['[library] skipped: idb']));
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: false });
    await settle();
    expect(fetchers.fetchCore).not.toHaveBeenCalled();
    rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live', enabled: true });
    await waitFor(() => expect(result.current.lastFetch?.seq).toBe(1));
    expect(libraryLines()).toHaveLength(2);
    expect(libraryLines()[1]).toMatch(/^\[library\] fill: 3 fetched/);
    expect(await relKeys()).toHaveLength(3);
  });

  describe('the form pass', () => {
    const rowHashes = (rows: readonly SongSummary[]) => rows.map((r) => r.chart_sha256 as string).sort();

    it('runs after the Core pass: the held forms equal the rows, and one [forms] line is logged', async () => {
      const { result } = mount();
      await waitFor(() => expect(formLines()).toHaveLength(1));
      expect([...(await mirror.listFormKeys())].sort()).toEqual(rowHashes(ROWS));
      expect(formLines()[0]).toMatch(/^\[forms\] 3 fetched, 0 missing, 0 removed, /);
      expect(libraryLines()).toHaveLength(1);
      expect(libraryLines()[0]).toMatch(/^\[library\] fill: 3 fetched \(0 changed\), 0 restamped, 0 removed, 0 missing, Include aaaaaaaaaaa1, /);
      expect(result.current.lastFetch?.seq).toBe(1); // Core passes only
      expect(fetchers.fetchForm).toHaveBeenCalledWith(hashOf(text(1)), expect.any(AbortSignal));
    });

    it('never fails the fill: forms that all reject leave the Core pass as it was, and nothing is reported as skipped', async () => {
      fetchers.fetchForm.mockReset().mockRejectedValue(new Error('network'));
      const { result } = mount();
      await waitFor(() => expect(formLines()).toHaveLength(1));
      expect(formLines()[0]).toMatch(/^\[forms\] 0 fetched, 3 missing, 0 removed, /);
      expect(result.current.lastFetch?.seq).toBe(1);
      expect(libraryLines()).toHaveLength(1);
      expect(libraryLines()[0]).toMatch(/^\[library\] fill: 3 fetched/);
      expect(telemetry.trackLibrarySkipped).not.toHaveBeenCalled();
      expect(await relKeys()).toHaveLength(3);
    });

    it('fetches nothing more on a rerender with the same inputs, or with the same rows in a new array', async () => {
      const { rerender } = mount();
      await waitFor(() => expect(formLines()).toHaveLength(1));
      fetchers.fetchForm.mockClear();
      rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
      await settle();
      const listHeads = vi.spyOn(mirror, 'listHeads');
      rerender({ hostedRows: [...ROWS], providers: providersOf(IV1), status: 'live' });
      await waitFor(() => expect(listHeads).toHaveBeenCalledTimes(1));
      await settle();
      expect(fetchers.fetchForm).not.toHaveBeenCalled();
      expect(formLines()).toHaveLength(1);
    });

    it('runs nothing while disabled', async () => {
      mount({ enabled: false });
      await settle();
      expect(fetchers.fetchForm).not.toHaveBeenCalled();
      expect(await mirror.listFormKeys()).toEqual([]);
    });

    it('runs no form pass after a Core pass that threw', async () => {
      vi.spyOn(mirror, 'listHeads').mockRejectedValueOnce(new Error('idb'));
      mount();
      await waitFor(() => expect(libraryLines()).toEqual(['[library] skipped: idb']));
      await settle();
      expect(fetchers.fetchForm).not.toHaveBeenCalled();
      expect(formLines()).toEqual([]);
    });

    it('a sign-out during the form pass logs no [forms] line and no skip', async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      fetchers.fetchForm.mockImplementation(async (sha: string) => { await gate; return formOf(sha); });
      const { rerender } = mount();
      await waitFor(() => expect(fetchers.fetchForm).toHaveBeenCalled());
      ctx.user = null;
      ctx.mirror = null;
      rerender({ hostedRows: ROWS, providers: providersOf(IV1), status: 'live' });
      release();
      await settle();
      expect(formLines()).toEqual([]);
      expect(libraryLines()).toHaveLength(1);
      expect(telemetry.trackLibrarySkipped).not.toHaveBeenCalled();
    });

    it('new rows during a form pass: the next Core pass runs before the form pass fetches a second slice', async () => {
      const many = Array.from({ length: 120 }, (_, i) => row(i + 1));
      const events: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      fetchers.fetchCore.mockImplementation(async (sha: string) => { events.push(`core:${sha}`); return coreBytes.get(sha) ?? null; });
      fetchers.fetchForm.mockImplementation(async (sha: string) => { events.push(`form:${sha}`); await gate; return formOf(sha); });
      const { rerender } = mount({ hostedRows: many });
      await waitFor(() => expect(fetchers.fetchForm).toHaveBeenCalled());
      const changed = hashOf(text(2, 1));
      rerender({ hostedRows: many.map((r, i) => (i === 1 ? row(2, 1) : r)), providers: providersOf(IV1), status: 'live' });
      await settle();
      expect(events.includes(`core:${changed}`)).toBe(false); // one pass at a time
      release();
      await waitFor(() => expect(events.includes(`core:${changed}`)).toBe(true));
      const before = events.slice(0, events.indexOf(`core:${changed}`));
      expect(before.filter((e) => e.startsWith('form:'))).toHaveLength(50); // the first slice, no second
      await waitFor(() => expect(formLines().length).toBeGreaterThanOrEqual(2));
      expect((await mirror.listFormKeys()).length).toBe(120);
      expect(await mirror.getForm(changed)).toBeDefined();
      expect(await mirror.getForm(hashOf(text(2)))).toBeUndefined(); // the replaced Core's form is dropped
    });
  });
});
