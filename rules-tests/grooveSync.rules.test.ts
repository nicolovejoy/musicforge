/**
 * Tests for the Groove Sync session rules (groups/{id}/session/{sessionId})
 * in ../firestore.rules (#165).
 *
 * Run with `npm test` in this directory (wraps vitest in the emulator).
 *
 * The write shapes below are the web client's, field for field
 * (frontend/src/services/grooveSyncService.ts): the leader's writes
 * (writeLeaderSession since #1073; the dotted song, page and playhead writes
 * of older builds), heartbeat, joinSession, leaveSession,
 * stopSharing / endSessionForEveryone, and the compat mirror at
 * `session/current`, which only builds before #1055 still write.
 *
 * Ruled 2026-10-20:
 * 1. Song, page, key, rendition and playhead writes need the doc's leader.
 * 2. A member may change only their own `participants` entry.
 * 3. A member may create or replace a session doc that names them leader
 *    (their own per-leader doc, or the `current` compat doc).
 * 4. Any member may delete a session doc (follower "End for everyone",
 *    reader-side stale cleanup).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const BAND = 'band1';
const LEADER = 'leader_uid';
const FOLLOWER = 'follower_uid';
const FOLLOWER2 = 'follower2_uid';
const OUTSIDER = 'outsider_uid';
const MIRROR = 'current';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-musicforge',
    firestore: {
      rules: readFileSync(join(HERE, '..', 'firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':').at(-1) ?? 8080),
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

const song = (title: string) => ({ title, concertKey: 'c', source: 'standard' });

const participant = (name: string) => ({
  name,
  device: 'web',
  joinedAt: serverTimestamp(),
  lastHeartbeatAt: serverTimestamp(),
});

/** The doc shareSong writes (the leader's own per-leader doc). */
const sessionDoc = (leaderId: string, leaderName: string) => ({
  leaderId,
  leaderName,
  startedAt: serverTimestamp(),
  lastActivityAt: serverTimestamp(),
  songStartedAt: serverTimestamp(),
  currentSong: song('All of Me'),
  participants: { [leaderId]: participant(leaderName) },
});

/** The doc an older build's establishMirror writes at `session/current`. */
const mirrorDoc = (leaderId: string, leaderName: string) => ({
  ...sessionDoc(leaderId, leaderName),
  mirroredFrom: leaderId,
});

/** A band with a leader and two followers; the leader's live session (both
 *  followers joined) and its compat mirror. */
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'groups', BAND), { name: 'Test Band', code: 'blue-note', ownerId: LEADER });
    for (const uid of [LEADER, FOLLOWER, FOLLOWER2]) {
      await setDoc(doc(db, 'groups', BAND, 'members', uid), { role: 'member', joinedAt: serverTimestamp() });
    }
    const live = sessionDoc(LEADER, 'Leader');
    await setDoc(doc(db, 'groups', BAND, 'session', LEADER), {
      ...live,
      participants: {
        ...live.participants,
        [FOLLOWER]: participant('Follower'),
        [FOLLOWER2]: participant('Follower Two'),
      },
    });
    await setDoc(doc(db, 'groups', BAND, 'session', MIRROR), mirrorDoc(LEADER, 'Leader'));
  });
});

const as = (uid: string): Firestore => env.authenticatedContext(uid).firestore();
const sessionRef = (db: Firestore, id: string = LEADER) => doc(db, 'groups', BAND, 'session', id);

