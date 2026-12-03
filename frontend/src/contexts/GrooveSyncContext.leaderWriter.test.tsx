// @vitest-environment happy-dom
// #1073: every leader write goes through the one writer. The real provider over
// the real service, with Firestore replaced by an in-memory fake that applies
// writes, so each test asserts what the session doc holds, not only the calls.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { GrooveSyncProvider, useGrooveSync } from './GrooveSyncContext';
import type { Playhead, SharedSong } from '@/services/grooveSyncService';
import { fakeFirestore, type FakeWrite } from '@/test/fakeSessionFirestore';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule);
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));
const mockUser = { uid: 'user1', email: 'test@test.com' };
const mockProfile = { displayName: 'Nico', instrument: 'piano', groups: ['group1'] };
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
vi.mock('./UserProfileContext', () => ({ useUserProfile: () => ({ profile: mockProfile, loading: false }) }));

type Data = Record<string, unknown>;
const DOC = 'groups/group1/session/user1';
const T0 = new Date('2026-11-24T18:00:00Z');

const pdf = (title: string, extra: Partial<SharedSong> = {}): SharedSong =>
  ({ title, concertKey: 'c', source: 'standard', currentPage: 0, ...extra });
const barstock = (title: string): SharedSong =>
  ({ title, concertKey: 'c', source: 'barstock', currentPage: 0, pageCount: 0 });
const playing: Playhead = { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: new Date(0) };

const writes = () => fakeFirestore.writes;
const sessionDoc = () => fakeFirestore.docs.get(DOC);
const docSong = () => sessionDoc()?.currentSong as Data | undefined;
/** True when the write puts `value` in currentSong's `field`, whole map or dotted path. */
const carries = (w: FakeWrite, field: string, value: unknown) =>
  w.data?.[`currentSong.${field}`] === value || (w.data?.currentSong as Data | undefined)?.[field] === value;

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function render() {
  return renderHook(() => useGrooveSync(), {
    wrapper: ({ children }: { children: ReactNode }) => <GrooveSyncProvider>{children}</GrooveSyncProvider>,
  });
}
const mount = () => render().result;
type Hook = ReturnType<typeof mount>;

/** A page turn, as the viewer says it: the same song on another page. */
const turn = (r: Hook, song: SharedSong) => act(() => { void r.current.shareSong('group1', song); });

/** Leading on a three-page A, with a page turn's update issued and held in flight. */
async function leadWithUpdateInFlight() {
  const r = await lead(pdf('A', { pageCount: 3 }));
  const held = fakeFirestore.holdNext('update');
  turn(r, pdf('A', { currentPage: 1, pageCount: 3 }));
  await advance(100);
  expect(writes().map((w) => w.op)).toEqual(['set', 'update']);
  return { r, held };
}
const opsAndFailures = () => writes().map((w) => [w.op, w.failed ?? false]);

