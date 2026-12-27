import { describe, it, expect, vi, beforeEach } from 'vitest';
import { updateDoc, setDoc, deleteDoc, runTransaction } from 'firebase/firestore';
import {
  subscribeToGroupSessions,
  subscribeToSessions,
  getSessionLiveness,
  heartbeat,
  stopSharing,
  serializeSharedSong,
  parseSharedSong,
  parsePlayhead,
  serializePlayhead,
  writeLeaderSession,
  leaderUpdateFields,
  type GrooveSyncSession,
  type SharedSong,
  type Playhead,
} from './grooveSyncService';
import { PLACEHOLDER_ORIGIN } from '@/utils/grooveSyncLeaderPlayhead';

// --- Firestore mocks (subscribeToSession gating tests drive the snapshot handler directly) ---

// Multi-leader: the service listens to the whole session COLLECTION per
// group — a fake snapshot is a list of {id, data()} docs.
interface FakeDoc {
  id: string;
  data: () => unknown;
}
interface FakeCollectionSnapshot {
  docs: FakeDoc[];
}
type SnapshotHandler = (snap: FakeCollectionSnapshot) => void;
let snapshotHandler: SnapshotHandler | null = null;

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  collection: vi.fn(() => ({})),
  onSnapshot: vi.fn((_ref: unknown, onNext: SnapshotHandler) => {
    snapshotHandler = onNext;
    return vi.fn();
  }),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  setDoc: vi.fn().mockResolvedValue(undefined),
  deleteField: vi.fn(() => 'DELETE_FIELD'),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  runTransaction: vi.fn().mockResolvedValue(undefined),
}));

// The real toSession is not exported, so these tests reach it the way the
// app does: one fake snapshot through subscribeToGroupSessions, and the
// session it delivers. The clock is pinned to PARSE_NOW so the fixtures'
// fixed timestamps are live (the listener drops a session older than 15
// minutes and a participant older than 2).
const PARSE_NOW = new Date('2026-01-15T12:00:00Z');

function toSession(groupId: string, data: object, docId = 'leader-doc'): GrooveSyncSession {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(PARSE_NOW);
  try {
    let delivered: GrooveSyncSession[] | undefined;
    subscribeToGroupSessions(groupId, (sessions) => { delivered = sessions; });
    snapshotHandler!({ docs: [{ id: docId, data: () => data }] });
    if (delivered?.length !== 1) throw new Error(`expected one session, got ${delivered?.length}`);
    return delivered[0];
  } finally {
    vi.useRealTimers();
  }
}

describe('SharedSong params field', () => {
  it('includes params in SharedSong type', () => {
    const song: SharedSong = {
      title: 'Blue Bossa',
      concertKey: 'c',
      source: 'standard',
      params: { useAlternateChords: true, noIntro: true },
    };

    expect(song.params).toEqual({ useAlternateChords: true, noIntro: true });
  });

  it('allows SharedSong without params (backward compatible)', () => {
    const song: SharedSong = {
      title: 'Blue Bossa',
      concertKey: 'c',
      source: 'standard',
    };

    expect(song.params).toBeUndefined();
  });

  it('includes all chart modification fields in SharedSong', () => {
    const song: SharedSong = {
      title: 'Autumn Leaves',
      concertKey: 'g',
      source: 'standard',
      octaveOffset: 1,
      lyricsLanguage: 'french',
      params: { useAlternateChords: true },
      currentPage: 0,
      pageCount: 2,
      visiblePages: 2,
    };

    expect(song.title).toBe('Autumn Leaves');
    expect(song.concertKey).toBe('g');
    expect(song.octaveOffset).toBe(1);
    expect(song.lyricsLanguage).toBe('french');
    expect(song.params).toEqual({ useAlternateChords: true });
    expect(song.currentPage).toBe(0);
    expect(song.pageCount).toBe(2);
    expect(song.visiblePages).toBe(2);
  });
});