describe('the leader writes their own session', () => {
  test('shareSong: creates their own per-leader doc', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(sessionRef(ctx.firestore()));
    });
    await assertSucceeds(setDoc(sessionRef(as(LEADER)), sessionDoc(LEADER, 'Leader')));
  });

  test('a song change (older builds): replaces currentSong and re-stamps', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      currentSong: song('Autumn Leaves'),
      lastActivityAt: serverTimestamp(),
      songStartedAt: serverTimestamp(),
    }));
  });

  test('a same-song change as a dotted rendition merge (older builds), key change included', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      'currentSong.concertKey': 'ef',
      'currentSong.octaveOffset': 1,
      'currentSong.params': deleteField(),
      lastActivityAt: serverTimestamp(),
    }));
  });

  test('a page turn as dotted page fields (older builds), with activity and own heartbeat', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      'currentSong.currentPage': 1,
      'currentSong.pageCount': 2,
      'currentSong.visiblePages': 1,
      lastActivityAt: serverTimestamp(),
      [`participants.${LEADER}.lastHeartbeatAt`]: serverTimestamp(),
    }));
  });

  test('the playhead alone: set, then deleted', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      playhead: { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: serverTimestamp() },
    }));
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), { playhead: deleteField() }));
  });

  test('a leader write (#1073): currentSong replaced whole with songSeq and a playhead with songSeq', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      currentSong: { ...song('Autumn Leaves'), currentPage: 1, pageCount: 2, songSeq: 2 },
      playhead: { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: serverTimestamp(), songSeq: 2 },
      lastActivityAt: serverTimestamp(),
      songStartedAt: serverTimestamp(),
    }));
  });

  test('leader heartbeat: own entry plus lastActivityAt', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      [`participants.${LEADER}.name`]: 'Leader',
      [`participants.${LEADER}.device`]: 'web',
      [`participants.${LEADER}.lastHeartbeatAt`]: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
    }));
  });

  test('stale-participant cleanup: the leader deletes a follower entry', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(LEADER)), {
      [`participants.${FOLLOWER}`]: deleteField(),
    }));
  });

  test('stopSharing: deletes their own doc', async () => {
    await assertSucceeds(deleteDoc(sessionRef(as(LEADER))));
  });

  test('mirror dual-write: the mirroring leader updates session/current in a transaction', async () => {
    const db = as(LEADER);
    await assertSucceeds(runTransaction(db, async (tx) => {
      const ref = sessionRef(db, MIRROR);
      await tx.get(ref);
      tx.update(ref, { currentSong: song('Autumn Leaves'), lastActivityAt: serverTimestamp() });
    }));
  });

  test('the leader cannot hand leaderId to someone else', async () => {
    await assertFails(updateDoc(sessionRef(as(LEADER)), { leaderId: FOLLOWER }));
  });

  test('a member cannot create a per-leader doc under another uid', async () => {
    await assertFails(setDoc(sessionRef(as(LEADER), FOLLOWER), sessionDoc(LEADER, 'Leader')));
  });
});

describe('a follower cannot write the song or the page', () => {
  test('cannot replace currentSong', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), { currentSong: song('Autumn Leaves') }));
  });

  test('cannot change the key with a dotted merge', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), { 'currentSong.concertKey': 'ef' }));
  });

  test('cannot turn the page', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), {
      'currentSong.currentPage': 1,
      [`participants.${FOLLOWER}.lastHeartbeatAt`]: serverTimestamp(),
    }));
  });

  test('cannot write the playhead', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), {
      playhead: { bpm: 90, beatsPerMeasure: 4, playing: false, originMeasure: 0, originAt: serverTimestamp() },
    }));
  });

  test('cannot make the leader write (#1073): currentSong whole with songSeq and a playhead with songSeq', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), {
      currentSong: { ...song('Autumn Leaves'), currentPage: 1, pageCount: 2, songSeq: 2 },
      playhead: { bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: serverTimestamp(), songSeq: 2 },
      lastActivityAt: serverTimestamp(),
      songStartedAt: serverTimestamp(),
    }));
  });

  test('cannot refresh lastActivityAt, even alongside its own heartbeat', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), {
      [`participants.${FOLLOWER}.lastHeartbeatAt`]: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
    }));
  });

  test('cannot replace the doc while keeping the leader named', async () => {
    await assertFails(setDoc(sessionRef(as(FOLLOWER)), sessionDoc(LEADER, 'Leader')));
  });

  test("cannot take over the leader's per-leader doc", async () => {
    await assertFails(setDoc(sessionRef(as(FOLLOWER)), sessionDoc(FOLLOWER, 'Follower')));
  });

  test("cannot touch another participant's entry", async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), { [`participants.${FOLLOWER2}`]: deleteField() }));
    await assertFails(updateDoc(sessionRef(as(FOLLOWER)), {
      [`participants.${LEADER}.lastHeartbeatAt`]: serverTimestamp(),
    }));
  });

  test('cannot change the song on the compat mirror either', async () => {
    await assertFails(updateDoc(sessionRef(as(FOLLOWER), MIRROR), { currentSong: song('Autumn Leaves') }));
  });
});

