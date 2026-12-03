// @vitest-environment happy-dom
// #1055: the compat mirror at `session/current` is gone. The real context over
// the real service, with only Firestore mocked: every write is recorded by its
// path, and a snapshot is a list of raw docs. An older build still leading may
// keep writing `current`, and a crashed one may leave it behind, so this client
// must neither act on it nor write it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { GrooveSyncProvider, useGrooveSync } from './GrooveSyncContext';
import { getSessionLiveness, type SharedSong } from '@/services/grooveSyncService';

interface RawDoc { id: string; data: Record<string, unknown> }

const fs = vi.hoisted(() => ({
  listeners: new Map<string, (snap: unknown) => void>(),
  writes: [] as { op: string; path: string }[],
  docs: new Map<string, Record<string, unknown>>(),
}));

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => {
  const ref = (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') });
  const record = (op: string) => vi.fn(async (r: { path: string }) => { fs.writes.push({ op, path: r.path }); });
  return {
    doc: ref,
    collection: ref,
    onSnapshot: (r: { path: string }, next: (snap: unknown) => void) => {
      fs.listeners.set(r.path, next);
      return () => fs.listeners.delete(r.path);
    },
    setDoc: record('set'),
    updateDoc: record('update'),
    deleteDoc: record('delete'),
    deleteField: () => 'DELETE_FIELD',
    serverTimestamp: () => 'SERVER_TS',
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({
      get: async (r: { path: string }) => {
        const data = fs.docs.get(r.path);
        return { exists: () => data !== undefined, data: () => data };
      },
      set: (r: { path: string }, data: Record<string, unknown>) => {
        fs.docs.set(r.path, data);
        fs.writes.push({ op: 'tx.set', path: r.path });
      },
      update: (r: { path: string }) => { fs.writes.push({ op: 'tx.update', path: r.path }); },
      delete: (r: { path: string }) => { fs.writes.push({ op: 'tx.delete', path: r.path }); },
    }),
  };
});

vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));
const mockUser = { uid: 'user1', email: 'test@test.com' };
const mockProfile = { displayName: 'Nico', instrument: 'piano', groups: ['group1'] };
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));
vi.mock('./UserProfileContext', () => ({ useUserProfile: () => ({ profile: mockProfile, loading: false }) }));

const SESSION_PATH = 'groups/group1/session';
const T0 = new Date('2026-11-22T18:00:00Z');
const ts = (d: Date) => ({ toDate: () => d });
const song = (title: string): SharedSong => ({ title, concertKey: 'c', source: 'standard' });

/** A live session doc led by `leaderId`, its last signal at `at`. */
function sessionDoc(id: string, leaderId: string, extra: Record<string, unknown> = {}, at: Date = new Date()): RawDoc {
  return {
    id,
    data: {
      leaderId,
      leaderName: leaderId,
      startedAt: ts(T0),
      lastActivityAt: ts(at),
      songStartedAt: ts(T0),
      currentSong: { title: 'All of Me', concertKey: 'c', source: 'standard' },
      participants: {
        [leaderId]: { name: leaderId, joinedAt: ts(T0), lastHeartbeatAt: ts(at) },
        user1: { name: 'Nico', joinedAt: ts(T0), lastHeartbeatAt: ts(at) },
      },
      ...extra,
    },
  };
}

