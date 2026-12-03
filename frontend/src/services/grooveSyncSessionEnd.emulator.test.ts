/**
 * Emulator tests for the leader-timeout end (#55), endSessionIfLeaderTimedOut,
 * run as a follower against the repository's firestore.rules.
 *
 * Run: npm run test:emulator
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, type Firestore } from 'firebase/firestore';
import { createEmulatorClients } from '../test/firestoreEmulator';

const clients = createEmulatorClients();
const emulatorDb: Firestore = clients.asUser('end-follower');

vi.mock('../firebase', () => ({
  get db() { return emulatorDb; },
  auth: {},
}));

const { endSessionIfLeaderTimedOut } = await import('./grooveSyncService');

const BAND = 'end-band';
const LEADER = 'end-leader';
const FOLLOWER = 'end-follower';
const ago = (s: number) => Timestamp.fromMillis(Date.now() - s * 1000);

/** The leader's doc with its last signal `leaderSilentS` ago and this
 *  follower's own heartbeat `ownS` ago (or now when null), plus the `current`
 *  doc an older build's leader keeps (#1055). */
async function seed(leaderSilentS: number, ownS: number | null) {
  const db = clients.fixtures();
  const own = ownS === null ? serverTimestamp() : ago(ownS);
  await setDoc(doc(db, 'groups', BAND, 'session', LEADER), {
    leaderId: LEADER,
    leaderName: 'Nico',
    startedAt: ago(900),
    lastActivityAt: ago(leaderSilentS),
    currentSong: { title: 'All of Me', concertKey: 'c', source: 'standard' },
    participants: {
      [LEADER]: { name: 'Nico', lastHeartbeatAt: ago(leaderSilentS) },
      [FOLLOWER]: { name: 'Pseudo Nico', lastHeartbeatAt: own },
    },
  });
  await setDoc(doc(db, 'groups', BAND, 'session', 'current'), {
    leaderId: LEADER, leaderName: 'Nico', mirroredFrom: LEADER, lastActivityAt: ago(leaderSilentS), participants: {},
  });
}

const exists = async (id: string) => (await getDoc(doc(clients.fixtures(), 'groups', BAND, 'session', id))).exists();

beforeEach(async () => {
  await clients.clear();
  const db = clients.fixtures();
  await setDoc(doc(db, 'groups', BAND), { name: 'Nico Solo', code: 'blue-in-green', ownerId: LEADER });
  for (const uid of [LEADER, FOLLOWER]) {
    await setDoc(doc(db, 'groups', BAND, 'members', uid), { role: 'member', joinedAt: serverTimestamp() });
  }
});
afterAll(() => clients.cleanup());

describe('endSessionIfLeaderTimedOut (#55)', () => {
  it('a leader silent 6 minutes before this follower\'s fresh heartbeat: ends it, and leaves `current` alone', async () => {
    await seed(360, null);
    expect(await endSessionIfLeaderTimedOut(BAND, LEADER, LEADER, FOLLOWER)).toEqual({ kind: 'ended' });
    expect(await exists(LEADER)).toBe(false);
    expect(await exists('current')).toBe(true);
  });

  it('a leader that is live on the server: keeps it, whatever the local view said', async () => {
    await seed(20, null);
    const result = await endSessionIfLeaderTimedOut(BAND, LEADER, LEADER, FOLLOWER);
    expect(result.kind).toBe('alive');
    expect(await exists(LEADER)).toBe(true);
  });

  it('measures in server time: both stamps 6 minutes old is no silence, whatever this clock says', async () => {
    await seed(360, 360);
    expect((await endSessionIfLeaderTimedOut(BAND, LEADER, LEADER, FOLLOWER)).kind).toBe('alive');
    expect(await exists(LEADER)).toBe(true);
  });

  it('a doc already gone: reports gone, writes nothing', async () => {
    expect(await endSessionIfLeaderTimedOut(BAND, LEADER, LEADER, FOLLOWER)).toEqual({ kind: 'gone' });
  });
});
