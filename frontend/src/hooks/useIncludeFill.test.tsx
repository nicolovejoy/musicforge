// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { createScoreMirror, InMemoryScoreMirror, type MirroredScore } from '@/storage/scoreMirror';

const ctx = vi.hoisted(() => ({
  mirror: null as unknown,
  renderSwitch: true,
  user: { uid: 'uid-1' } as { uid: string } | null,
  store: { __store: true } as unknown,
  profile: null as { lastImportedRelease?: { ordinal: number; tag: string } } | null,
}));
vi.mock('@/contexts/MirrorContext', () => ({ useScoreMirror: () => ctx.mirror }));
vi.mock('@/contexts/RenderSwitchContext', () => ({ useRenderSwitch: () => ctx.renderSwitch }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: ctx.user }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: ctx.store }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: ctx.profile }) }));
vi.mock('@/services/releaseDownload', () => ({ downloadReleaseZip: vi.fn() }));
const seedFn = vi.hoisted(() => vi.fn());
vi.mock('@/utils/includeFillLogic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/includeFillLogic')>()),
  seedMirrorFromRelease: seedFn,
}));

import { useIncludeStamp, useReleaseSeed, type MirrorSyncs } from './useIncludeFill';
import { readFillMarker, writeFillMarker } from '@/utils/includeFillLogic';

const HELD = { ordinal: 2, tag: 'bundle-2' };

