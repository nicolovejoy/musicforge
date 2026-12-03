/**
 * Firestore emulator contract tests for grooveSyncService against the real
 * firestore.rules (#165): every session write the web client makes, run as the
 * user who makes it. The rules-level shapes are in
 * rules-tests/grooveSync.rules.test.ts; this file proves the service's own
 * calls still pass, so a heartbeat is never broken by the leader rule.
 *
 * Run: npm run test:emulator
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { createEmulatorClients } from '../test/firestoreEmulator';

const clients = createEmulatorClients();
let emulatorDb: Firestore = clients.asUser('gs-leader');

vi.mock('../firebase', () => ({
  get db() { return emulatorDb; },
  auth: {},
}));

const {
  writeLeaderSession,
  heartbeat,
  joinSession,
  leaveSession,
  stopSharing,
  endSessionForEveryone,
} = await import('./grooveSyncService');
const { PLACEHOLDER_ORIGIN } = await import('@/utils/grooveSyncLeaderPlayhead');

const BAND = 'gs-band';
const LEADER = 'gs-leader';
const FOLLOWER = 'gs-follower';
const OUTSIDER = 'gs-outsider';

const SONG = { title: 'All of Me', concertKey: 'c', source: 'standard' as const };

const as = (uid: string) => {
  emulatorDb = clients.asUser(uid);
};
const fixtures = () => clients.fixtures();
const sessionDoc = (id: string = LEADER) => doc(fixtures(), 'groups', BAND, 'session', id);

beforeEach(async () => {
  await clients.clear();
  const db = fixtures();
  await setDoc(doc(db, 'groups', BAND), { name: 'GS', code: 'blue-train', ownerId: LEADER });
  for (const uid of [LEADER, FOLLOWER]) {
    await setDoc(doc(db, 'groups', BAND, 'members', uid), { role: 'member', joinedAt: serverTimestamp() });
  }
  as(LEADER);
  await writeLeaderSession(BAND, LEADER, 'Leader', { kind: 'create', song: { ...SONG, songSeq: 1 }, playhead: null });
  as(FOLLOWER);
  await joinSession(BAND, LEADER, FOLLOWER, 'Follower');
});
afterAll(() => clients.cleanup());

describe('the leader', () => {
  beforeEach(() => as(LEADER));

  it('changes the song, changes key and page of the same song, sets and clears a playhead', async () => {
    const leaves = { ...SONG, title: 'Autumn Leaves', songSeq: 2 };
    await writeLeaderSession(BAND, LEADER, 'Leader', { kind: 'song', song: leaves, playhead: null });
    await writeLeaderSession(BAND, LEADER, 'Leader', {
      kind: 'update', song: { ...leaves, concertKey: 'ef', currentPage: 1, pageCount: 2 }, playhead: 'keep',
    });
    await writeLeaderSession(BAND, LEADER, 'Leader', {
      kind: 'update',
      song: 'keep',
      playhead: { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: PLACEHOLDER_ORIGIN, songSeq: 2 },
    });
    const withPlayhead = (await getDoc(sessionDoc())).data();
    expect(withPlayhead?.playhead).toMatchObject({ bpm: 120, songSeq: 2 });
    await writeLeaderSession(BAND, LEADER, 'Leader', { kind: 'update', song: 'keep', playhead: null });
    const data = (await getDoc(sessionDoc())).data();
    expect(data?.playhead).toBeUndefined();
    expect(data?.currentSong).toMatchObject({
      title: 'Autumn Leaves', concertKey: 'ef', currentPage: 1, pageCount: 2, songSeq: 2,
    });
    expect(data?.participants).toHaveProperty(FOLLOWER);
  });

  it('heartbeats and stops sharing, with no `current` doc along the way (#1055)', async () => {
    await heartbeat(BAND, LEADER, LEADER, 'Leader', true);
    expect((await getDoc(sessionDoc('current'))).exists()).toBe(false);
    await stopSharing(BAND, LEADER);
    expect((await getDoc(sessionDoc())).exists()).toBe(false);
  });
});

describe('a follower', () => {
  beforeEach(() => as(FOLLOWER));

  it('heartbeats every minute without touching lastActivityAt, and leaves', async () => {
    const before = (await getDoc(sessionDoc())).data()?.lastActivityAt;
    await heartbeat(BAND, LEADER, FOLLOWER, 'Follower', false);
    await heartbeat(BAND, LEADER, FOLLOWER, 'Follower', false);
    const after = (await getDoc(sessionDoc())).data();
    expect(after?.lastActivityAt).toEqual(before);
    expect(after?.participants?.[FOLLOWER]?.name).toBe('Follower');
    await leaveSession(BAND, LEADER, FOLLOWER);
    expect((await getDoc(sessionDoc())).data()?.participants).not.toHaveProperty(FOLLOWER);
  });

  it('heartbeat resurrects an entry the leader cleaned up', async () => {
    await updateDoc(sessionDoc(), { [`participants.${FOLLOWER}`]: deleteField() });
    await heartbeat(BAND, LEADER, FOLLOWER, 'Follower', false);
    expect((await getDoc(sessionDoc())).data()?.participants?.[FOLLOWER]?.name).toBe('Follower');
  });

  it("cannot write the leader's song or page", async () => {
    await expect(writeLeaderSession(BAND, LEADER, 'Follower', {
      kind: 'song', song: { ...SONG, title: 'Autumn Leaves', songSeq: 2 }, playhead: null,
    })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(writeLeaderSession(BAND, LEADER, 'Follower', {
      kind: 'update', song: { ...SONG, songSeq: 1, currentPage: 3, pageCount: 4 }, playhead: 'keep',
    })).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await getDoc(sessionDoc())).data()?.currentSong?.title).toBe('All of Me');
  });

  it('ends the session for everyone, twice without error', async () => {
    await endSessionForEveryone(BAND, LEADER);
    await endSessionForEveryone(BAND, LEADER);
    expect((await getDoc(sessionDoc())).exists()).toBe(false);
  });
});

it('a non-member cannot join', async () => {
  as(OUTSIDER);
  await expect(joinSession(BAND, LEADER, OUTSIDER, 'Outsider')).rejects.toMatchObject({ code: 'permission-denied' });
});
