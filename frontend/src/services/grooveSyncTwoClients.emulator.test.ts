/**
 * Groove Sync across two clients on the Firestore emulator (#1073, test 3 of
 * the audit): a real leader's writes, decided by the leader's writer logic and
 * sent with writeLeaderSession, seen by a second client's real listener
 * (subscribeToGroupSessions) under the real firestore.rules.
 *
 * The rule under test: a follower always ends on what the leader shows, and
 * never sees a page or page count that belongs to another chart on the way.
 *
 * Run: npm run test:emulator
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import { createEmulatorClients } from '../test/firestoreEmulator';
import type { GrooveSyncSession, SharedSong } from './grooveSyncService';

const clients = createEmulatorClients();
let emulatorDb: Firestore = clients.asUser('tc-leader');

vi.mock('../firebase', () => ({
  get db() { return emulatorDb; },
  auth: {},
}));

const { writeLeaderSession, subscribeToGroupSessions, joinSession } = await import('./grooveSyncService');
const { initialLeaderWriterState, leaderWriterReducer, nextLeaderWrite } = await import('@/utils/grooveSyncLeaderWriterLogic');

const BAND = 'tc-band';
const LEADER = 'tc-leader';
const FOLLOWER = 'tc-follower';
const PAGES: Record<string, number> = { A: 3, B: 2, C: 4 };

const as = (uid: string) => {
  emulatorDb = clients.asUser(uid);
};

/** A chart as the leader's PDF viewer says it: without a count until its document has loaded. */
const chart = (title: string, page = 0, loaded = true): SharedSong => ({
  title, concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: page, chartId: `chart-${title}`,
  ...(loaded ? { pageCount: PAGES[title] } : {}),
});

/** The leader: the writer's pure logic, each write sent at once and not awaited, as the hook sends them. */
function leader() {
  let state = leaderWriterReducer(initialLeaderWriterState, { type: 'started' });
  const sent: Promise<void>[] = [];
  return {
    shows(song: SharedSong) {
      state = leaderWriterReducer(state, { type: 'wantSong', song });
      const next = nextLeaderWrite(state);
      if (!next) return;
      state = leaderWriterReducer(state, { type: 'issued', issued: next });
      as(LEADER);
      sent.push(writeLeaderSession(BAND, LEADER, 'Leader', next.write));
    },
    settled: () => Promise.all(sent),
    get songSeq() { return state.seq; },
  };
}

/** The follower: a real listener; every delivery of the leader's session is kept. */
function follower() {
  const seen: GrooveSyncSession[] = [];
  as(FOLLOWER);
  const stop = subscribeToGroupSessions(BAND, (sessions) => {
    const led = sessions.find((s) => s.leaderId === LEADER);
    if (led) seen.push(led);
  }, FOLLOWER);
  return { seen, stop, last: () => seen[seen.length - 1]?.currentSong };
}

beforeEach(async () => {
  await clients.clear();
  const db = clients.fixtures();
  await setDoc(doc(db, 'groups', BAND), { name: 'TC', code: 'two-clients', ownerId: LEADER });
  for (const uid of [LEADER, FOLLOWER]) {
    await setDoc(doc(db, 'groups', BAND, 'members', uid), { role: 'member', joinedAt: serverTimestamp() });
  }
});
afterAll(() => clients.cleanup());

describe('a leader and a follower on two clients', () => {
  it('A, B, back to A with page turns, as fast as the leader can write: the follower ends on what the leader shows', async () => {
    const lead = leader();
    lead.shows(chart('A', 0, false));
    await lead.settled();
    const follow = follower();
    await vi.waitFor(() => expect(follow.last()?.title).toBe('A'));
    as(FOLLOWER);
    await joinSession(BAND, LEADER, FOLLOWER, 'Follower');

    lead.shows(chart('A'));
    lead.shows(chart('A', 1));
    lead.shows(chart('B', 0, false));
    lead.shows(chart('B'));
    lead.shows(chart('B', 1));
    lead.shows(chart('A', 0, false));
    lead.shows(chart('A'));
    lead.shows(chart('A', 2));
    await lead.settled();

    const shown = chart('A', 2);
    await vi.waitFor(() => expect(follow.last()).toMatchObject({ ...shown, songSeq: lead.songSeq }), { timeout: 5000 });
    follow.stop();

    expect(lead.songSeq).toBe(3);
    // On the way: each delivery is one chart, whole.
    let lastSeq = 0;
    for (const session of follow.seen) {
      const song = session.currentSong!;
      if (song.pageCount !== undefined) expect(song.pageCount, `${song.title}'s page count`).toBe(PAGES[song.title]);
      expect(song.currentPage ?? 0, `${song.title}'s page`).toBeLessThan(PAGES[song.title]);
      expect(song.songSeq ?? 0).toBeGreaterThanOrEqual(lastSeq);
      lastSeq = song.songSeq ?? 0;
    }
  });

  it('forty changes over three charts, some reverted before they are written: the last delivery is the last intent', async () => {
    const lead = leader();
    lead.shows(chart('A'));
    await lead.settled();
    const follow = follower();
    await vi.waitFor(() => expect(follow.last()?.title).toBe('A'));

    // A fixed pseudo-random walk, so a failure can be replayed.
    let seed = 20261124;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    let shown = chart('A');
    for (let i = 0; i < 40; i++) {
      const title = rand(3) === 0 ? ['A', 'B', 'C'][rand(3)] : shown.title;
      shown = title === shown.title ? chart(title, rand(PAGES[title])) : chart(title, 0, rand(2) === 0);
      lead.shows(shown);
    }
    await lead.settled();

    await vi.waitFor(() => expect(follow.last()).toMatchObject({ ...shown, songSeq: lead.songSeq }), { timeout: 5000 });
    follow.stop();
    for (const session of follow.seen) {
      const song = session.currentSong!;
      if (song.pageCount !== undefined) expect(song.pageCount, `${song.title}'s page count`).toBe(PAGES[song.title]);
    }
  });
});
