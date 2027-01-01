// An account in two bands: the session list's first answer waits for every
// band. The real service over the in-memory Firestore, each band's listener
// answered or failed by hand where the order matters.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { subscribeToSessions, type GrooveSyncSession } from './grooveSyncService';
import { fakeFirestore, firestoreModule as fs } from '@/test/fakeSessionFirestore';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule);

const T0 = new Date('2026-12-31T18:00:00Z');
const A = 'groups/bandA/session';
const B = 'groups/bandB/session';

function sessionData(leaderId: string) {
  return {
    leaderId,
    leaderName: leaderId,
    startedAt: T0,
    lastActivityAt: T0,
    songStartedAt: T0,
    currentSong: { title: 'Blue Bossa', concertKey: 'c', source: 'standard' },
    participants: { [leaderId]: { name: leaderId, joinedAt: T0, lastHeartbeatAt: T0 } },
  };
}
const lead = (collectionPath: string, leaderId: string) =>
  fs.setDoc({ path: `${collectionPath}/${leaderId}` }, sessionData(leaderId));

let calls: GrooveSyncSession[][];
const subscribe = (groupIds = ['bandA', 'bandB']) =>
  subscribeToSessions(groupIds, (sessions) => { calls.push(sessions); }, 'me');
/** Each callback as 'band/leader' names, in name order (the list's own order is compareSessions'). */
const heard = () => calls.map((list) => list.map((s) => `${s.groupId}/${s.leaderId}`).sort());
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fakeFirestore.reset();
  calls = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the session list of an account in two bands', () => {
  it('says nothing while only the empty band has answered, then once, with the other band\'s session', async () => {
    await lead(B, 'leader1');
    const bandB = fakeFirestore.holdNextListener(B);
    subscribe();
    await settle();
    // Band A has answered, with no sessions. That is not "no sessions".
    expect(heard()).toEqual([]);

    bandB.answer();
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('with both bands answering in turn, the first callback already holds every band\'s sessions', async () => {
    await lead(B, 'leader1');
    subscribe();
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('the band with the session answering first is held back too: one callback, not one per band', async () => {
    await lead(A, 'leader1');
    const bandB = fakeFirestore.holdNextListener(B);
    subscribe();
    await settle();
    expect(heard()).toEqual([]);
    bandB.answer();
    await settle();
    expect(heard()).toEqual([['bandA/leader1']]);
  });

  it('after the first callback each band\'s change is delivered as it comes', async () => {
    await lead(B, 'leader1');
    subscribe();
    await settle();
    await lead(A, 'leader2');
    await settle();
    fakeFirestore.removeDoc(`${B}/leader1`);
    await settle();
    expect(heard()).toEqual([['bandB/leader1'], ['bandA/leader2', 'bandB/leader1'], ['bandA/leader2']]);
  });

  it('nothing is delivered after unsubscribing while a band is still awaited', async () => {
    await lead(B, 'leader1');
    const bandB = fakeFirestore.holdNextListener(B);
    const stop = subscribe();
    await settle();
    stop();
    bandB.answer();
    await settle();
    expect(heard()).toEqual([]);
  });
});

describe('a band whose listener fails before it has answered', () => {
  it('a failure that will be retried counts as answered with no sessions: the list is not held back', async () => {
    await lead(B, 'leader1');
    const bandA = fakeFirestore.holdNextListener(A);
    const bandB = fakeFirestore.holdNextListener(B);
    subscribe();
    bandB.answer();
    await settle();
    expect(heard()).toEqual([]);

    bandA.fail('unavailable');
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('and its sessions arrive when the retry gets through', async () => {
    await lead(A, 'leader2');
    await lead(B, 'leader1');
    const bandA = fakeFirestore.holdNextListener(A);
    subscribe();
    await settle();
    bandA.fail('unavailable');
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(heard()).toEqual([['bandB/leader1'], ['bandA/leader2', 'bandB/leader1']]);
  });

  it('a refusal counts as answered with no sessions, as it is reported today', async () => {
    await lead(B, 'leader1');
    const bandA = fakeFirestore.holdNextListener(A);
    subscribe();
    await settle();
    expect(heard()).toEqual([]);
    bandA.fail('permission-denied');
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('a failure does not stand in for a band that has not answered', async () => {
    await lead(B, 'leader1');
    const bandA = fakeFirestore.holdNextListener(A);
    const bandB = fakeFirestore.holdNextListener(B);
    subscribe();
    bandA.fail('unavailable');
    await settle();
    expect(heard()).toEqual([]);
    bandB.answer();
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('every band failing says nothing: a failure alone never reads as "no sessions"', async () => {
    await lead(B, 'leader1');
    const bandA = fakeFirestore.holdNextListener(A);
    const bandB = fakeFirestore.holdNextListener(B);
    // The retries' listeners, held too, so the test says which gets through first.
    fakeFirestore.holdNextListener(A);
    const bandBAgain = fakeFirestore.holdNextListener(B);
    subscribe();
    bandA.fail('unavailable');
    bandB.fail('unavailable');
    await settle();
    expect(heard()).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(heard()).toEqual([]);
    bandBAgain.answer();
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('the only band failing says nothing, and its retry delivers its session in one callback', async () => {
    await lead(B, 'leader1');
    const bandB = fakeFirestore.holdNextListener(B);
    subscribe(['bandB']);
    bandB.fail('unavailable');
    await settle();
    expect(heard()).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(heard()).toEqual([['bandB/leader1']]);
  });
});

describe('a band whose listener fails after it has answered', () => {
  it('keeps its last list: the failure is not a callback, and its sessions are not dropped', async () => {
    await lead(A, 'leader2');
    await lead(B, 'leader1');
    const bandA = fakeFirestore.holdNextListener(A);
    subscribe();
    bandA.answer();
    await settle();
    expect(heard()).toEqual([['bandA/leader2', 'bandB/leader1']]);

    bandA.fail('unavailable');
    await settle();
    expect(heard()).toEqual([['bandA/leader2', 'bandB/leader1']]);

    // Band B's next change still carries band A's last list.
    await lead(B, 'leader3');
    await settle();
    expect(heard()).toEqual([
      ['bandA/leader2', 'bandB/leader1'],
      ['bandA/leader2', 'bandB/leader1', 'bandB/leader3'],
    ]);
  });
});

describe('a session document the parser cannot read', () => {
  const malformed: [string, Record<string, unknown>][] = [
    ['a startedAt that is not a timestamp', { ...sessionData('broken'), startedAt: 'yesterday' }],
    ['a null participant entry', { ...sessionData('broken'), participants: { broken: null } }],
  ];

  it.each(malformed)('%s: it is left out alone, and every other session still arrives', async (_name, data) => {
    await lead(A, 'leader2');
    await fs.setDoc({ path: `${A}/broken` }, data);
    await lead(B, 'leader1');
    subscribe();
    await settle();
    expect(heard()).toEqual([['bandA/leader2', 'bandB/leader1']]);
  });

  it('a band holding only that document answers with no sessions: the other band is not held back', async () => {
    await fs.setDoc({ path: `${A}/broken` }, { ...sessionData('broken'), startedAt: 'yesterday' });
    await lead(B, 'leader1');
    subscribe();
    await settle();
    expect(heard()).toEqual([['bandB/leader1']]);
  });

  it('later changes in its band are still delivered', async () => {
    await fs.setDoc({ path: `${A}/broken` }, { ...sessionData('broken'), startedAt: 'yesterday' });
    await lead(B, 'leader1');
    subscribe();
    await settle();
    await lead(A, 'leader2');
    await settle();
    expect(heard()).toEqual([['bandB/leader1'], ['bandA/leader2', 'bandB/leader1']]);
  });
});
