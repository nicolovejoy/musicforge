import { describe, expect, it } from 'vitest';
import {
  LEADER_AUTO_END_MS,
  LEADER_STALE_MS,
  LIVENESS_CHECK_FRESH_MS,
  endConfirmNames,
  leaderTimeoutPhase,
  toastOnVanish,
  sessionLeaderLivenessAt,
} from './grooveSyncSessionEndLogic';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

const T0 = Date.UTC(2026, 9, 20, 18, 0, 0);
const at = (s: number) => T0 + s * 1000;

describe('leaderTimeoutPhase (#55)', () => {
  const liveness = new Date(T0);

  it('keeps the existing 120 s stale threshold and a 5 minute end', () => {
    expect(LEADER_STALE_MS).toBe(120_000);
    expect(LEADER_AUTO_END_MS).toBe(300_000);
  });

  it('119 s without a leader signal: live', () => {
    expect(leaderTimeoutPhase(liveness, at(119))).toBe('live');
  });

  it('121 s: stale (Leader offline, no end)', () => {
    expect(leaderTimeoutPhase(liveness, at(121))).toBe('stale');
  });

  it('299 s: still stale, not ended', () => {
    expect(leaderTimeoutPhase(liveness, at(299))).toBe('stale');
  });

  it('301 s: ended', () => {
    expect(leaderTimeoutPhase(liveness, at(301))).toBe('ended');
  });

  it('a leader that comes back at 200 s keeps the session going', () => {
    expect(leaderTimeoutPhase(liveness, at(200))).toBe('stale');
    const back = new Date(at(200));
    expect(leaderTimeoutPhase(back, at(301))).toBe('live');
    expect(leaderTimeoutPhase(back, at(499))).toBe('stale');
    expect(leaderTimeoutPhase(back, at(501))).toBe('ended');
  });
});

function session(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
  return {
    groupId: 'g',
    leaderId: 'leader',
    leaderName: 'Nico',
    startedAt: new Date(T0),
    lastActivityAt: new Date(T0),
    currentSong: null,
    participants: {},
    songStartedAt: null,
    docId: 'leader',
    ...overrides,
  };
}

describe('sessionLeaderLivenessAt', () => {
  it("is the later of lastActivityAt and the leader's own heartbeat", () => {
    const s = session({
      participants: { leader: { name: 'Nico', joinedAt: new Date(T0), lastHeartbeatAt: new Date(at(90)) } },
    });
    expect(sessionLeaderLivenessAt(s, null).getTime()).toBe(at(90));
  });

  it('prefers the liveness registry, whose entries outrun the delivered session (#229)', () => {
    const s = session();
    expect(sessionLeaderLivenessAt(s, { lastActivityAt: new Date(at(10)), leaderHeartbeatAt: new Date(at(250)) }).getTime())
      .toBe(at(250));
  });
});

describe('endConfirmNames', () => {
  it('lists the leader first, then everyone else in the session by display name, the caller included', () => {
    const s = session({
      participants: {
        leader: { name: 'Nico', joinedAt: new Date(T0), lastHeartbeatAt: new Date(T0) },
        me: { name: 'Pseudo Nico', joinedAt: new Date(T0), lastHeartbeatAt: new Date(T0) },
        other: { name: 'Eric', joinedAt: new Date(T0), lastHeartbeatAt: new Date(T0) },
      },
    });
    expect(endConfirmNames(s)).toEqual(['Nico', 'Eric', 'Pseudo Nico']);
  });

  it('names an offline leader even after its participant entry is swept as stale', () => {
    const s = session({
      participants: { me: { name: 'Pseudo Nico', joinedAt: new Date(T0), lastHeartbeatAt: new Date(T0) } },
    });
    expect(endConfirmNames(s)).toEqual(['Nico', 'Pseudo Nico']);
  });
});

describe('toastOnVanish', () => {
  const liveness = new Date(T0);

  it('a session that vanishes after the leader was silent past 120 s, freshly checked: toast', () => {
    expect(toastOnVanish(liveness, at(240), at(250))).toBe(true);
  });

  it('a live leader (Stop Sharing): no toast', () => {
    expect(toastOnVanish(liveness, at(55), at(60))).toBe(false);
  });

  it('a check older than LIVENESS_CHECK_FRESH_MS (device asleep, tab throttled): no toast, we cannot tell', () => {
    expect(LIVENESS_CHECK_FRESH_MS).toBe(75_000);
    expect(toastOnVanish(liveness, at(30), at(400))).toBe(false);
    expect(toastOnVanish(liveness, at(400 - 74), at(400))).toBe(true);
  });

  it('never checked: no toast', () => {
    expect(toastOnVanish(null, null, at(400))).toBe(false);
  });
});