/** Mounted, past the first snapshot, and leading on `first`. */
async function lead(first: SharedSong) {
  const r = mount();
  await advance(0);
  await act(async () => { await r.current.shareSong('group1', first); });
  expect(r.current.isLeading).toBe(true);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fakeFirestore.reset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the Groove Sync leader writes through one writer (#1073)', () => {
  it('1. a page turn then a song change inside the window: the doc holds the new song with its own page and count', async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    turn(r, pdf('A', { currentPage: 1, pageCount: 3 }));
    await advance(50);
    await act(async () => { await r.current.shareSong('group1', pdf('B', { pageCount: 2 })); });
    await advance(200);

    expect(docSong()).toMatchObject({ title: 'B', currentPage: 0, pageCount: 2, songSeq: 2 });
    const bWrite = writes().findIndex((w) => carries(w, 'title', 'B'));
    expect(bWrite).toBeGreaterThan(-1);
    expect(writes().slice(bWrite).filter((w) => carries(w, 'pageCount', 3))).toEqual([]);
  });

  it('2. three page turns inside 100 ms are one update, with the last page', async () => {
    const r = await lead(pdf('A', { pageCount: 5 }));
    const before = writes().length;
    turn(r, pdf('A', { currentPage: 1, pageCount: 5 }));
    await advance(30);
    turn(r, pdf('A', { currentPage: 2, pageCount: 5 }));
    await advance(30);
    turn(r, pdf('A', { currentPage: 3, pageCount: 5 }));
    await advance(100);

    const after = writes().slice(before);
    expect(after.map((w) => w.op)).toEqual(['update']);
    expect(docSong()).toMatchObject({ title: 'A', currentPage: 3, pageCount: 5, songSeq: 1 });
  });

  it('3. a song change is written after a microtask, stamps songStartedAt and deletes the playhead in the same write', async () => {
    const a = barstock('A');
    const r = await lead(a);
    await act(async () => { r.current.updatePlayhead(playing, a); });
    expect(sessionDoc()?.playhead).toBeDefined();
    const before = writes().length;

    await act(async () => { await r.current.shareSong('group1', pdf('B')); });

    const after = writes().slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      op: 'update',
      data: { currentSong: { title: 'B' }, songStartedAt: 'SERVER_TS', playhead: 'DELETE_FIELD' },
    });
    expect(sessionDoc()?.playhead).toBeUndefined();
  });

  it('4. A, then B, then A: the doc ends on A with songSeq 3', async () => {
    const r = await lead(pdf('A'));
    await act(async () => { await r.current.shareSong('group1', pdf('B')); });
    await act(async () => { await r.current.shareSong('group1', pdf('A')); });
    await advance(200);

    expect(docSong()).toMatchObject({ title: 'A', songSeq: 3 });
  });

  it('5. a same-song octave change keeps songSeq and songStartedAt and carries the page the leader is on', async () => {
    const a = pdf('A', { pageCount: 3 });
    const r = await lead(a);
    turn(r, { ...a, currentPage: 2 });
    await advance(100);
    await advance(5_000);
    await act(async () => { await r.current.shareSong('group1', { ...a, currentPage: 2, octaveOffset: 1 }); });
    await advance(100);

    expect(docSong()).toMatchObject({ title: 'A', octaveOffset: 1, currentPage: 2, pageCount: 3, songSeq: 1 });
    expect((sessionDoc()?.songStartedAt as { toDate: () => Date }).toDate()).toEqual(T0);
    expect(writes()[writes().length - 1].data).not.toHaveProperty('songStartedAt');
  });

  it('6. a playhead is written at once with its songSeq; BarStock A playing, PDF B, BarStock C: no playhead after each change', async () => {
    const a = barstock('A');
    const r = await lead(a);
    const before = writes().length;
    await act(async () => { r.current.updatePlayhead(playing, a); });
    expect(writes().slice(before)).toHaveLength(1);
    expect(sessionDoc()?.playhead).toMatchObject({ playing: true, songSeq: 1 });

    await act(async () => { await r.current.shareSong('group1', pdf('B')); });
    expect(docSong()).toMatchObject({ title: 'B' });
    expect(sessionDoc()?.playhead).toBeUndefined();

    await act(async () => { await r.current.shareSong('group1', barstock('C')); });
    expect(docSong()).toMatchObject({ title: 'C' });
    expect(sessionDoc()?.playhead).toBeUndefined();
  });

  it('7. a failed update is followed by a set of the latest state, with the real page and songSeq 2', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await lead(pdf('A', { pageCount: 3 }));
    fakeFirestore.rejectNext('update');
    const before = writes().length;
    turn(r, pdf('A', { currentPage: 2, pageCount: 3 }));
    await advance(100);

    const after = writes().slice(before);
    expect(after.map((w) => [w.op, w.failed ?? false])).toEqual([['update', true], ['set', false]]);
    expect(after[1].data?.currentSong).toMatchObject({ title: 'A', currentPage: 2, pageCount: 3, songSeq: 2 });
    expect(docSong()).toMatchObject({ title: 'A', currentPage: 2, pageCount: 3, songSeq: 2 });
  });

  it("8. a failed create rejects shareSong and ends leading; nothing retries, an automatic share starts nothing, a person's Share creates", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = mount();
    await advance(0);
    fakeFirestore.rejectNext('set');
    await act(async () => {
      await expect(r.current.shareSong('group1', pdf('A'))).rejects.toMatchObject({ code: 'unavailable' });
    });
    // Firestore rolled the create back, so the doc vanished and leading ended.
    expect(r.current.isLeading).toBe(false);
    expect(sessionDoc()).toBeUndefined();
    await advance(1_000);
    expect(opsAndFailures()).toEqual([['set', true]]);

    await act(async () => {
      await r.current.shareSong('group1', pdf('A', { currentPage: 1 }), { startIfNotLeading: false });
    });
    await advance(1_000);
    expect(r.current.isLeading).toBe(false);
    expect(opsAndFailures()).toEqual([['set', true]]);

    await act(async () => { await r.current.shareSong('group1', pdf('A')); });
    expect(r.current.isLeading).toBe(true);
    expect(opsAndFailures()).toEqual([['set', true], ['set', false]]);
    expect(docSong()).toMatchObject({ title: 'A', songSeq: 1 });
  });

  it('9. Stop Sharing inside the window: no write after the delete', async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    turn(r, pdf('A', { currentPage: 1, pageCount: 3 }));
    await advance(50);
    await act(async () => { await r.current.stopSharing(); });
    await advance(1_000);

    const del = writes().findIndex((w) => w.op === 'delete');
    expect(del).toBeGreaterThan(-1);
    expect(writes().slice(del + 1)).toEqual([]);
    expect(sessionDoc()).toBeUndefined();
  });

  it('10. the doc removed by another client: leading clears, the pending window writes nothing, nothing recreates', async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    turn(r, pdf('A', { currentPage: 1, pageCount: 3 }));
    await advance(50);
    const before = writes().length;
    await act(async () => { fakeFirestore.removeDoc(DOC); });
    expect(r.current.isLeading).toBe(false);
    await advance(1_000);

    expect(writes().slice(before)).toEqual([]);
    expect(sessionDoc()).toBeUndefined();
  });

  it('11. sharing the same state twice writes once', async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    await act(async () => { await r.current.shareSong('group1', pdf('A', { pageCount: 3 })); });
    await advance(200);

    expect(writes().map((w) => w.op)).toEqual(['set']);
  });
});

