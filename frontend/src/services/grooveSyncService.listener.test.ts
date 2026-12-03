// #1073, the edges: what the session listener does on an error, and with a
// session past the 15-minute timeout. Firestore is mocked so each attached
// listener's two callbacks can be driven by hand.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { deleteDoc } from 'firebase/firestore';
import { subscribeToGroupSessions, type GrooveSyncSession } from './grooveSyncService';

interface Attached {
  next: (snap: { docs: { id: string; data: () => unknown }[] }) => void;
  error: (err: { code: string }) => void;
  unsubscribe: ReturnType<typeof vi.fn>;
}
const attached: Attached[] = [];

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
  collection: vi.fn(() => ({})),
  onSnapshot: vi.fn((_ref: unknown, next: Attached['next'], error: Attached['error']) => {
    const unsubscribe = vi.fn();
    attached.push({ next, error, unsubscribe });
    return unsubscribe;
  }),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  setDoc: vi.fn().mockResolvedValue(undefined),
  deleteField: vi.fn(() => 'DELETE_FIELD'),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  runTransaction: vi.fn().mockResolvedValue(undefined),
}));

const T0 = new Date('2026-11-24T18:00:00Z');
const ts = (date: Date) => ({ toDate: () => date });

function sessionDoc(leaderId: string, silentMs = 0) {
  const at = ts(new Date(T0.getTime() - silentMs));
  return {
    id: leaderId,
    data: () => ({
      leaderId,
      leaderName: leaderId,
      startedAt: at,
      lastActivityAt: at,
      songStartedAt: at,
      currentSong: { title: 'Blue Bossa', concertKey: 'c', source: 'standard' },
      participants: { [leaderId]: { name: leaderId, joinedAt: at, lastHeartbeatAt: at } },
    }),
  };
}

let delivered: GrooveSyncSession[][];
const subscribe = () => subscribeToGroupSessions('group1', (sessions) => { delivered.push(sessions); }, 'me');
const leaders = () => delivered.map((list) => list.map((s) => s.leaderId));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.mocked(deleteDoc).mockClear();
  attached.length = 0;
  delivered = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a session past the 15-minute timeout', () => {
  it('is hidden on this device and never deleted: the judgement rests on this device\'s clock', () => {
    subscribe();
    attached[0].next({ docs: [sessionDoc('live'), sessionDoc('silent', 15 * 60_000 + 1000)] });
    expect(leaders()).toEqual([['live']]);
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  it('a device whose clock runs 20 minutes fast hides every session and deletes none', () => {
    vi.setSystemTime(new Date(T0.getTime() + 20 * 60_000));
    subscribe();
    const at = ts(T0);
    const doc = sessionDoc('live');
    attached[0].next({ docs: [{ ...doc, data: () => ({ ...(doc.data() as object), lastActivityAt: at, participants: {} }) }] });
    expect(leaders()).toEqual([[]]);
    expect(deleteDoc).not.toHaveBeenCalled();
  });
});

describe('a listener error', () => {
  it('keeps the sessions already delivered and listens again after a second', () => {
    subscribe();
    attached[0].next({ docs: [sessionDoc('leader1')] });
    attached[0].error({ code: 'unavailable' });

    expect(leaders()).toEqual([['leader1']]);
    expect(attached).toHaveLength(1);
    vi.advanceTimersByTime(999);
    expect(attached).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(attached).toHaveLength(2);

    // The new listener's first snapshot holds the same session: nothing new to say.
    attached[1].next({ docs: [sessionDoc('leader1')] });
    expect(leaders()).toEqual([['leader1']]);
    // And it is live: a session that ended meanwhile is reported.
    attached[1].next({ docs: [] });
    expect(leaders()).toEqual([['leader1'], []]);
  });

  it('waits twice as long after each failure in a row, up to 30 s, and starts over after a snapshot', () => {
    subscribe();
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      attached[attached.length - 1].error({ code: 'unavailable' });
      const before = attached.length;
      let waited = 0;
      while (attached.length === before && waited < 120_000) {
        vi.advanceTimersByTime(1000);
        waited += 1000;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    attached[attached.length - 1].next({ docs: [] });
    attached[attached.length - 1].error({ code: 'unavailable' });
    const before = attached.length;
    vi.advanceTimersByTime(1000);
    expect(attached.length).toBe(before + 1);
  });

  it('a refusal (no longer in the band) says the sessions are gone, once, and does not listen again', () => {
    subscribe();
    attached[0].next({ docs: [sessionDoc('leader1')] });
    attached[0].error({ code: 'permission-denied' });
    expect(leaders()).toEqual([['leader1'], []]);
    vi.advanceTimersByTime(120_000);
    expect(attached).toHaveLength(1);
  });

  it('unsubscribing while waiting cancels the retry; unsubscribing later stops the current listener', () => {
    const stop = subscribe();
    attached[0].error({ code: 'unavailable' });
    stop();
    vi.advanceTimersByTime(120_000);
    expect(attached).toHaveLength(1);

    const stopSecond = subscribe();
    attached[1].error({ code: 'unavailable' });
    vi.advanceTimersByTime(1000);
    expect(attached).toHaveLength(3);
    stopSecond();
    expect(attached[2].unsubscribe).toHaveBeenCalledTimes(1);
  });
});
