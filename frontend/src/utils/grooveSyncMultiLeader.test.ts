/** Multi-leader pure logic: doc ids, session order, leader staleness. */

import { describe, it, expect, vi } from 'vitest';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import { makeSession as makeTestSession } from '@/test/grooveSyncSession';
import {
  IGNORED_SESSION_DOC_ID,
  compareSessions,
  sessionDocIdForLeader,
  sessionLeaderStale,
} from './grooveSyncMultiLeader';

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));

const EPOCH = new Date('2026-08-31T00:00:00Z').getTime();

function makeSession(leaderId: string, startedAtOffsetSeconds = 0): GrooveSyncSession {
  return makeTestSession({
    groupId: 'g1',
    leaderId,
    leaderName: leaderId,
    startedAt: new Date(EPOCH + startedAtOffsetSeconds * 1000),
    currentSong: null,
    participants: {},
    songStartedAt: null,
    docId: sessionDocIdForLeader(leaderId),
  });
}

describe('session doc ids', () => {
  it('a leader session doc id is the leader uid', () => {
    expect(sessionDocIdForLeader('uidA')).toBe('uidA');
  });

  // Pinned: firestore.rules still lets an old tab write this doc.
  it("the ignored doc is 'current'", () => {
    expect(IGNORED_SESSION_DOC_ID).toBe('current');
  });
});

describe('compareSessions', () => {
  it('orders by startedAt ascending, ties by leaderId', () => {
    const sorted = [makeSession('uidC', 90), makeSession('uidB', 10), makeSession('uidA', 90)].sort(compareSessions);
    expect(sorted.map((s) => s.leaderId)).toEqual(['uidB', 'uidA', 'uidC']);
  });
});

describe('sessionLeaderStale', () => {
  const now = Date.now();

  it('prefers registry liveness over the (gated, stale-by-design) session fields', () => {
    const session = makeSession('uidA');
    session.lastActivityAt = new Date(now - 10 * 60_000);
    expect(
      sessionLeaderStale(session, { lastActivityAt: new Date(now - 30_000), leaderHeartbeatAt: null }, now),
    ).toBe(false);
  });

  it('falls back to the session fields when no registry entry exists', () => {
    const session = makeSession('uidA');
    session.lastActivityAt = new Date(now - 10 * 60_000);
    session.participants = {
      uidA: { name: 'A', joinedAt: new Date(), lastHeartbeatAt: new Date(now - 30_000) },
    };
    expect(sessionLeaderStale(session, null, now)).toBe(false);
    session.participants = {};
    expect(sessionLeaderStale(session, null, now)).toBe(true);
  });
});