describe('toSession round-trip', () => {
  const now = new Date('2026-01-15T12:00:00Z');

  it('preserves params through Firestore data transformation', () => {
    const firestoreData = {
      leaderId: 'user123',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        source: 'standard',
        octaveOffset: 0,
        currentPage: 0,
        pageCount: 1,
        visiblePages: 1,
        lyricsLanguage: 'french',
        params: { useAlternateChords: true, noIntro: true },
      },
    };

    const session = toSession('group1', firestoreData);

    expect(session.currentSong).not.toBeNull();
    expect(session.currentSong!.params).toEqual({ useAlternateChords: true, noIntro: true });
    expect(session.currentSong!.lyricsLanguage).toBe('french');
    expect(session.currentSong!.octaveOffset).toBe(0);
  });

  it('handles missing params gracefully (old leader without params support)', () => {
    const firestoreData = {
      leaderId: 'user123',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        source: 'standard',
      },
    };

    const session = toSession('group1', firestoreData);

    expect(session.currentSong).not.toBeNull();
    expect(session.currentSong!.params).toBeUndefined();
    expect(session.currentSong!.lyricsLanguage).toBeUndefined();
    expect(session.currentSong!.octaveOffset).toBeUndefined();
  });

  it('handles empty params object', () => {
    const firestoreData = {
      leaderId: 'user123',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        params: {},
      },
    };

    const session = toSession('group1', firestoreData);

    expect(session.currentSong!.params).toEqual({});
  });

  it('handles null currentSong', () => {
    const firestoreData = {
      leaderId: 'user123',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      currentSong: null,
    };

    const session = toSession('group1', firestoreData);

    expect(session.currentSong).toBeNull();
  });

  it('preserves string and boolean params in full round-trip', () => {
    const song: SharedSong = {
      title: 'Lullaby of Birdland',
      concertKey: 'ef',
      source: 'standard',
      octaveOffset: -1,
      currentPage: 1,
      pageCount: 3,
      visiblePages: 2,
      lyricsLanguage: 'portuguese',
      params: { noIntro: true, useAlternateChords: true, whatClef: 'alto' },
    };

    // Simulate Firestore write then read
    const firestoreData = {
      leaderId: 'user456',
      leaderName: 'Eric',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      currentSong: { ...song },
    };

    const session = toSession('group2', firestoreData);

    expect(session.currentSong).toEqual(song);
    expect(session.leaderId).toBe('user456');
    expect(session.leaderName).toBe('Eric');
    expect(session.groupId).toBe('group2');
  });
  const doc = (currentSong: Record<string, unknown>) => ({
    leaderId: 'user123',
    leaderName: 'Nico',
    startedAt: { toDate: () => now },
    lastActivityAt: { toDate: () => now },
    currentSong,
  });

  it('carries the snapshot doc id as docId', () => {
    const session = toSession('group1', doc({ title: 'Blue Bossa', concertKey: 'c' }), 'user123');
    expect(session.docId).toBe('user123');
  });

  it('normalizes a chart-form key to API form (#240)', () => {
    const session = toSession('group1', doc({ title: 'Blue Bossa', concertKey: 'Eb', source: 'barstock' }));
    expect(session.currentSong!.concertKey).toBe('ef');
  });

  it('keeps a positive tempo and a time signature; drops a zero tempo and an empty signature', () => {
    const kept = toSession('group1', doc({ title: 'Autumn Leaves', concertKey: 'g', tempoBpm: 132, timeSignature: '3/4' }));
    expect(kept.currentSong).toMatchObject({ tempoBpm: 132, timeSignature: '3/4' });
    const dropped = toSession('group1', doc({ title: 'Autumn Leaves', concertKey: 'g', tempoBpm: 0, timeSignature: '' }));
    expect(dropped.currentSong).not.toHaveProperty('tempoBpm');
    expect(dropped.currentSong).not.toHaveProperty('timeSignature');
  });

  it('keeps a known layout and reads an unknown one as absent (#987)', () => {
    expect(toSession('group1', doc({ title: 'Lush Life', concertKey: 'df', layout: 'compact' })).currentSong!.layout).toBe('compact');
    expect(toSession('group1', doc({ title: 'Lush Life', concertKey: 'df', layout: 'huge' })).currentSong).not.toHaveProperty('layout');
  });

  it('carries the chart reference (#683)', () => {
    const session = toSession('group1', doc({
      title: 'Blue Bossa', concertKey: 'c', source: 'pdf', chartId: 'eric/blue-bossa', version: 'abc123', userHeld: true,
    }));
    expect(session.currentSong).toMatchObject({ source: 'pdf', chartId: 'eric/blue-bossa', version: 'abc123', userHeld: true });
  });
});

