// @vitest-environment happy-dom
// #1073: a leader's reload resumes. The real provider over the real service
// and the in-memory Firestore; a reload is the provider unmounted and mounted
// again, with the session doc and this device's local storage left as they were.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { GrooveSyncProvider, useGrooveSync } from './GrooveSyncContext';
import type { SharedSong } from '@/services/grooveSyncService';
import { fakeFirestore } from '@/test/fakeSessionFirestore';
import { LEADING_MARKER_KEY } from '@/utils/grooveSyncLeaderResumeLogic';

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
const NOTICE = 'You are leading again';

const pdf = (title: string, extra: Partial<SharedSong> = {}): SharedSong =>
  ({ title, concertKey: 'c', source: 'standard', currentPage: 0, ...extra });

const writes = () => fakeFirestore.writes;
const docSong = () => fakeFirestore.docs.get(DOC)?.currentSong as Data | undefined;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function render() {
  return renderHook(() => useGrooveSync(), {
    wrapper: ({ children }: { children: ReactNode }) => <GrooveSyncProvider>{children}</GrooveSyncProvider>,
  });
}

/** Leading on a three-page A, on page 2, then the page goes away (no Stop Sharing). */
async function leadThenLeave() {
  const first = render();
  await advance(0);
  await act(async () => { await first.result.current.shareSong('group1', pdf('A', { pageCount: 3 })); });
  act(() => { void first.result.current.shareSong('group1', pdf('A', { currentPage: 1, pageCount: 3 })); });
  await advance(100);
  expect(docSong()).toMatchObject({ title: 'A', currentPage: 1, songSeq: 1 });
  first.unmount();
  return writes().length;
}