describe('a follower keeps its own participant entry', () => {
  test('joinSession: writes its whole entry', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(sessionRef(ctx.firestore()), { [`participants.${FOLLOWER}`]: deleteField() });
    });
    await assertSucceeds(updateDoc(sessionRef(as(FOLLOWER)), {
      [`participants.${FOLLOWER}`]: participant('Follower'),
    }));
  });

  test('follower heartbeat: dotted name, device and lastHeartbeatAt', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(FOLLOWER)), {
      [`participants.${FOLLOWER}.name`]: 'Follower',
      [`participants.${FOLLOWER}.device`]: 'web',
      [`participants.${FOLLOWER}.lastHeartbeatAt`]: serverTimestamp(),
    }));
  });

  test('follower heartbeat resurrects an entry the leader cleaned up', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(sessionRef(ctx.firestore()), { [`participants.${FOLLOWER}`]: deleteField() });
    });
    await assertSucceeds(updateDoc(sessionRef(as(FOLLOWER)), {
      [`participants.${FOLLOWER}.name`]: 'Follower',
      [`participants.${FOLLOWER}.device`]: 'web',
      [`participants.${FOLLOWER}.lastHeartbeatAt`]: serverTimestamp(),
    }));
  });

  test('a legacy follower heartbeats on the compat mirror', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(FOLLOWER), MIRROR), {
      [`participants.${FOLLOWER}.lastHeartbeatAt`]: serverTimestamp(),
    }));
  });

  test('leaveSession: deletes its own entry', async () => {
    await assertSucceeds(updateDoc(sessionRef(as(FOLLOWER)), { [`participants.${FOLLOWER}`]: deleteField() }));
  });
});

describe('leader takeover', () => {
  test('a follower starts leading in its own per-leader doc', async () => {
    await assertSucceeds(setDoc(sessionRef(as(FOLLOWER), FOLLOWER), sessionDoc(FOLLOWER, 'Follower')));
  });

  test('a newly elected leader re-establishes the compat mirror over the old one', async () => {
    const db = as(FOLLOWER);
    await assertSucceeds(runTransaction(db, async (tx) => {
      const ref = sessionRef(db, MIRROR);
      await tx.get(ref);
      tx.set(ref, mirrorDoc(FOLLOWER, 'Follower'));
    }));
  });

  test('a legacy client takes over session/current naming itself leader', async () => {
    await assertSucceeds(setDoc(sessionRef(as(FOLLOWER2), MIRROR), sessionDoc(FOLLOWER2, 'Follower Two')));
  });

  test('a member creates session/current when none exists', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(sessionRef(ctx.firestore(), MIRROR));
    });
    await assertSucceeds(setDoc(sessionRef(as(FOLLOWER), MIRROR), mirrorDoc(FOLLOWER, 'Follower')));
  });

  test('a takeover must name the writer, not someone else', async () => {
    await assertFails(setDoc(sessionRef(as(FOLLOWER), MIRROR), sessionDoc(FOLLOWER2, 'Follower Two')));
    await assertFails(setDoc(sessionRef(as(FOLLOWER), FOLLOWER), sessionDoc(LEADER, 'Leader')));
  });
});

describe('any member may end a session (follower "End for everyone", stale cleanup)', () => {
  test("a follower deletes the leader's doc", async () => {
    await assertSucceeds(deleteDoc(sessionRef(as(FOLLOWER))));
  });

  test('a follower deletes the compat mirror', async () => {
    await assertSucceeds(deleteDoc(sessionRef(as(FOLLOWER), MIRROR)));
  });

  test('deleting an already-deleted doc succeeds (two followers ending at once)', async () => {
    await assertSucceeds(deleteDoc(sessionRef(as(FOLLOWER))));
    await assertSucceeds(deleteDoc(sessionRef(as(FOLLOWER2))));
  });
});

describe('non-members and signed-out callers', () => {
  test('a non-member cannot read', async () => {
    await assertFails(getDoc(sessionRef(as(OUTSIDER))));
  });

  test('a non-member cannot join or heartbeat', async () => {
    await assertFails(updateDoc(sessionRef(as(OUTSIDER)), { [`participants.${OUTSIDER}`]: participant('Outsider') }));
  });

  test('a non-member cannot start a session, even in its own doc', async () => {
    await assertFails(setDoc(sessionRef(as(OUTSIDER), OUTSIDER), sessionDoc(OUTSIDER, 'Outsider')));
  });

  test('a non-member cannot take over session/current', async () => {
    await assertFails(setDoc(sessionRef(as(OUTSIDER), MIRROR), sessionDoc(OUTSIDER, 'Outsider')));
  });

  test('a non-member cannot end a session', async () => {
    await assertFails(deleteDoc(sessionRef(as(OUTSIDER))));
  });

  test('a signed-out caller cannot read or write', async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(sessionRef(db)));
    await assertFails(deleteDoc(sessionRef(db)));
  });
});