describe('toSession participants', () => {
  const now = new Date('2026-01-15T12:00:00Z');
  const oneMinAgo = new Date('2026-01-15T11:59:00Z');

  it('parses participants map with single participant', () => {
    const session = toSession('group1', {
      leaderId: 'user1',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      participants: {
        user1: {
          name: 'Nico',
          joinedAt: { toDate: () => now },
          lastHeartbeatAt: { toDate: () => now },
        },
      },
    });

    expect(Object.keys(session.participants)).toHaveLength(1);
    expect(session.participants['user1'].name).toBe('Nico');
    expect(session.participants['user1'].joinedAt).toEqual(now);
    expect(session.participants['user1'].lastHeartbeatAt).toEqual(now);
  });

  it('parses participants map with multiple participants', () => {
    const session = toSession('group1', {
      leaderId: 'user1',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      participants: {
        user1: {
          name: 'Nico',
          joinedAt: { toDate: () => now },
          lastHeartbeatAt: { toDate: () => now },
        },
        user2: {
          name: 'Eric',
          joinedAt: { toDate: () => oneMinAgo },
          lastHeartbeatAt: { toDate: () => oneMinAgo },
        },
      },
    });

    expect(Object.keys(session.participants)).toHaveLength(2);
    expect(session.participants['user1'].name).toBe('Nico');
    expect(session.participants['user2'].name).toBe('Eric');
    expect(session.participants['user2'].joinedAt).toEqual(oneMinAgo);
  });

  it('returns empty participants when field is missing (backward compat)', () => {
    const session = toSession('group1', {
      leaderId: 'user1',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
    });

    expect(session.participants).toEqual({});
  });

  it('returns empty participants when field is undefined', () => {
    const session = toSession('group1', {
      leaderId: 'user1',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      participants: undefined,
    });

    expect(session.participants).toEqual({});
  });
});

describe('toSession songStartedAt', () => {
  const now = new Date('2026-01-15T12:00:00Z');

  it('parses songStartedAt timestamp', () => {
    const session = toSession('group1', {
      leaderId: 'user1',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
      songStartedAt: { toDate: () => now },
    });

    expect(session.songStartedAt).toEqual(now);
  });

  it('returns null when songStartedAt is missing (backward compat)', () => {
    const session = toSession('group1', {
      leaderId: 'user1',
      leaderName: 'Nico',
      startedAt: { toDate: () => now },
      lastActivityAt: { toDate: () => now },
    });

    expect(session.songStartedAt).toBeNull();
  });
});

describe('toSession leadId (#1081)', () => {
  const now = new Date('2026-01-15T12:00:00Z');
  const base = { leaderId: 'user1', leaderName: 'Nico', startedAt: { toDate: () => now }, lastActivityAt: { toDate: () => now } };

  it('reads a non-empty string', () => {
    expect(toSession('group1', { ...base, leadId: 'lead-a' }).leadId).toBe('lead-a');
  });

  it('reads anything else as absent (an older build wrote none)', () => {
    for (const leadId of [undefined, '', 7, null, true, { id: 'x' }]) {
      expect('leadId' in toSession('group1', { ...base, leadId })).toBe(false);
    }
  });
});