/** The page loaded again: mounted and past the first snapshot. */
async function reload() {
  const again = render();
  await advance(0);
  return again.result;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fakeFirestore.reset();
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a Groove Sync leader's reload resumes (#1073)", () => {
  it('1. takes leading back up on the doc as it is: it says so, and writes only a playhead clear', async () => {
    const before = await leadThenLeave();
    const r = await reload();

    expect(r.current.isLeading).toBe(true);
    expect(r.current.leadingGroupId).toBe('group1');
    expect(r.current.sessionEndNotice).toBe(NOTICE);
    const after = writes().slice(before);
    expect(after.map((w) => w.op)).toEqual(['update']);
    expect(after[0].data).toMatchObject({ playhead: 'DELETE_FIELD' });
    expect(after[0].data).not.toHaveProperty('currentSong');
    expect(docSong()).toMatchObject({ title: 'A', currentPage: 1, pageCount: 3, songSeq: 1 });

    await advance(5000);
    expect(r.current.sessionEndNotice).toBeNull();
    expect(r.current.isLeading).toBe(true);
  });

  it("2. the open viewer's automatic share then goes through: the same chart is an update, another chart the next songSeq", async () => {
    await leadThenLeave();
    const r = await reload();
    const auto = (song: SharedSong) => act(async () => {
      await r.current.shareSong('group1', song, { startIfNotLeading: false });
    });

    await auto(pdf('A', { currentPage: 0, pageCount: 3 }));
    await advance(100);
    expect(docSong()).toMatchObject({ title: 'A', currentPage: 0, songSeq: 1 });

    await auto(pdf('B'));
    await advance(0);
    expect(docSong()).toMatchObject({ title: 'B', currentPage: 0, songSeq: 2 });
    expect(writes().filter((w) => w.op === 'set')).toHaveLength(1);
  });

  it('3. the heartbeat runs again after the resume', async () => {
    const before = await leadThenLeave();
    await reload();
    await advance(60_000);
    const beats = writes().slice(before).filter((w) => w.data && 'participants.user1.lastHeartbeatAt' in w.data);
    expect(beats).toHaveLength(1);
    expect(beats[0].data).toHaveProperty('lastActivityAt');
  });

  it('4. another device on the same account (no marker) does not take the session over, and writes nothing', async () => {
    const before = await leadThenLeave();
    localStorage.clear();
    const r = await reload();
    expect(r.current.isLeading).toBe(false);
    expect(r.current.sessionEndNotice).toBeNull();
    expect(writes().slice(before)).toEqual([]);
  });

  it('5. a session silent past the leader timeout is not resumed, and the marker goes', async () => {
    const before = await leadThenLeave();
    vi.setSystemTime(new Date(T0.getTime() + 5 * 60_000 + 2000));
    const r = await reload();
    expect(r.current.isLeading).toBe(false);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    // The listener's own sweep of stale participants may write; nothing that
    // says the leader is back does.
    const alive = writes().slice(before).filter((w) => w.data && ('playhead' in w.data || 'lastActivityAt' in w.data || 'currentSong' in w.data));
    expect(alive).toEqual([]);
  });

  it('6. after Stop Sharing a reload does not resume', async () => {
    const first = render();
    await advance(0);
    await act(async () => { await first.result.current.shareSong('group1', pdf('A')); });
    expect(localStorage.getItem(LEADING_MARKER_KEY)).not.toBeNull();
    await act(async () => { await first.result.current.stopSharing(); });
    await advance(0);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    first.unmount();

    const r = await reload();
    expect(r.current.isLeading).toBe(false);
  });

  it('7. a session someone ended while the leader was away is not brought back', async () => {
    const before = await leadThenLeave();
    fakeFirestore.removeDoc(DOC);
    const r = await reload();
    expect(r.current.isLeading).toBe(false);
    await advance(20_000);
    expect(r.current.isLeading).toBe(false);
    expect(writes().slice(before)).toEqual([]);
  });

  it('11. a second device on the account can follow the session, and writes nothing to it', async () => {
    const before = await leadThenLeave();
    localStorage.clear();
    const r = await reload();
    const own = r.current.activeSessions[0];
    expect(own.leaderId).toBe('user1');

    act(() => r.current.startFollowing(own));
    await advance(0);
    expect(r.current.isFollowing).toBe(true);
    expect(r.current.followingSession?.currentSong).toMatchObject({ title: 'A', currentPage: 1 });
    // Two heartbeat intervals and many timeout checks later.
    await advance(125_000);
    act(() => r.current.stopFollowing());
    await advance(0);
    expect(r.current.isFollowing).toBe(false);
    expect(writes().slice(before)).toEqual([]);
  });

  it('12. a device that led long ago (an old marker) does not take over the session led elsewhere now, and can follow it', async () => {
    const before = await leadThenLeave();
    const marker = JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!);
    localStorage.setItem(LEADING_MARKER_KEY, JSON.stringify({ ...marker, at: T0.getTime() - 5 * 60_000 - 1 }));
    const r = await reload();
    expect(r.current.isLeading).toBe(false);
    expect(r.current.sessionEndNotice).toBeNull();
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    expect(r.current.activeSessions.map((s) => s.leaderId)).toEqual(['user1']);
    expect(writes().slice(before)).toEqual([]);
  });

  it('13. the marker is kept current while leading, so a reload late in a long session still resumes', async () => {
    const first = render();
    await advance(0);
    await act(async () => { await first.result.current.shareSong('group1', pdf('A')); });
    await advance(10 * 60_000);
    expect(JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!).at).toBeGreaterThan(T0.getTime() + 8 * 60_000);
    first.unmount();
    const r = await reload();
    expect(r.current.isLeading).toBe(true);
  });

  it('14. a second device on the account never sweeps stale participants off the doc', async () => {
    const before = await leadThenLeave();
    localStorage.clear();
    // This device's clock runs far ahead: every entry looks stale to it.
    vi.setSystemTime(new Date(T0.getTime() + 4 * 60_000));
    const r = await reload();
    expect(r.current.activeSessions).toHaveLength(1);
    expect(writes().slice(before)).toEqual([]);
  });

  it('9. the wait ends by itself: a session this account starts elsewhere later is not taken over', async () => {
    const before = await leadThenLeave();
    const left = fakeFirestore.docs.get(DOC)!;
    fakeFirestore.removeDoc(DOC);
    const r = await reload();
    expect(localStorage.getItem(LEADING_MARKER_KEY)).not.toBeNull();
    // No list delivery in the wait; the marker goes anyway.
    await advance(15_001);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();

    // Another device on the account shares in the same band.
    const { firestoreModule } = await import('@/test/fakeSessionFirestore');
    await act(async () => { await firestoreModule.setDoc({ path: DOC }, left); });
    await advance(0);
    expect(r.current.activeSessions).toHaveLength(1);
    expect(r.current.isLeading).toBe(false);
    expect(writes().slice(before).filter((w) => w.op === 'update')).toEqual([]);
  });

  it('10. a resume whose first write fails ends leading and never creates the doc again', async () => {
    const before = await leadThenLeave();
    fakeFirestore.rejectNext('update');
    const r = await reload();
    await advance(0);
    expect(r.current.isLeading).toBe(false);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    await act(async () => {
      await r.current.shareSong('group1', pdf('B'), { startIfNotLeading: false });
    });
    await advance(200);
    expect(writes().slice(before).filter((w) => w.op === 'set')).toEqual([]);
    expect(docSong()).toMatchObject({ title: 'A', songSeq: 1 });
  });

  it('15. Share puts one lead id in the doc and the marker, and later writes keep it (#1081)', async () => {
    const before = await leadThenLeave();
    const marker = JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!);
    expect(typeof marker.leadId).toBe('string');
    expect(marker.leadId.length).toBeGreaterThan(0);
    const create = writes().find((w) => w.op === 'set')!;
    expect(create.data).toMatchObject({ leadId: marker.leadId });
    // The page turn in leadThenLeave was an update: the doc still carries it.
    expect(fakeFirestore.docs.get(DOC)?.leadId).toBe(marker.leadId);
    // Resumed, the heartbeat and the next song keep it too.
    const r = await reload();
    await advance(60_000);
    await act(async () => { await r.current.shareSong('group1', pdf('B'), { startIfNotLeading: false }); });
    await advance(0);
    expect(writes().slice(before).filter((w) => w.op === 'update').length).toBeGreaterThanOrEqual(3);
    expect(fakeFirestore.docs.get(DOC)?.leadId).toBe(marker.leadId);
    expect(JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!).leadId).toBe(marker.leadId);
  });

  it('16. a recreate after a failed write carries the same lead id (#1081)', async () => {
    const first = render();
    await advance(0);
    await act(async () => { await first.result.current.shareSong('group1', pdf('A')); });
    const { leadId } = JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!);
    fakeFirestore.rejectNext('update');
    await act(async () => { await first.result.current.shareSong('group1', pdf('B')); });
    await advance(200);
    const sets = writes().filter((w) => w.op === 'set');
    expect(sets).toHaveLength(2);
    expect(sets[1].data).toMatchObject({ leadId });
    expect(fakeFirestore.docs.get(DOC)?.leadId).toBe(leadId);
  });

  it('17. a young marker does not resume a doc the account now leads from another device, and writes nothing (#1081)', async () => {
    await leadThenLeave();
    // Device B, same account, shares in the same band a minute later.
    vi.setSystemTime(new Date(T0.getTime() + 60_000));
    const { writeLeaderSession } = await import('@/services/grooveSyncService');
    await writeLeaderSession('group1', 'user1', 'Nico', { kind: 'create', song: pdf('C', { songSeq: 1 }), playhead: null }, 'device-b');
    const before = writes().length;

    const r = await reload();
    await advance(20_000);
    expect(r.current.isLeading).toBe(false);
    expect(r.current.sessionEndNotice).toBeNull();
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    expect(r.current.activeSessions.map((s) => s.leaderId)).toEqual(['user1']);
    expect(writes().slice(before)).toEqual([]);
    expect(fakeFirestore.docs.get(DOC)?.leadId).toBe('device-b');
  });

  it('18. a doc an older build made (no lead id) is not resumed (#1081)', async () => {
    await leadThenLeave();
    const { leadId: _dropped, ...older } = fakeFirestore.docs.get(DOC)!;
    void _dropped;
    const { firestoreModule } = await import('@/test/fakeSessionFirestore');
    await act(async () => { await firestoreModule.setDoc({ path: DOC }, older); });
    const before = writes().length;
    const r = await reload();
    expect(r.current.isLeading).toBe(false);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    expect(writes().slice(before)).toEqual([]);
  });

  it('19. a marker the build before this one wrote (no lead id) does not resume (#1081)', async () => {
    const before = await leadThenLeave();
    const { leadId: _dropped, ...older } = JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!);
    void _dropped;
    localStorage.setItem(LEADING_MARKER_KEY, JSON.stringify(older));
    const r = await reload();
    expect(r.current.isLeading).toBe(false);
    expect(writes().slice(before)).toEqual([]);
  });

  it('20. a device that leads stops, writing nothing, when the account shares on another device, and can follow (#1081)', async () => {
    const a = render();
    await advance(0);
    await act(async () => { await a.result.current.shareSong('group1', pdf('A')); });
    await advance(0);
    expect(a.result.current.isLeading).toBe(true);

    // Device B, same account, presses Share in the same band.
    const { writeLeaderSession } = await import('@/services/grooveSyncService');
    await act(async () => {
      await writeLeaderSession('group1', 'user1', 'Nico', { kind: 'create', song: pdf('C', { songSeq: 1 }), playhead: null }, 'device-b');
    });
    const before = writes().length;
    await advance(0);
    expect(a.result.current.isLeading).toBe(false);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();

    // The open viewer's automatic share, the heartbeat interval and the
    // timeout checks: none of them writes to device B's session.
    await act(async () => {
      await a.result.current.shareSong('group1', pdf('A', { currentPage: 1 }), { startIfNotLeading: false });
    });
    await advance(125_000);
    expect(writes().slice(before)).toEqual([]);
    expect(fakeFirestore.docs.get(DOC)).toMatchObject({ leadId: 'device-b' });
    expect(docSong()).toMatchObject({ title: 'C' });

    // It is offered the session, and can follow it.
    const own = a.result.current.activeSessions.find((s) => s.leaderId === 'user1')!;
    act(() => a.result.current.startFollowing(own));
    await advance(0);
    expect(a.result.current.isFollowing).toBe(true);
    expect(writes().slice(before)).toEqual([]);
  });

  it("21. a device that leads never sweeps participants off the doc another device's Share made (#1081)", async () => {
    const a = render();
    await advance(0);
    await act(async () => { await a.result.current.shareSong('group1', pdf('A')); });
    await advance(0);

    // Device B's Share, with a follower entry that looks stale to this device.
    const { firestoreModule } = await import('@/test/fakeSessionFirestore');
    const now = new Date();
    const before = writes().length;
    await act(async () => {
      await firestoreModule.setDoc({ path: DOC }, {
        leaderId: 'user1', leaderName: 'Nico', leadId: 'device-b',
        startedAt: now, lastActivityAt: now, songStartedAt: now,
        currentSong: { title: 'C', concertKey: 'c', source: 'standard', songSeq: 1 },
        participants: {
          user1: { name: 'Nico', device: 'web', joinedAt: now, lastHeartbeatAt: now },
          f1: { name: 'Eric', device: 'web', joinedAt: now, lastHeartbeatAt: new Date(now.getTime() - 3 * 60_000) },
        },
      });
    });
    await advance(0);
    expect(a.result.current.isLeading).toBe(false);
    // Only device B's own Share: no sweep of its follower from this device.
    expect(writes().slice(before).map((w) => w.op)).toEqual(['set']);
  });

  it('22. a stale cached doc with the marker\'s id, then the server\'s doc under another id: no resume, no write, the marker goes only on the server\'s word (#1081)', async () => {
    await leadThenLeave();
    const cachedA = fakeFirestore.docs.get(DOC)!;
    // Device B, same account, shares in the same band a minute later.
    vi.setSystemTime(new Date(T0.getTime() + 60_000));
    const { writeLeaderSession } = await import('@/services/grooveSyncService');
    await writeLeaderSession('group1', 'user1', 'Nico', { kind: 'create', song: pdf('C', { songSeq: 1 }), playhead: null }, 'device-b');
    const before = writes().length;

    // Device A reopens with its cache still holding its own doc, the network not up yet.
    fakeFirestore.cacheFirst({ [DOC]: cachedA });
    fakeFirestore.setOffline(true);
    const r = await reload();
    await advance(1000);
    expect(r.current.activeSessions.map((s) => s.leadId)).toEqual([JSON.parse(localStorage.getItem(LEADING_MARKER_KEY)!).leadId]);
    expect(r.current.isLeading).toBe(false);
    expect(r.current.sessionEndNotice).toBeNull();
    // The cache is not proof: the marker stays.
    expect(localStorage.getItem(LEADING_MARKER_KEY)).not.toBeNull();

    act(() => fakeFirestore.setOffline(false));
    await advance(0);
    expect(r.current.isLeading).toBe(false);
    expect(r.current.sessionEndNotice).toBeNull();
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    await advance(20_000);
    expect(writes().slice(before)).toEqual([]);
    expect(fakeFirestore.docs.get(DOC)?.leadId).toBe('device-b');
  });

  it('23. a cached doc equal to the server\'s: the resume happens once, after the server confirms (#1081)', async () => {
    const before = await leadThenLeave();
    fakeFirestore.cacheFirst({ [DOC]: fakeFirestore.docs.get(DOC)! });
    fakeFirestore.setOffline(true);
    const r = await reload();
    await advance(1000);
    expect(r.current.isLeading).toBe(false);
    expect(writes().slice(before)).toEqual([]);

    // The server's list equals the cache, so no new list arrives: the failed
    // read is asked again on its own (RESUME_RETRY_MS).
    act(() => fakeFirestore.setOffline(false));
    await advance(2000);
    expect(r.current.isLeading).toBe(true);
    expect(r.current.sessionEndNotice).toBe(NOTICE);
    await advance(30_000);
    const after = writes().slice(before);
    expect(after.map((w) => w.op)).toEqual(['update']);
    expect(after[0].data).toMatchObject({ playhead: 'DELETE_FIELD' });
  });

  it('24. a device that only ever sees its cache gives up after 15 s and writes nothing (#1081)', async () => {
    const before = await leadThenLeave();
    fakeFirestore.cacheFirst({ [DOC]: fakeFirestore.docs.get(DOC)! });
    fakeFirestore.setOffline(true);
    const r = await reload();
    await advance(10_000);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).not.toBeNull();
    await advance(5_001);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    expect(r.current.isLeading).toBe(false);
    // The network comes back later: the wait is over, nothing resumes.
    act(() => fakeFirestore.setOffline(false));
    await advance(1000);
    expect(r.current.isLeading).toBe(false);
    expect(writes().slice(before)).toEqual([]);
  });

  it('25. a resumed device stops, writing nothing, when the account then shares on another device; the notice goes (#1081)', async () => {
    await leadThenLeave();
    const r = await reload();
    expect(r.current.isLeading).toBe(true);
    expect(r.current.sessionEndNotice).toBe(NOTICE);

    const { writeLeaderSession } = await import('@/services/grooveSyncService');
    await act(async () => {
      await writeLeaderSession('group1', 'user1', 'Nico', { kind: 'create', song: pdf('C', { songSeq: 1 }), playhead: null }, 'device-b');
    });
    const before = writes().length;
    await advance(0);
    expect(r.current.isLeading).toBe(false);
    expect(r.current.sessionEndNotice).toBeNull();
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
    await act(async () => {
      await r.current.shareSong('group1', pdf('A', { currentPage: 2, pageCount: 3 }), { startIfNotLeading: false });
    });
    await advance(125_000);
    expect(writes().slice(before)).toEqual([]);
    expect(docSong()).toMatchObject({ title: 'C' });
  });

  it('26. a Stop Sharing tapped after another device replaced the doc deletes nothing (#1081)', async () => {
    const a = render();
    await advance(0);
    await act(async () => { await a.result.current.shareSong('group1', pdf('A')); });
    await advance(0);
    // The handler as rendered while this device still led.
    const stopAsRendered = a.result.current.stopSharing;

    const { writeLeaderSession } = await import('@/services/grooveSyncService');
    await act(async () => {
      await writeLeaderSession('group1', 'user1', 'Nico', { kind: 'create', song: pdf('C', { songSeq: 1 }), playhead: null }, 'device-b');
    });
    const before = writes().length;
    await advance(0);
    expect(a.result.current.isLeading).toBe(false);
    await act(async () => { await stopAsRendered(); });
    await advance(0);
    expect(writes().slice(before)).toEqual([]);
    expect(fakeFirestore.docs.get(DOC)).toMatchObject({ leadId: 'device-b' });
  });

  it('8. a doc that is ended right after the resume ends leading, and is not created again', async () => {
    const before = await leadThenLeave();
    const r = await reload();
    expect(r.current.isLeading).toBe(true);
    act(() => fakeFirestore.removeDoc(DOC));
    await advance(0);
    expect(r.current.isLeading).toBe(false);
    await act(async () => {
      await r.current.shareSong('group1', pdf('A', { currentPage: 2, pageCount: 3 }), { startIfNotLeading: false });
    });
    await advance(200);
    expect(fakeFirestore.docs.has(DOC)).toBe(false);
    expect(writes().slice(before).filter((w) => w.op === 'set')).toEqual([]);
    expect(localStorage.getItem(LEADING_MARKER_KEY)).toBeNull();
  });
});