describe('useReleaseSeed', () => {
  let mirror: InMemoryScoreMirror;
  beforeEach(() => {
    mirror = new InMemoryScoreMirror();
    ctx.mirror = mirror;
    ctx.renderSwitch = true;
    ctx.user = { uid: 'uid-1' };
    ctx.store = { __store: true };
    ctx.profile = { lastImportedRelease: HELD };
    localStorage.clear();
    seedFn.mockReset();
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('fills once per release: a re-list in flight waits on the same fill, a later one declines', async () => {
    let finish!: () => void;
    seedFn.mockImplementation(() => new Promise((r) => { finish = () => r({ marker: { ordinal: 2, includeVersion: 'inc-2' }, scores: 3 }); }));
    const { result } = renderHook(() => useReleaseSeed());
    const listing = { mirror, listed: [] };
    const first = result.current(listing);
    expect(first).not.toBeNull();
    expect(seedFn).toHaveBeenCalledWith(HELD, [], expect.objectContaining({ mirror }));
    expect(result.current(listing)).toBe(first);
    finish();
    await first;
    expect(readFillMarker('uid-1')).toEqual({ ordinal: 2, includeVersion: 'inc-2' });
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('filled this device from bundle-2'));
    expect(result.current(listing)).toBeNull();
    expect(seedFn).toHaveBeenCalledTimes(1);
  });

  it('declines when the decision is not fill (switch off, marker current, other mirror)', () => {
    const { result, rerender } = renderHook(() => useReleaseSeed());
    expect(result.current({ mirror: new InMemoryScoreMirror(), listed: [] })).toBeNull();
    ctx.renderSwitch = false;
    rerender();
    expect(result.current({ mirror, listed: [] })).toBeNull();
    ctx.renderSwitch = true;
    writeFillMarker('uid-1', { ordinal: 2, includeVersion: 'inc-2' });
    rerender();
    expect(result.current({ mirror, listed: [] })).toBeNull();
    expect(seedFn).not.toHaveBeenCalled();
  });

  it('logs a skip and writes no marker on failure', async () => {
    seedFn.mockRejectedValue(new Error('404'));
    const { result } = renderHook(() => useReleaseSeed());
    await result.current({ mirror, listed: [] });
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining('fill skipped'));
    expect(readFillMarker('uid-1')).toBeNull();
  });

  it('runs on the last listing when the profile arrives after it', async () => {
    seedFn.mockResolvedValue({ marker: { ordinal: 2, includeVersion: 'inc-2' }, scores: 1 });
    ctx.profile = null;
    const { result, rerender } = renderHook(() => useReleaseSeed());
    expect(result.current({ mirror, listed: [] })).toBeNull();
    expect(seedFn).not.toHaveBeenCalled();
    ctx.profile = { lastImportedRelease: HELD };
    rerender();
    await waitFor(() => expect(seedFn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(readFillMarker('uid-1')).toEqual({ ordinal: 2, includeVersion: 'inc-2' }));
  });

  it('does nothing for an aborted listing', () => {
    const controller = new AbortController();
    controller.abort();
    const { result } = renderHook(() => useReleaseSeed());
    expect(result.current({ mirror, listed: [], signal: controller.signal })).toBeNull();
    expect(seedFn).not.toHaveBeenCalled();
  });
});

describe('useIncludeStamp (#916)', () => {
  const ly = (n: number, over: Partial<MirroredScore> = {}): MirroredScore => ({
    key: `drv:${n}`, fileId: `${n}`, form: 'lilypond', version: `sha-${n}`, updatedAt: 't', text: 'x', ...over,
  });
  const syncs = (count: number, ...fetchedKeys: string[]): MirrorSyncs => ({ count, fetchedKeys });
  let mirror: InMemoryScoreMirror;
  let info: MockInstance<typeof console.info>;
  const stampLines = () => info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('stamp:'));
  const reads = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[0]);

  beforeEach(async () => {
    mirror = new InMemoryScoreMirror();
    await mirror.putScores([ly(1), ly(2), ly(3, { includeVersion: 'old' })]);
    ctx.mirror = mirror;
    ctx.renderSwitch = true;
    ctx.user = { uid: 'uid-1' };
    ctx.store = { __store: true };
    ctx.profile = { lastImportedRelease: HELD };
    localStorage.clear();
    writeFillMarker('uid-1', { ordinal: 2, includeVersion: 'inc-2' });
    info = vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  /** Mounted after one sync; resolves once the first (full) pass has reported. */
  async function afterFullPass(first: MirrorSyncs = syncs(1)) {
    const hook = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: first } });
    await waitFor(() => expect(stampLines()).toHaveLength(1));
    return hook;
  }

  it('waits for a completed sync, then the first pass for the mirror is a full one', async () => {
    const listHeads = vi.spyOn(mirror, 'listHeads');
    const { rerender } = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: syncs(0) } });
    await new Promise((r) => setTimeout(r, 10));
    expect(listHeads).not.toHaveBeenCalled();
    // The sync fetched only drv:1, yet drv:2 (fetched before the marker existed) is stamped too.
    rerender({ s: syncs(1, 'drv:1') });
    await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: full pass, 2 stamped']));
    expect(listHeads).toHaveBeenCalledTimes(1);
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:2'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:3'))!.includeVersion).toBe('old');
  });

  it('a pass that stamps nothing prints nothing, and reads only the heads with no includeVersion (#959)', async () => {
    const quiet = new InMemoryScoreMirror();
    await quiet.putScores([ly(1, { includeVersion: 'inc-2' }), ly(2, { includeVersion: 'old' }), ly(3, { form: 'barstock' })]);
    ctx.mirror = quiet;
    const getScore = vi.spyOn(quiet, 'getScore');
    const { rerender } = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: syncs(1) } });
    // The full pass: only the BarStock score is read (its head cannot tell the form), nothing is stamped.
    await waitFor(() => expect(reads(getScore)).toEqual(['drv:3']));
    await new Promise((r) => setTimeout(r, 20));
    expect(stampLines()).toEqual([]);
    // A keys pass that stamps nothing is as quiet.
    rerender({ s: syncs(2, 'drv:2') });
    await waitFor(() => expect(reads(getScore)).toEqual(['drv:3', 'drv:2']));
    await new Promise((r) => setTimeout(r, 20));
    expect(stampLines()).toEqual([]);
    getScore.mockRestore();
    expect((await quiet.getScore('drv:2'))!.includeVersion).toBe('old');
    // The quiet full pass was still recorded: a later sync's score gets a keys pass, and its line.
    await quiet.putScores([ly(4)]);
    rerender({ s: syncs(3, 'drv:2', 'drv:4') });
    await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: read 1 score, 1 stamped']));
  });

  it('a score a sync rewrites after the full pass listed it as stamped is stamped by the keys pass (#959)', async () => {
    const realHeads = mirror.listHeads.bind(mirror);
    const listHeads = vi.spyOn(mirror, 'listHeads').mockImplementationOnce(async () => {
      const heads = await realHeads(); // drv:3 reads as stamped here
      // The sync's write (mirrorSync.ts): new bytes for drv:3, so its includeVersion is dropped.
      await mirror.fillScore(ly(3, { version: 'sha-new' }));
      return heads;
    });
    const { rerender } = await afterFullPass();
    expect(stampLines()).toEqual(['[import] stamp: full pass, 2 stamped']);
    expect((await mirror.getScore('drv:3'))!.includeVersion).toBeUndefined();
    // That sync ends and logs the key it wrote (useCatalog).
    rerender({ s: syncs(2, 'drv:3') });
    await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: full pass, 2 stamped', '[import] stamp: read 1 score, 1 stamped']));
    expect(await mirror.getScore('drv:3')).toMatchObject({ version: 'sha-new', includeVersion: 'inc-2' });
    expect(listHeads).toHaveBeenCalledTimes(1);
  });

  it('a later sync that fetched nothing reads nothing from the mirror', async () => {
    const { rerender } = await afterFullPass(syncs(1, 'drv:1'));
    const spies = (['getScore', 'listHeads', 'mergeScoreFields', 'findByChartId'] as const).map((m) => vi.spyOn(mirror, m));
    rerender({ s: syncs(2, 'drv:1') });
    rerender({ s: syncs(3, 'drv:1') });
    await new Promise((r) => setTimeout(r, 20));
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(stampLines()).toHaveLength(1);
  });

  it('a later sync reads exactly the keys it fetched', async () => {
    const { rerender } = await afterFullPass(syncs(1, 'drv:1'));
    await mirror.putScores([ly(4), ly(5), ly(6)]); // 6 is unstamped but was not fetched by this sync
    const getScore = vi.spyOn(mirror, 'getScore');
    const listHeads = vi.spyOn(mirror, 'listHeads');
    rerender({ s: syncs(2, 'drv:1', 'drv:4', 'drv:5') });
    await waitFor(() => expect(stampLines()).toHaveLength(2));
    expect(stampLines()[1]).toBe('[import] stamp: read 2 scores, 2 stamped');
    expect(reads(getScore)).toEqual(['drv:4', 'drv:5']);
    expect(listHeads).not.toHaveBeenCalled();
    getScore.mockRestore();
    expect((await mirror.getScore('drv:4'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:6'))!.includeVersion).toBeUndefined();
  });

  it('a re-render with the same syncs does not stamp the same keys again', async () => {
    const { rerender } = await afterFullPass(syncs(1, 'drv:1'));
    const getScore = vi.spyOn(mirror, 'getScore');
    ctx.profile = { lastImportedRelease: { ...HELD } };
    ctx.store = { __store: 'reconnected' };
    rerender({ s: syncs(1, 'drv:1') });
    await new Promise((r) => setTimeout(r, 20));
    expect(getScore).not.toHaveBeenCalled();
  });

  it('keys that arrive while a pass runs are stamped when it ends, not lost', async () => {
    // The full pass stalls on its listing.
    const realHeads = mirror.listHeads.bind(mirror);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const listHeads = vi.spyOn(mirror, 'listHeads').mockImplementation(async () => { const heads = await realHeads(); await gate; return heads; });
    const { rerender } = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: syncs(1) } });
    await waitFor(() => expect(listHeads).toHaveBeenCalledTimes(1));
    // Two syncs complete meanwhile; their scores are not in the listing the pass holds.
    await mirror.putScores([ly(7), ly(8)]);
    const getScore = vi.spyOn(mirror, 'getScore');
    rerender({ s: syncs(2, 'drv:7') });
    rerender({ s: syncs(3, 'drv:7', 'drv:8') });
    await new Promise((r) => setTimeout(r, 10));
    expect(reads(getScore)).toEqual([]); // dropped while the pass runs
    release();
    await waitFor(() => expect(stampLines()).toHaveLength(2));
    expect(stampLines()).toEqual(['[import] stamp: full pass, 2 stamped', '[import] stamp: read 2 scores, 2 stamped']);
    expect(reads(getScore).slice(-2)).toEqual(['drv:7', 'drv:8']);
    expect(listHeads).toHaveBeenCalledTimes(1);
    getScore.mockRestore();
    expect((await mirror.getScore('drv:7'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:8'))!.includeVersion).toBe('inc-2');
  });

  it('a pass that fails keeps its keys for the next sync', async () => {
    const { rerender } = await afterFullPass();
    await mirror.putScores([ly(4), ly(5)]);
    const getScore = vi.spyOn(mirror, 'getScore').mockRejectedValueOnce(new Error('idb'));
    rerender({ s: syncs(2, 'drv:4') });
    await waitFor(() => expect(stampLines()).toContain('[import] stamp: skipped, idb'));
    rerender({ s: syncs(3, 'drv:4', 'drv:5') });
    await waitFor(() => expect(stampLines()).toHaveLength(2));
    getScore.mockRestore();
    expect((await mirror.getScore('drv:4'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:5'))!.includeVersion).toBe('inc-2');
  });

  it('a pass that fails looks once more when syncs landed while it ran, and does not spin when none did', async () => {
    const { rerender } = await afterFullPass();
    await mirror.putScores([ly(4), ly(5)]);
    let fail!: (e: Error) => void;
    const getScore = vi.spyOn(mirror, 'getScore').mockImplementationOnce(() => new Promise((_r, reject) => { fail = reject; }));
    rerender({ s: syncs(2, 'drv:4') });
    await waitFor(() => expect(getScore).toHaveBeenCalledTimes(1));
    rerender({ s: syncs(3, 'drv:4', 'drv:5') }); // lands while the pass that will fail runs
    fail(new Error('idb'));
    await waitFor(() => expect(stampLines()).toEqual([
      '[import] stamp: full pass, 2 stamped', '[import] stamp: skipped, idb', '[import] stamp: read 2 scores, 2 stamped',
    ]));
    // A failure with nothing new behind it is not retried until the next sync.
    getScore.mockClear();
    getScore.mockRejectedValue(new Error('idb'));
    await mirror.putScores([ly(6)]);
    rerender({ s: syncs(4, 'drv:4', 'drv:5', 'drv:6') });
    await waitFor(() => expect(stampLines()).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 30));
    expect(getScore).toHaveBeenCalledTimes(1);
    expect(stampLines()).toHaveLength(4);
  });

  it('keys logged without a count bump (a sync whose listing was replaced) are stamped', async () => {
    const { rerender } = await afterFullPass(syncs(1, 'drv:1'));
    await mirror.putScores([ly(4)]);
    rerender({ s: syncs(1, 'drv:1', 'drv:4') });
    await waitFor(async () => expect((await mirror.getScore('drv:4'))!.includeVersion).toBe('inc-2'));
    expect(stampLines()[1]).toBe('[import] stamp: read 1 score, 1 stamped');
  });

  it('a first pass that throws is not recorded: the next sync runs a full pass', async () => {
    const listHeads = vi.spyOn(mirror, 'listHeads').mockRejectedValueOnce(new Error('idb'));
    const { rerender } = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: syncs(1) } });
    await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: skipped, idb']));
    rerender({ s: syncs(2) });
    await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: skipped, idb', '[import] stamp: full pass, 2 stamped']));
    expect(listHeads).toHaveBeenCalledTimes(2);
  });

  describe('on the IndexedDB mirror, whose plain methods never throw', () => {
    const failOnce = (method: 'get' | 'getAll' | 'put') =>
      vi.spyOn(IDBObjectStore.prototype, method).mockImplementationOnce(() => { throw new Error('disk'); });
    let idb: ReturnType<typeof createScoreMirror>;
    beforeEach(async () => {
      idb = createScoreMirror('stamp-' + Math.random());
      await idb.putScores([ly(1), ly(2), ly(3, { includeVersion: 'old' })]);
      ctx.mirror = idb;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it('a first pass whose listing fails is not recorded as done: the next sync runs the full pass', async () => {
      failOnce('getAll');
      const { rerender } = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: syncs(1) } });
      await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: skipped, disk']));
      // The next sync fetched nothing, yet the scores fetched before the marker are still owed a full pass.
      rerender({ s: syncs(2) });
      await waitFor(() => expect(stampLines()).toEqual(['[import] stamp: skipped, disk', '[import] stamp: full pass, 2 stamped']));
      expect((await idb.getScore('drv:1'))!.includeVersion).toBe('inc-2');
      expect((await idb.getScore('drv:2'))!.includeVersion).toBe('inc-2');
    });

    it.each([
      ['read', 'get'],
      ['merge', 'put'],
    ] as const)('a later pass whose %s fails keeps its keys for the next sync', async (_what, method) => {
      const { rerender } = await afterFullPass();
      await idb.putScores([ly(4)]);
      failOnce(method);
      rerender({ s: syncs(2, 'drv:4') });
      await waitFor(() => expect(stampLines()).toContain('[import] stamp: skipped, disk'));
      await new Promise((r) => setTimeout(r, 20));
      expect(stampLines()).toHaveLength(2); // no retry with nothing new
      expect((await idb.getScore('drv:4'))!.includeVersion).toBeUndefined();
      rerender({ s: syncs(3, 'drv:4') });
      await waitFor(() => expect(stampLines()).toHaveLength(3));
      expect(stampLines()[2]).toBe('[import] stamp: read 1 score, 1 stamped');
      expect((await idb.getScore('drv:4'))!.includeVersion).toBe('inc-2');
    });

    it('a score whose version moved is a skip, not a failure: the pass is done and its key is not held', async () => {
      const { rerender } = await afterFullPass();
      await idb.putScores([ly(4), ly(5)]);
      // A sync stores new bytes for drv:4 between the stamp's read and its merge.
      const merge = idb.strict!.mergeScoreFields;
      vi.spyOn(idb.strict!, 'mergeScoreFields').mockImplementationOnce(async (updates) => {
        await idb.putScores([ly(4, { version: 'sha-new' })]);
        return merge(updates);
      });
      rerender({ s: syncs(2, 'drv:4', 'drv:5') });
      await waitFor(() => expect(stampLines()).toHaveLength(2));
      expect(stampLines()[1]).toBe('[import] stamp: read 2 scores, 1 stamped');
      const get = vi.spyOn(IDBObjectStore.prototype, 'get');
      rerender({ s: syncs(3, 'drv:4', 'drv:5') });
      await new Promise((r) => setTimeout(r, 20));
      expect(get).not.toHaveBeenCalled(); // a sync that fetched nothing still reads nothing
      expect(stampLines()).toHaveLength(2);
    });
  });

  it('another mirror starts with a full pass of its own', async () => {
    const { rerender } = await afterFullPass(syncs(1, 'drv:1'));
    const other = new InMemoryScoreMirror();
    await other.putScores([ly(1), ly(2)]);
    ctx.mirror = other;
    rerender({ s: syncs(1, 'drv:1') });
    await waitFor(() => expect(stampLines()).toHaveLength(2));
    expect(stampLines()[1]).toBe('[import] stamp: full pass, 2 stamped');
  });

  it('does not stamp off the switch or without a marker for the held release', async () => {
    const listHeads = vi.spyOn(mirror, 'listHeads');
    ctx.renderSwitch = false;
    const { rerender } = renderHook(({ s }: { s: MirrorSyncs }) => useIncludeStamp(s), { initialProps: { s: syncs(1, 'drv:1') } });
    ctx.renderSwitch = true;
    localStorage.clear();
    rerender({ s: syncs(2, 'drv:1') });
    await new Promise((r) => setTimeout(r, 10));
    expect(listHeads).not.toHaveBeenCalled();
  });
});