describe('subscribeToGroupSessions equality gating (#229)', () => {
  const ts = (d: Date) => ({ toDate: () => d });
  const startedAt = new Date(Date.now() - 30_000);

  // Recent timestamps so neither the 15-min session staleness nor the 2-min
  // participant cleanup kicks in.
  function sessionData(overrides: Record<string, unknown> = {}, heartbeatAt = new Date()) {
    return {
      leaderId: 'leader1',
      leaderName: 'Eric',
      startedAt: ts(startedAt),
      lastActivityAt: ts(heartbeatAt),
      songStartedAt: ts(startedAt),
      participants: {
        leader1: { name: 'Eric', joinedAt: ts(startedAt), lastHeartbeatAt: ts(heartbeatAt) },
        user1: { name: 'Nico', joinedAt: ts(startedAt), lastHeartbeatAt: ts(heartbeatAt) },
      },
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        source: 'standard',
        octaveOffset: 0,
        currentPage: 0,
        pageCount: 2,
      },
      ...overrides,
    };
  }

  function push(data: unknown, docId = 'leader1') {
    snapshotHandler!({ docs: [{ id: docId, data: () => data }] });
  }

  let groupCounter = 0;
  function subscribe() {
    const groupId = `gate-group-${groupCounter++}`;
    const callback = vi.fn();
    subscribeToGroupSessions(groupId, (sessions: GrooveSyncSession[]) => callback(sessions));
    return { groupId, callback };
  }

  beforeEach(() => {
    snapshotHandler = null;
  });

  it('delivers the first snapshot', () => {
    const { callback } = subscribe();
    push(sessionData());
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0]).toHaveLength(1);
    expect(callback.mock.calls[0][0][0]?.currentSong?.title).toBe('Blue Bossa');
    expect(callback.mock.calls[0][0][0]?.docId).toBe('leader1');
  });

  it('heartbeat-only change does NOT invoke the callback, but liveness still flows', () => {
    const { groupId, callback } = subscribe();
    const t1 = new Date();
    push(sessionData({}, t1));
    expect(callback).toHaveBeenCalledTimes(1);

    const t2 = new Date(t1.getTime() + 5_000);
    push(sessionData({}, t2)); // only lastActivityAt + lastHeartbeatAt moved
    expect(callback).toHaveBeenCalledTimes(1); // gated

    const liveness = getSessionLiveness(groupId, 'leader1');
    expect(liveness?.lastActivityAt).toEqual(t2);
    expect(liveness?.leaderHeartbeatAt).toEqual(t2);
  });

  it('page change invokes the callback', () => {
    const { callback } = subscribe();
    push(sessionData());
    push(sessionData({
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        source: 'standard',
        octaveOffset: 0,
        currentPage: 1,
        pageCount: 2,
      },
    }));
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[1][0][0]?.currentSong?.currentPage).toBe(1);
  });

  it('song change invokes the callback', () => {
    const { callback } = subscribe();
    push(sessionData());
    push(sessionData({
      currentSong: {
        title: 'Autumn Leaves',
        concertKey: 'g',
        source: 'standard',
        octaveOffset: 0,
        currentPage: 0,
        pageCount: 2,
      },
    }));
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[1][0][0]?.currentSong?.title).toBe('Autumn Leaves');
  });

  it('participant join invokes the callback', () => {
    const { callback } = subscribe();
    const t1 = new Date();
    push(sessionData({}, t1));
    const data = sessionData({}, t1) as { participants: Record<string, unknown> };
    data.participants['user2'] = { name: 'Ana', joinedAt: ts(t1), lastHeartbeatAt: ts(t1) };
    push(data);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('doc deletion delivers an empty list once and clears liveness', () => {
    const { groupId, callback } = subscribe();
    push(sessionData());
    snapshotHandler!({ docs: [] });
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[1][0]).toEqual([]);
    expect(getSessionLiveness(groupId, 'leader1')).toBeNull();

    // Repeated empty snapshots stay gated (empty equals empty)
    snapshotHandler!({ docs: [] });
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('a second leader doc is a second delivered session (multi-leader)', () => {
    const { callback } = subscribe();
    push(sessionData());
    snapshotHandler!({
      docs: [
        { id: 'leader1', data: () => sessionData() },
        { id: 'leader2', data: () => sessionData({ leaderId: 'leader2', leaderName: 'Ana' }) },
      ],
    });
    expect(callback).toHaveBeenCalledTimes(2);
    const delivered = callback.mock.calls[1][0] as GrooveSyncSession[];
    expect(delivered.map((s) => s.leaderId).sort()).toEqual(['leader1', 'leader2']);
  });

  // #1055: an older build still leading keeps writing `current` beside its own doc.
  it.each([['leader1'], [undefined]])('a write to `current` (mirroredFrom: %s) delivers nothing', (mirroredFrom) => {
    const { callback } = subscribe();
    push(sessionData());
    snapshotHandler!({
      docs: [
        { id: 'current', data: () => sessionData({ mirroredFrom }) },
        { id: 'leader1', data: () => sessionData() },
      ],
    });
    expect(callback).toHaveBeenCalledTimes(1);
    expect((callback.mock.calls[0][0] as GrooveSyncSession[]).map((s) => s.docId)).toEqual(['leader1']);
  });

  it('subscribeToSessions delivers the combined list by startedAt, ties by leaderId', () => {
    const callback = vi.fn();
    subscribeToSessions([`gate-group-${groupCounter++}`], callback);
    const led = (leaderId: string, secondsLater: number) => ({
      id: leaderId,
      data: () => sessionData({ leaderId, startedAt: ts(new Date(startedAt.getTime() + secondsLater * 1000)) }),
    });
    snapshotHandler!({ docs: [led('uidC', 9), led('uidB', 1), led('uidA', 9)] });
    expect((callback.mock.calls[0][0] as GrooveSyncSession[]).map((s) => s.leaderId)).toEqual(['uidB', 'uidA', 'uidC']);
  });

  // #705: scroll-follow is gone, but a stale web tab or the retired iOS app can still
  // write its two fields. They are read without error and never surface.
  it('ignores scrollPos and scrollAnchor on a doc that still carries them', () => {
    const { callback } = subscribe();
    push(sessionData({
      scrollPos: { row: 3, atTop: false, atBottom: false },
      scrollAnchor: { firstLine: 1, lastLine: 8 },
    }));
    expect(callback).toHaveBeenCalledTimes(1);
    const delivered = callback.mock.calls[0][0][0] as Record<string, unknown>;
    expect(delivered.currentSong).toMatchObject({ title: 'Blue Bossa' });
    expect(delivered).not.toHaveProperty('scrollPos');
    expect(delivered).not.toHaveProperty('scrollAnchor');

    // A scroll-only write from such a leader is not content any more.
    push(sessionData({
      scrollPos: { row: 9, atTop: false, atBottom: true },
      scrollAnchor: { firstLine: 9, lastLine: 16 },
    }));
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

// #1055: the compat mirror at session/current is gone; a write has one target.
// (GrooveSyncContext.currentDoc.test.tsx runs the same through the context.)
describe('every leader write goes to the per-leader doc and no other (#1055)', () => {
  const song: SharedSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard' };
  const playhead: Playhead = { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: PLACEHOLDER_ORIGIN };

  it.each<[string, () => Promise<void>]>([
    ['heartbeat', () => heartbeat('g1', 'leader1', 'leader1', 'Nico', true)],
    ['stopSharing', () => stopSharing('g1', 'leader1')],
    ['writeLeaderSession, a create', () => writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'create', song, playhead: null })],
    ['writeLeaderSession, a song change', () => writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'song', song, playhead })],
    ['writeLeaderSession, an update', () => writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'update', song, playhead: 'keep' })],
  ])('%s', async (_name, write) => {
    vi.clearAllMocks();
    await write();
    const written = [setDoc, updateDoc, deleteDoc].flatMap((fn) => vi.mocked(fn as typeof deleteDoc).mock.calls.map((c) => c[0]));
    expect(written).toEqual([{ path: 'groups/g1/session/leader1' }]);
    expect(runTransaction).not.toHaveBeenCalled();
  });
});

