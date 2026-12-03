/**
 * Groove Sync liveness semantics (#229) — service-level tests with mocked
 * Firestore. Covers:
 *  - heartbeat payload: full participant entry; lastActivityAt only when leading
 *  - subscribeToSession 15-min expiry uses max(lastActivityAt, leader heartbeat)
 *  - stale-participant cleanup writes are leader-only; followers filter locally
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  heartbeat,
  subscribeToGroupSessions,
  type GrooveSyncSession,
} from './grooveSyncService';
import { updateDoc, deleteDoc, onSnapshot } from 'firebase/firestore';

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({ path: 'groups/g1/session/leader1' })),
  collection: vi.fn(() => ({ path: 'groups/g1/session' })),
  deleteDoc: vi.fn(() => Promise.resolve()),
  setDoc: vi.fn(() => Promise.resolve()),
  updateDoc: vi.fn(() => Promise.resolve()),
  deleteField: vi.fn(() => '__DELETE_FIELD__'),
  serverTimestamp: vi.fn(() => '__SERVER_TS__'),
  onSnapshot: vi.fn(() => vi.fn()),
  runTransaction: vi.fn(() => Promise.resolve()),
}));

vi.mock('../firebase', () => ({
  db: {},
}));

const mockedUpdateDoc = vi.mocked(updateDoc);
const mockedDeleteDoc = vi.mocked(deleteDoc);
const mockedOnSnapshot = vi.mocked(onSnapshot);

function ts(date: Date) {
  return { toDate: () => date };
}

/** Drive subscribeToGroupSessions' collection-snapshot handler with one raw
 *  session doc (multi-leader: the doc id is the leader's uid). */
