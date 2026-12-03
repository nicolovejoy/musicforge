import { describe, expect, it, vi } from 'vitest';

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));

import { makeSession } from '@/test/grooveSyncSession';
import {
  LEADING_MARKER_KEY,
  RESUME_WAIT_MS,
  confirmResume,
  leaderResumeDecision,
  readLeadingMarker,
  writeLeadingMarker,
} from './grooveSyncLeaderResumeLogic';
import { LEADER_AUTO_END_MS } from './grooveSyncSessionEndLogic';

const NOW = 1_800_000_000_000;
const marker = { uid: 'me', groupId: 'group1', at: NOW - 30_000, leadId: 'lead-a' };

/** `leadId` null: a doc with none, as an older build makes it. */
function mine(silentMs: number, groupId = 'group1', leadId: string | null = 'lead-a') {
  const at = new Date(NOW - silentMs);
  return makeSession({
    groupId,
    leaderId: 'me',
    lastActivityAt: at,
    participants: { me: { name: 'Me', joinedAt: at, lastHeartbeatAt: at } },
    ...(leadId === null ? {} : { leadId }),
  });
}

function decide(over: Partial<Parameters<typeof leaderResumeDecision>[0]> = {}) {
  return leaderResumeDecision({
    marker, uid: 'me', sessions: [mine(10_000)], sinceSubscribedMs: 500, now: NOW, ...over,
  });
}

function confirm(over: Partial<Parameters<typeof confirmResume>[0]> = {}) {
  return confirmResume({ marker, server: mine(10_000), sessions: [mine(10_000)], now: NOW, ...over });
}

describe('leaderResumeDecision', () => {
  it("asks the server once this account's doc for the marked band is in the list", () => {
    expect(decide({ sessions: [makeSession(), mine(10_000)] })).toEqual({ kind: 'check', groupId: 'group1' });
  });

  it('the list is no proof either way (#1081): another lead id, none, or a silent doc still asks the server', () => {
    expect(decide({ sessions: [mine(10_000, 'group1', 'lead-b')] }).kind).toBe('check');
    expect(decide({ sessions: [mine(10_000, 'group1', null)] }).kind).toBe('check');
    expect(decide({ sessions: [mine(LEADER_AUTO_END_MS + 60_000)] }).kind).toBe('check');
  });

  it('drops a marker with no lead id (written by the build before this one)', () => {
    const s = new Map([[LEADING_MARKER_KEY, JSON.stringify({ uid: 'me', groupId: 'group1', at: NOW - 30_000 })]]);
    const store = { getItem: (k: string) => s.get(k) ?? null, setItem: () => {}, removeItem: () => {} };
    const old = readLeadingMarker(store);
    expect(old).toBeNull();
    expect(decide({ marker: old })).toEqual({ kind: 'drop' });
  });

  it('drops with no marker, or a marker for another account', () => {
    expect(decide({ marker: null })).toEqual({ kind: 'drop' });
    expect(decide({ marker: { ...marker, uid: 'someone-else' } })).toEqual({ kind: 'drop' });
  });

  it('drops a marker older than the leader timeout: the live session is led from another device now', () => {
    expect(decide({ marker: { ...marker, at: NOW - LEADER_AUTO_END_MS - 1 } })).toEqual({ kind: 'drop' });
    expect(decide({ marker: { ...marker, at: NOW - LEADER_AUTO_END_MS } }).kind).toBe('check');
    // Dropped at once, with no wait for the session to turn up.
    expect(decide({ marker: { ...marker, at: NOW - LEADER_AUTO_END_MS - 1 }, sessions: [] })).toEqual({ kind: 'drop' });
  });

  it("never asks about another leader's session, or this account's session in another band", () => {
    expect(decide({ sessions: [makeSession()] })).toEqual({ kind: 'wait' });
    expect(decide({ sessions: [mine(10_000, 'group2')] })).toEqual({ kind: 'wait' });
  });

  it('waits for the marked session to turn up, and gives up after the wait', () => {
    expect(decide({ sessions: [], sinceSubscribedMs: RESUME_WAIT_MS })).toEqual({ kind: 'wait' });
    expect(decide({ sessions: [], sinceSubscribedMs: RESUME_WAIT_MS + 1 })).toEqual({ kind: 'drop' });
  });
});

describe('confirmResume, on the server copy of the doc (#1081)', () => {
  it("resumes when the server's doc carries the marker's lead id and the list shows it", () => {
    const server = mine(10_000);
    expect(confirm({ server })).toEqual({ kind: 'resume', session: server, leadId: 'lead-a' });
  });

  it('drops when the server holds another lead id: the account shared on another device', () => {
    expect(confirm({ server: mine(10_000, 'group1', 'lead-b') })).toEqual({ kind: 'drop' });
    // Even when the (cached) list still shows this device's id.
    expect(confirm({ server: mine(10_000, 'group1', 'lead-b'), sessions: [mine(10_000)] })).toEqual({ kind: 'drop' });
  });

  it('drops a server doc with no lead id (made by an older build), or no doc at all', () => {
    expect(confirm({ server: mine(10_000, 'group1', null) })).toEqual({ kind: 'drop' });
    expect(confirm({ server: null })).toEqual({ kind: 'drop' });
  });

  it('drops a server doc silent past the leader timeout; exactly the timeout still resumes', () => {
    expect(confirm({ server: mine(LEADER_AUTO_END_MS + 1) })).toEqual({ kind: 'drop' });
    expect(confirm({ server: mine(LEADER_AUTO_END_MS) }).kind).toBe('resume');
  });

  it('keeps the age check: a marker past the leader timeout drops even with the matching doc', () => {
    expect(confirm({ marker: { ...marker, at: NOW - LEADER_AUTO_END_MS - 1 } })).toEqual({ kind: 'drop' });
  });

  it('waits while the list does not show the doc under the marker\'s id yet', () => {
    expect(confirm({ sessions: [] })).toEqual({ kind: 'wait' });
    expect(confirm({ sessions: [mine(10_000, 'group1', 'lead-old')] })).toEqual({ kind: 'wait' });
  });
});

describe('the leading marker', () => {
  function store(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); },
      removeItem: (k: string) => { data.delete(k); },
    };
  }

  it('is written, read back and cleared', () => {
    const s = store();
    writeLeadingMarker(marker, s);
    expect(readLeadingMarker(s)).toEqual(marker);
    writeLeadingMarker(null, s);
    expect(s.data.has(LEADING_MARKER_KEY)).toBe(false);
    expect(readLeadingMarker(s)).toBeNull();
  });

  it('reads anything malformed as no marker', () => {
    for (const raw of ['', 'not json', 'null', '"x"', '{}', '{"uid":"me"}', '{"uid":"","groupId":"g"}', '{"uid":1,"groupId":"g","at":5}', '{"uid":"me","groupId":"g"}', '{"uid":"me","groupId":"g","at":"5"}', '{"uid":"me","groupId":"g","at":5}', '{"uid":"me","groupId":"g","at":5,"leadId":""}', '{"uid":"me","groupId":"g","at":5,"leadId":7}']) {
      expect(readLeadingMarker(store({ [LEADING_MARKER_KEY]: raw }))).toBeNull();
    }
  });

  it('ignores storage that throws, or that is not there', () => {
    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(readLeadingMarker(broken)).toBeNull();
    expect(() => writeLeadingMarker(marker, broken)).not.toThrow();
    expect(() => writeLeadingMarker(null, broken)).not.toThrow();
    expect(readLeadingMarker(null)).toBeNull();
    expect(() => writeLeadingMarker(marker, null)).not.toThrow();
  });
});