// --- #240 write-site normalization ------------------------------------------
// The leader's broadcast is the one Groove Sync write that used to put chart
// form on the wire: a leader on a barstock or derived chart holds 'Ebm', every
// follower resolves keys in API form. The READ half (toSession, line 303) has
// normalized since phase 1 — this closes the source.

describe('serializeSharedSong normalizes the broadcast key (#240)', () => {
  it('chart form in, API form out', () => {
    expect(serializeSharedSong({ title: 'Sunny', concertKey: 'Ebm', source: 'barstock' }).concertKey)
      .toBe('efm');
  });

  it('word form and Unicode accidentals too', () => {
    expect(serializeSharedSong({ title: 'Sunny', concertKey: 'Eb minor', source: 'barstock' }).concertKey)
      .toBe('efm');
    expect(serializeSharedSong({ title: 'Sunny', concertKey: ' E♭ ', source: 'standard' }).concertKey)
      .toBe('ef');
  });

  it('canonical form is untouched, empty stays empty', () => {
    expect(serializeSharedSong({ title: 'Sunny', concertKey: 'efm', source: 'standard' }).concertKey)
      .toBe('efm');
    expect(serializeSharedSong({ title: 'Sunny', concertKey: '', source: 'standard' }).concertKey)
      .toBe('');
  });

  it('leaves every other field alone', () => {
    const out = serializeSharedSong({
      title: 'Sunny', concertKey: 'Bb', source: 'standard',
      octaveOffset: -1, currentPage: 2, pageCount: 3,
    });
    expect(out).toEqual({
      title: 'Sunny', concertKey: 'bf', source: 'standard',
      octaveOffset: -1, currentPage: 2, pageCount: 3,
    });
  });
});