function push(...docs: RawDoc[]) {
  act(() => {
    fs.listeners.get(SESSION_PATH)!({ docs: docs.map((d) => ({ id: d.id, data: () => d.data })) });
  });
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const writtenPaths = () => [...new Set(fs.writes.map((w) => w.path))];

function mount() {
  return renderHook(() => useGrooveSync(), {
    wrapper: ({ children }: { children: ReactNode }) => <GrooveSyncProvider>{children}</GrooveSyncProvider>,
  }).result;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  fs.listeners.clear();
  fs.docs.clear();
  fs.writes.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

const CURRENT_DOCS: [string, (at?: Date) => RawDoc][] = [
  ["an older build's mirror (mirroredFrom set)", (at) => sessionDoc('current', 'leader1', { mirroredFrom: 'leader1' }, at)],
  ['a legacy session (no mirroredFrom)', (at) => sessionDoc('current', 'leader1', {}, at)],
];

describe.each(CURRENT_DOCS)('`current` holding %s is ignored', (_name, current) => {
  it('alone: no session, nothing to join, no liveness, nothing written', () => {
    const r = mount();
    push(current());
    expect(r.current.activeSessions).toEqual([]);
    expect(r.current.hasJoinableSession).toBe(false);
    expect(r.current.getSessionForGroup('group1')).toBeNull();
    expect(getSessionLiveness('group1', 'leader1')).toBeNull();
    expect(fs.writes).toEqual([]);
  });

  it('beside per-leader docs: only those are sessions, with their own liveness', () => {
    const r = mount();
    const old = new Date(T0.getTime() - 60_000);
    push(current(old), sessionDoc('leader1', 'leader1', {}, T0), sessionDoc('leader2', 'leader2', {}, T0));
    expect(r.current.activeSessions.map((s) => s.docId)).toEqual(['leader1', 'leader2']);
    expect(getSessionLiveness('group1', 'leader1')?.lastActivityAt).toEqual(T0);
  });

  it('left behind for hours: not cleaned up by this client', () => {
    mount();
    push(current(new Date(T0.getTime() - 3 * 3600_000)));
    expect(fs.writes).toEqual([]);
  });

  it('naming this user as leader: no stale-participant sweep, and leading here is not resumed', () => {
    const r = mount();
    const mine = current();
    mine.data.leaderId = 'user1';
    (mine.data.participants as Record<string, unknown>).ghost = {
      name: 'Ghost', joinedAt: ts(T0), lastHeartbeatAt: ts(new Date(T0.getTime() - 300_000)),
    };
    push(mine);
    expect(r.current.isLeading).toBe(false);
    expect(fs.writes).toEqual([]);
  });

  it("does not stand in for the followed leader's own doc: following ends when that doc goes", async () => {
    const r = mount();
    push(current(), sessionDoc('leader1', 'leader1'));
    act(() => r.current.startFollowing(r.current.activeSessions[0]));
    await advance(0);
    expect(r.current.isFollowing).toBe(true);
    push(current());
    expect(r.current.isFollowing).toBe(false);
  });

  it("does not stand in for this leader's own doc: leading ends when that doc goes", async () => {
    const r = mount();
    await act(async () => { await r.current.shareSong('group1', song('All of Me')); });
    const mine = current();
    mine.data.leaderId = 'user1';
    push(mine, sessionDoc('user1', 'user1'));
    expect(r.current.isLeading).toBe(true);
    push(mine);
    expect(r.current.isLeading).toBe(false);
  });
});

it('leading writes only the per-leader doc: start, song change, page, playhead, heartbeat, stop', async () => {
  const r = mount();
  await act(async () => { await r.current.shareSong('group1', song('All of Me')); });
  // The snapshots that used to start the mirror: the local write, then the server's timestamps.
  push(sessionDoc('user1', 'user1'));
  push(sessionDoc('user1', 'user1', { startedAt: ts(new Date(T0.getTime() + 50)) }));
  await act(async () => { await r.current.shareSong('group1', song('Blue Moon')); });
  // A page turn: the same song, on another page.
  act(() => { void r.current.shareSong('group1', { ...song('Blue Moon'), currentPage: 1, pageCount: 2 }); });
  await advance(100);
  act(() => r.current.updatePlayhead({ bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: new Date(0) }, song('Blue Moon')));
  await advance(60_000);
  await act(async () => { await r.current.stopSharing(); });
  push();
  await advance(1_000);

  // Start (set), the song change, the page, the playhead, the heartbeat, stop.
  const mine = `${SESSION_PATH}/user1`;
  expect(fs.writes).toEqual([
    { op: 'set', path: mine },
    { op: 'update', path: mine },
    { op: 'update', path: mine },
    { op: 'update', path: mine },
    { op: 'update', path: mine },
    { op: 'delete', path: mine },
  ]);
});

it("leading beside an older build's mirror never writes `current` either", async () => {
  const r = mount();
  const mirror = sessionDoc('current', 'leader1', { mirroredFrom: 'leader1' });
  push(mirror, sessionDoc('leader1', 'leader1'));
  await act(async () => { await r.current.shareSong('group1', song('All of Me')); });
  push(mirror, sessionDoc('leader1', 'leader1'), sessionDoc('user1', 'user1'));
  // The older leader stops: its mirror is left behind, and this leader does not take it over.
  push(mirror, sessionDoc('user1', 'user1'));
  await advance(60_000);
  await act(async () => { await r.current.stopSharing(); });
  expect(writtenPaths()).toEqual([`${SESSION_PATH}/user1`]);
});

describe('following writes only the doc of the leader followed', () => {
  async function follow() {
    const r = mount();
    const mirror = sessionDoc('current', 'leader1', { mirroredFrom: 'leader1' });
    fs.docs.set(`${SESSION_PATH}/current`, mirror.data);
    push(mirror, sessionDoc('leader1', 'leader1'));
    act(() => r.current.startFollowing(r.current.activeSessions[0]));
    await advance(0);
    return r;
  }

  it('join, heartbeat, leave', async () => {
    const r = await follow();
    await advance(60_000);
    act(() => r.current.stopFollowing());
    await advance(0);
    expect(fs.writes).toEqual([
      { op: 'update', path: `${SESSION_PATH}/leader1` },
      { op: 'update', path: `${SESSION_PATH}/leader1` },
      { op: 'update', path: `${SESSION_PATH}/leader1` },
    ]);
  });

  it('End for everyone deletes that doc and leaves `current` alone', async () => {
    const r = await follow();
    fs.writes.length = 0;
    await act(async () => { await r.current.endForEveryone(); });
    expect(fs.writes).toEqual([{ op: 'delete', path: `${SESSION_PATH}/leader1` }]);
  });

  it('the leader-timeout end deletes that doc and leaves `current` alone', async () => {
    const r = await follow();
    const leader = sessionDoc('leader1', 'leader1', {}, T0);
    (leader.data.participants as Record<string, unknown>).user1 = {
      name: 'Nico', joinedAt: ts(T0), lastHeartbeatAt: ts(new Date(T0.getTime() + 310_000)),
    };
    fs.docs.set(`${SESSION_PATH}/leader1`, leader.data);
    await advance(311_000);
    expect(r.current.isFollowing).toBe(false);
    expect(fs.writes.filter((w) => w.op.includes('delete'))).toEqual([{ op: 'tx.delete', path: `${SESSION_PATH}/leader1` }]);
    expect(writtenPaths()).toEqual([`${SESSION_PATH}/leader1`]);
  });
});