describe('a late write failure never brings back a session that was stopped (#1073)', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('12. an update in flight, the doc removed by another client, then not-found: no set follows', async () => {
    const { r, held } = await leadWithUpdateInFlight();
    // One act: the snapshot clears leading before the failure arrives, and
    // before any effect can stop the writer.
    await act(async () => {
      fakeFirestore.removeDoc(DOC);
      held.reject('not-found');
    });
    await advance(1_000);

    expect(r.current.isLeading).toBe(false);
    expect(opsAndFailures()).toEqual([['set', false], ['update', true]]);
    expect(sessionDoc()).toBeUndefined();
  });

  it('13. an update in flight, Stop Sharing, then the update rejects: no write after the delete', async () => {
    const { r, held } = await leadWithUpdateInFlight();
    await act(async () => { await r.current.stopSharing(); });
    await act(async () => { held.reject('unavailable'); });
    await advance(1_000);

    expect(opsAndFailures()).toEqual([['set', false], ['update', true], ['delete', false]]);
    expect(sessionDoc()).toBeUndefined();
  });

  it('14. an update in flight, Stop Sharing, a new Share, then the old update rejects: only the new run creates', async () => {
    const { r, held } = await leadWithUpdateInFlight();
    await act(async () => { await r.current.stopSharing(); });
    await act(async () => { await r.current.shareSong('group1', pdf('B')); });
    await act(async () => { held.reject('unavailable'); });
    await advance(1_000);

    expect(opsAndFailures()).toEqual([['set', false], ['update', true], ['delete', false], ['set', false]]);
    expect(docSong()).toMatchObject({ title: 'B', songSeq: 1 });
  });

  it("15. as 14, then in the new run an update and its recreate fail: the old update's failure does not recreate", async () => {
    const { r, held } = await leadWithUpdateInFlight();
    await act(async () => { await r.current.stopSharing(); });
    await act(async () => { await r.current.shareSong('group1', pdf('B', { pageCount: 2 })); });
    // The recreate's set is rolled back to B's doc, so the doc stays and this
    // client still leads, with nothing known on the doc.
    fakeFirestore.rejectNext('update');
    fakeFirestore.rejectNext('set');
    turn(r, pdf('B', { currentPage: 1, pageCount: 2 }));
    await advance(100);
    expect(r.current.isLeading).toBe(true);
    await act(async () => { held.reject('unavailable'); });
    await advance(1_000);

    expect(opsAndFailures()).toEqual([
      ['set', false], ['update', true], ['delete', false], ['set', false], ['update', true], ['set', true],
    ]);
    expect(docSong()).toMatchObject({ title: 'B', currentPage: 0, songSeq: 1 });
  });

  it('16. the doc removed, and the pending window fires before any effect runs: nothing is sent to the vanished doc', async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    turn(r, pdf('A', { currentPage: 1, pageCount: 3 }));
    await advance(50);
    await act(async () => {
      fakeFirestore.removeDoc(DOC);
      await vi.advanceTimersByTimeAsync(100);
    });
    await advance(1_000);

    expect(r.current.isLeading).toBe(false);
    expect(opsAndFailures()).toEqual([['set', false]]);
  });

  it('17. Stop Sharing whose delete fails still stops leading; the next Share starts a new session', async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    fakeFirestore.rejectNext('delete');
    await act(async () => {
      await expect(r.current.stopSharing()).rejects.toMatchObject({ code: 'unavailable' });
    });
    expect(r.current.isLeading).toBe(false);
    // A stray automatic share after stop writes nothing.
    await act(async () => {
      await r.current.shareSong('group1', pdf('A', { currentPage: 1, pageCount: 3 }), { startIfNotLeading: false });
    });
    await advance(1_000);
    expect(r.current.isLeading).toBe(false);
    expect(opsAndFailures()).toEqual([['set', false], ['delete', true]]);

    await act(async () => { await r.current.shareSong('group1', pdf('B')); });
    expect(r.current.isLeading).toBe(true);
    expect(opsAndFailures()).toEqual([['set', false], ['delete', true], ['set', false]]);
    expect(docSong()).toMatchObject({ title: 'B', songSeq: 1 });
  });

  it('18. a pending window writes nothing after the provider unmounts', async () => {
    const hook = render();
    await advance(0);
    await act(async () => { await hook.result.current.shareSong('group1', pdf('A', { pageCount: 3 })); });
    turn(hook.result, pdf('A', { currentPage: 1, pageCount: 3 }));
    await advance(50);
    hook.unmount();
    await advance(1_000);

    expect(opsAndFailures()).toEqual([['set', false]]);
  });

  it("19. the doc removed by another client: the automatic share starts nothing; only a person's Share creates", async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    await act(async () => { fakeFirestore.removeDoc(DOC); });
    expect(r.current.isLeading).toBe(false);

    await act(async () => {
      await r.current.shareSong('group1', pdf('A', { currentPage: 1, pageCount: 3 }), { startIfNotLeading: false });
    });
    await advance(1_000);
    expect(r.current.isLeading).toBe(false);
    expect(opsAndFailures()).toEqual([['set', false]]);
    expect(sessionDoc()).toBeUndefined();

    await act(async () => { await r.current.shareSong('group1', pdf('A', { currentPage: 1, pageCount: 3 })); });
    expect(r.current.isLeading).toBe(true);
    expect(opsAndFailures()).toEqual([['set', false], ['set', false]]);
    expect(docSong()).toMatchObject({ title: 'A', currentPage: 1, songSeq: 1 });
  });

  it("20. Share again while Stop Sharing's delete is in flight: the new session goes on when the delete resolves", async () => {
    const r = await lead(pdf('A', { pageCount: 3 }));
    // Applied locally at once, as Firestore does: the doc vanishes and leading clears.
    const del = fakeFirestore.holdNext('delete');
    let stopping: Promise<void> = Promise.resolve();
    await act(async () => { stopping = r.current.stopSharing(); });
    expect(r.current.isLeading).toBe(false);

    await act(async () => { await r.current.shareSong('group1', pdf('B', { pageCount: 2 })); });
    expect(r.current.isLeading).toBe(true);
    await act(async () => {
      del.resolve();
      await stopping;
    });
    await advance(0);

    expect(r.current.isLeading).toBe(true);
    expect(docSong()).toMatchObject({ title: 'B', currentPage: 0, songSeq: 1 });
    // The viewer's automatic share of a page turn on B: the writer still runs.
    const before = writes().length;
    await act(async () => {
      await r.current.shareSong('group1', pdf('B', { currentPage: 1, pageCount: 2 }), { startIfNotLeading: false });
    });
    await advance(100);
    expect(writes().slice(before).map((w) => w.op)).toEqual(['update']);
    expect(docSong()).toMatchObject({ title: 'B', currentPage: 1, pageCount: 2, songSeq: 1 });
  });
});