// #683: the session's song names the leader's chart by its reference. Three
// optional fields and a 'pdf' source; old docs and malformed values decode
// to the field being absent.
describe('SharedSong chart reference fields (#683)', () => {
  type RawSong = Parameters<typeof parseSharedSong>[0];

  const referenced: SharedSong = {
    title: 'Blue in Green',
    concertKey: 'c',
    source: 'pdf',
    octaveOffset: 0,
    currentPage: 1,
    pageCount: 4,
    chartId: 'nico/blue-in-green',
    version: 'a1b2c3',
    userHeld: true,
  };

  it('serializeSharedSong → parseSharedSong round-trips chartId, version, userHeld and the pdf source', () => {
    const wire = serializeSharedSong(referenced);
    expect(wire).toMatchObject({
      source: 'pdf',
      chartId: 'nico/blue-in-green',
      version: 'a1b2c3',
      userHeld: true,
    });
    expect(parseSharedSong(wire as RawSong)).toEqual(referenced);
  });

  it('a song without a reference serializes with none of the three keys', () => {
    const wire = serializeSharedSong({ title: 'Blue Bossa', concertKey: 'c', source: 'standard' });
    expect(wire).not.toHaveProperty('chartId');
    expect(wire).not.toHaveProperty('version');
    expect(wire).not.toHaveProperty('userHeld');
  });

  it.each([
    ['chartId', ''],
    ['chartId', 42],
    ['chartId', null],
    ['version', null],
    ['version', ''],
    ['version', 7],
    ['userHeld', 'true'],
    ['userHeld', false],
    ['userHeld', 1],
  ])('parseSharedSong reads %s: %j as absent (never throws)', (field, value) => {
    const raw = { title: 'Blue Bossa', concertKey: 'c', source: 'standard', [field]: value } as RawSong;
    const song = parseSharedSong(raw);
    expect(song).not.toBeNull();
    expect(song).not.toHaveProperty(field);
  });

  it('an old doc with no reference fields parses as before', () => {
    const song = parseSharedSong({ title: 'Blue Bossa', concertKey: 'c', source: 'standard' });
    expect(song).not.toHaveProperty('chartId');
    expect(song).not.toHaveProperty('version');
    expect(song).not.toHaveProperty('userHeld');
  });
});

// #1073: the leader's song counter rides on currentSong and on the playhead.
// Older builds never write it and ignore it; a malformed value reads as absent.
describe('songSeq on the wire (#1073)', () => {
  type RawSong = Parameters<typeof parseSharedSong>[0];
  type RawPlayhead = Parameters<typeof parsePlayhead>[0];

  const base = { title: 'Blue Bossa', concertKey: 'c', source: 'standard' };
  const rawPlayhead = (extra: Record<string, unknown> = {}): RawPlayhead =>
    ({
      bpm: 120,
      beatsPerMeasure: 4,
      playing: true,
      originMeasure: 0,
      originAt: { toDate: () => new Date('2026-11-24T20:00:00Z') },
      ...extra,
    }) as RawPlayhead;

  it('parseSharedSong keeps a positive integer songSeq', () => {
    expect(parseSharedSong({ ...base, songSeq: 3 } as RawSong)?.songSeq).toBe(3);
  });

  it.each([[0], [-1], [1.5], ['3'], [null], [Number.NaN]])('parseSharedSong reads songSeq %j as absent', (value) => {
    const song = parseSharedSong({ ...base, songSeq: value } as RawSong);
    expect(song).not.toBeNull();
    expect(song).not.toHaveProperty('songSeq');
  });

  it('parseSharedSong on a map without songSeq has no songSeq key', () => {
    expect(parseSharedSong(base as RawSong)).not.toHaveProperty('songSeq');
  });

  it('parsePlayhead keeps a positive integer songSeq', () => {
    expect(parsePlayhead(rawPlayhead({ songSeq: 2 }))?.songSeq).toBe(2);
  });

  it('parsePlayhead with a malformed songSeq still parses, without the key', () => {
    const playhead = parsePlayhead(rawPlayhead({ songSeq: 'x' }));
    expect(playhead).not.toBeNull();
    expect(playhead).not.toHaveProperty('songSeq');
  });

  it('parsePlayhead without songSeq has no songSeq key', () => {
    expect(parsePlayhead(rawPlayhead())).not.toHaveProperty('songSeq');
  });

  it('serializeSharedSong writes songSeq when present and omits the key when absent', () => {
    expect(serializeSharedSong({ ...(base as SharedSong), songSeq: 4 }).songSeq).toBe(4);
    expect(serializeSharedSong(base as SharedSong)).not.toHaveProperty('songSeq');
  });

  it('serializePlayhead writes songSeq when present and omits the key when absent', () => {
    const playhead: Playhead = {
      bpm: 120,
      beatsPerMeasure: 4,
      playing: true,
      originMeasure: 0,
      originAt: new Date('2026-11-24T20:00:00Z'),
    };
    expect(serializePlayhead({ ...playhead, songSeq: 2 }).songSeq).toBe(2);
    expect(serializePlayhead(playhead)).not.toHaveProperty('songSeq');
  });
});