function pushSnapshot(data: Record<string, unknown>, docId = 'leader1', metadata?: { fromCache: boolean }) {
  const handler = mockedOnSnapshot.mock.calls.at(-1)![1] as (snapshot: {
    docs: Array<{ id: string; data: () => Record<string, unknown> }>;
    metadata?: { fromCache: boolean };
  }) => void;
  handler({ docs: [{ id: docId, data: () => data }], ...(metadata ? { metadata } : {}) });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('heartbeat payload', () => {
  it('follower heartbeat writes the full participant entry, never lastActivityAt', async () => {
    await heartbeat('g1', 'leader1', 'user1', 'Nico', false);

    expect(mockedUpdateDoc).toHaveBeenCalledTimes(1);
    const updates = mockedUpdateDoc.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(updates['participants.user1.name']).toBe('Nico');
    expect(updates['participants.user1.device']).toBe('web');
    expect(updates['participants.user1.lastHeartbeatAt']).toBe('__SERVER_TS__');
    expect(updates).not.toHaveProperty('lastActivityAt');
  });

  it('leader heartbeat also refreshes lastActivityAt (counts as liveness, #229)', async () => {
    await heartbeat('g1', 'leader1', 'leader1', 'Eric', true);

    const updates = mockedUpdateDoc.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(updates['participants.leader1.name']).toBe('Eric');
    expect(updates['participants.leader1.lastHeartbeatAt']).toBe('__SERVER_TS__');
    expect(updates.lastActivityAt).toBe('__SERVER_TS__');
  });

  it('heartbeat does not touch joinedAt (preserved when present)', async () => {
    await heartbeat('g1', 'leader1', 'user1', 'Nico', false);

    const updates = mockedUpdateDoc.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(Object.keys(updates)).toEqual([
      'participants.user1.name',
      'participants.user1.device',
      'participants.user1.lastHeartbeatAt',
    ]);
  });
});

describe('subscribeToGroupSessions 15-min expiry uses leader liveness', () => {
  it('keeps a session alive when lastActivityAt is old but the leader heartbeat is fresh', () => {
    const now = Date.now();
    const received: GrooveSyncSession[][] = [];
    subscribeToGroupSessions('g1', (s) => received.push(s), 'follower1');

    pushSnapshot({
      leaderId: 'leader1',
      leaderName: 'Eric',
      startedAt: ts(new Date(now - 30 * 60_000)),
      lastActivityAt: ts(new Date(now - 16 * 60_000)), // > 15 min: old rule would delete
      participants: {
        leader1: {
          name: 'Eric',
          joinedAt: ts(new Date(now - 30 * 60_000)),
          lastHeartbeatAt: ts(new Date(now - 30_000)), // fresh heartbeat
        },
      },
      currentSong: null,
    });

    expect(mockedDeleteDoc).not.toHaveBeenCalled();
    expect(received).toHaveLength(1);
    expect(received[0][0]?.leaderId).toBe('leader1');
  });

  it('hides the session, and does not delete it (#1073), when both lastActivityAt and the leader heartbeat are past 15 min', () => {
    const now = Date.now();
    const received: GrooveSyncSession[][] = [];
    subscribeToGroupSessions('g1', (s) => received.push(s), 'follower1');

    pushSnapshot({
      leaderId: 'leader1',
      leaderName: 'Eric',
      startedAt: ts(new Date(now - 60 * 60_000)),
      lastActivityAt: ts(new Date(now - 20 * 60_000)),
      participants: {
        leader1: {
          name: 'Eric',
          joinedAt: ts(new Date(now - 60 * 60_000)),
          lastHeartbeatAt: ts(new Date(now - 18 * 60_000)),
        },
      },
      currentSong: null,
    });

    expect(mockedDeleteDoc).not.toHaveBeenCalled();
    expect(received).toEqual([[]]);
  });
});

describe('stale-participant cleanup is leader-only', () => {
  const now = Date.now();

  function sessionWithGhost() {
    return {
      leaderId: 'leader1',
      leaderName: 'Eric',
      startedAt: ts(new Date(now - 10 * 60_000)),
      lastActivityAt: ts(new Date(now - 30_000)),
      participants: {
        leader1: {
          name: 'Eric',
          joinedAt: ts(new Date(now - 10 * 60_000)),
          lastHeartbeatAt: ts(new Date(now - 30_000)),
        },
        ghost1: {
          name: 'Backgrounded Tab',
          joinedAt: ts(new Date(now - 10 * 60_000)),
          lastHeartbeatAt: ts(new Date(now - 5 * 60_000)), // > 2 min stale
        },
      },
      currentSong: null,
    };
  }

  it("the leader's client issues the deleteField cleanup write", () => {
    const received: GrooveSyncSession[][] = [];
    subscribeToGroupSessions('g1', (s) => received.push(s), 'leader1');
    pushSnapshot(sessionWithGhost());

    expect(mockedUpdateDoc).toHaveBeenCalledTimes(1);
    const updates = mockedUpdateDoc.mock.calls[0][1] as unknown as Record<string, unknown>;
    expect(updates['participants.ghost1']).toBe('__DELETE_FIELD__');
    expect(received[0][0]?.participants).not.toHaveProperty('ghost1');
  });

  it('never sweeps on a snapshot from the local cache, which may be minutes old (#1081)', () => {
    const received: GrooveSyncSession[][] = [];
    subscribeToGroupSessions('g1', (s) => received.push(s), 'leader1');
    pushSnapshot(sessionWithGhost(), 'leader1', { fromCache: true });
    expect(mockedUpdateDoc).not.toHaveBeenCalled();
    expect(received[0][0]?.participants).not.toHaveProperty('ghost1');
    // The same doc from the server is swept.
    pushSnapshot({ ...sessionWithGhost(), leaderName: 'Eric B' }, 'leader1', { fromCache: false });
    expect(mockedUpdateDoc).toHaveBeenCalledTimes(1);
  });

  it('a follower client filters locally without writing', () => {
    const received: GrooveSyncSession[][] = [];
    subscribeToGroupSessions('g1', (s) => received.push(s), 'follower1');
    pushSnapshot(sessionWithGhost());

    expect(mockedUpdateDoc).not.toHaveBeenCalled();
    expect(received[0][0]?.participants).not.toHaveProperty('ghost1');
    expect(received[0][0]?.participants).toHaveProperty('leader1');
  });

  it('an anonymous subscription (no currentUserId) never writes', () => {
    const received: GrooveSyncSession[][] = [];
    subscribeToGroupSessions('g1', (s) => received.push(s));
    pushSnapshot(sessionWithGhost());

    expect(mockedUpdateDoc).not.toHaveBeenCalled();
    expect(received[0][0]?.participants).not.toHaveProperty('ghost1');
  });
});