// #1073: the leader's one write function. A create is a setDoc; a song change
// and an update are one updateDoc of whole fields (never a dotted currentSong.*
// or participants.* key).
describe('writeLeaderSession (#1073)', () => {
  const song: SharedSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard', songSeq: 1, currentPage: 2, pageCount: 4 };
  const playhead: Playhead = {
    bpm: 120,
    beatsPerMeasure: 4,
    playing: true,
    originMeasure: 0,
    originAt: PLACEHOLDER_ORIGIN,
    songSeq: 1,
  };
  interface CreatePayload {
    leaderId: string;
    leaderName: string;
    startedAt: unknown;
    lastActivityAt: unknown;
    songStartedAt: unknown;
    currentSong: Record<string, unknown>;
    participants: Record<string, unknown>;
    playhead?: Record<string, unknown>;
  }
  const updateFields = () => vi.mocked(updateDoc).mock.calls[0][1] as unknown as Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a create calls setDoc once on the leader doc with the whole song and the leader participant', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'create', song, playhead: null });
    expect(setDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).not.toHaveBeenCalled();
    const [ref, payload] = vi.mocked(setDoc).mock.calls[0] as unknown as [unknown, CreatePayload];
    expect(ref).toEqual({ path: 'groups/g1/session/leader1' });
    expect(payload.leaderId).toBe('leader1');
    expect(payload.leaderName).toBe('Nico');
    expect(payload.currentSong.songSeq).toBe(1);
    expect(payload.currentSong.currentPage).toBe(2);
    expect(payload.songStartedAt).toBe('SERVER_TS');
    expect(payload.startedAt).toBe('SERVER_TS');
    expect(payload.lastActivityAt).toBe('SERVER_TS');
    expect(payload.participants.leader1).toMatchObject({ name: 'Nico', device: 'web' });
    expect('playhead' in payload).toBe(false);
  });

  it('a create writes the lead id when given, and none without (#1081)', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'create', song, playhead: null }, 'lead-a');
    expect((vi.mocked(setDoc).mock.calls[0][1] as Record<string, unknown>).leadId).toBe('lead-a');
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'create', song, playhead: null });
    expect('leadId' in (vi.mocked(setDoc).mock.calls[1][1] as Record<string, unknown>)).toBe(false);
  });

  it('a song or update write never touches the lead id (#1081)', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'song', song, playhead: null }, 'lead-a');
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'update', song, playhead: 'keep' }, 'lead-a');
    for (const call of vi.mocked(updateDoc).mock.calls) {
      expect('leadId' in (call[1] as unknown as Record<string, unknown>)).toBe(false);
    }
  });

  it('a create with a playhead writes it with a server originAt and its songSeq', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'create', song, playhead });
    const payload = vi.mocked(setDoc).mock.calls[0][1] as unknown as CreatePayload;
    expect(payload.playhead?.originAt).toBe('SERVER_TS');
    expect(payload.playhead?.songSeq).toBe(1);
  });

  it('a song write replaces currentSong whole, stamps songStartedAt and deletes a null playhead', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'song', song, playhead: null });
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(setDoc).not.toHaveBeenCalled();
    const fields = updateFields();
    expect(fields.currentSong).toEqual(serializeSharedSong(song));
    expect(fields.songStartedAt).toBe('SERVER_TS');
    expect(fields.lastActivityAt).toBe('SERVER_TS');
    expect(fields.playhead).toBe('DELETE_FIELD');
  });

  it('a song write with a playhead sets it in the same write', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'song', song, playhead });
    const fields = updateFields() as { playhead: Record<string, unknown> };
    expect(fields.playhead.originAt).toBe('SERVER_TS');
    expect(fields.playhead.songSeq).toBe(1);
  });

  it('an update with only a song writes exactly lastActivityAt and currentSong', () => {
    const fields = leaderUpdateFields({ kind: 'update', song, playhead: 'keep' });
    expect(Object.keys(fields).sort()).toEqual(['currentSong', 'lastActivityAt']);
  });

  it('an update with only a playhead writes exactly lastActivityAt and playhead', () => {
    const fields = leaderUpdateFields({ kind: 'update', song: 'keep', playhead });
    expect(Object.keys(fields).sort()).toEqual(['lastActivityAt', 'playhead']);
  });

  it('an update with a null playhead deletes the field', () => {
    const fields = leaderUpdateFields({ kind: 'update', song: 'keep', playhead: null });
    expect(fields.playhead).toBe('DELETE_FIELD');
  });

  it('a playhead with a future originAt is written as-is', () => {
    const futureOriginAt = new Date('2026-07-19T20:00:04Z');
    const fields = leaderUpdateFields({ kind: 'update', song: 'keep', playhead: { ...playhead, originAt: futureOriginAt } });
    expect((fields.playhead as Record<string, unknown>).originAt).toBe(futureOriginAt);
  });

  it.each<[string, Parameters<typeof leaderUpdateFields>[0]]>([
    ['song', { kind: 'song', song, playhead }],
    ['update, both parts', { kind: 'update', song, playhead }],
    ['update, song only', { kind: 'update', song, playhead: 'keep' }],
    ['update, playhead only', { kind: 'update', song: 'keep', playhead: null }],
  ])('no key of a %s write starts with currentSong. or participants.', (_name, write) => {
    for (const key of Object.keys(leaderUpdateFields(write))) {
      expect(key.startsWith('currentSong.')).toBe(false);
      expect(key.startsWith('participants.')).toBe(false);
    }
  });

  it('an update leaves songStartedAt alone', () => {
    expect('songStartedAt' in leaderUpdateFields({ kind: 'update', song, playhead })).toBe(false);
  });

  // #240 (PR #403 final review): a barstock leader holds chart-form keys; no
  // write kind may put that form on the wire.
  describe('normalizes currentSong.concertKey at the write site (#240)', () => {
    const barstock: SharedSong = { title: 'Sunny', concertKey: 'Ebm', source: 'barstock' };

    it('a create', async () => {
      await writeLeaderSession('g1', 'leader1', 'Leader One', { kind: 'create', song: barstock, playhead: null });
      const written = vi.mocked(setDoc).mock.calls[0][1] as unknown as CreatePayload;
      expect(written.currentSong.concertKey).toBe('efm');
    });

    it('a song change', async () => {
      await writeLeaderSession('g1', 'leader1', 'Leader One', { kind: 'song', song: barstock, playhead: null });
      expect((updateFields().currentSong as Record<string, unknown>).concertKey).toBe('efm');
    });

    it('a same-song update', async () => {
      await writeLeaderSession('g1', 'leader1', 'Leader One', { kind: 'update', song: barstock, playhead: 'keep' });
      expect((updateFields().currentSong as Record<string, unknown>).concertKey).toBe('efm');
    });
  });

  // #260: a count-in broadcast carries a genuine future Date, which a
  // serverTimestamp() cannot represent, so it is written through as-is.
  it('a create writes a count-in playhead originAt as-is (#260)', async () => {
    const futureOriginAt = new Date('2026-07-19T20:00:04Z');
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'create', song, playhead: { ...playhead, originAt: futureOriginAt } });
    const written = vi.mocked(setDoc).mock.calls[0][1] as unknown as CreatePayload;
    expect(written.playhead?.originAt).toBe(futureOriginAt);
  });

  it('a same-song update replaces the whole map, so a field the song no longer has is not in the write', async () => {
    await writeLeaderSession('g1', 'leader1', 'Nico', { kind: 'update', song, playhead: 'keep' });
    const written = updateFields().currentSong as Record<string, unknown>;
    expect(written).toEqual(serializeSharedSong(song));
    expect(written).not.toHaveProperty('params');
    expect(written).not.toHaveProperty('tempoBpm');
  });
});

// One song of a PDF with many songs: its page range rides on currentSong (chart import, books).
// An older build ignores the field; a malformed value reads as absent.
describe('pages on the wire (a PDF with many songs)', () => {
  type RawSong = Parameters<typeof parseSharedSong>[0];
  const entry: SharedSong = { title: 'Wave', concertKey: 'c', source: 'pdf', version: 'h', userHeld: true, pages: '7-12' };

  it('serializeSharedSong writes pages when set and parseSharedSong reads it back', () => {
    const wire = serializeSharedSong(entry);
    expect(wire.pages).toBe('7-12');
    expect(parseSharedSong(wire as RawSong)).toEqual(entry);
  });

  it('serializeSharedSong leaves pages off when it is not set', () => {
    expect(serializeSharedSong({ ...entry, pages: undefined })).not.toHaveProperty('pages');
  });

  it.each([['12-7'], [7], ['x'], [''], [null]])('parseSharedSong reads pages: %j as absent (never throws)', (value) => {
    const song = parseSharedSong({ ...serializeSharedSong(entry), pages: value } as unknown as RawSong);
    expect(song).not.toBeNull();
    expect(song).not.toHaveProperty('pages');
  });

  it('a share without pages decodes as it did before the field existed', () => {
    const raw = { title: 'Wave', concertKey: 'c', source: 'pdf', version: 'h', userHeld: true } as RawSong;
    expect(parseSharedSong(raw)).toEqual({ title: 'Wave', concertKey: 'c', source: 'pdf', version: 'h', userHeld: true });
  });
});
