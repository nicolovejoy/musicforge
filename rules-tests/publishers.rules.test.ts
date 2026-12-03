/**
 * Tests for the `publishers` rules in ../firestore.rules (bundle redesign,
 * Task 11).
 *
 * A chart's canonical id is `publisher/song-id`; the publisher is a slug one
 * account claims, first come first served. The doc id IS the slug, so
 * create-only (no update, no delete) is what makes the claim permanent.
 *
 * One slug per account is enforced in the client (getMyPublisher before
 * claiming): rules cannot query, and a second slug for the same uid is a
 * nuisance, not a security issue.
 *
 * Run with `npm test` in this directory (wraps vitest in the emulator).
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
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const ERIC = 'eric_uid';
const NICO = 'nico_uid';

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

beforeEach(async () => {
  await env.clearFirestore();
});

const dbAs = (uid: string) => env.authenticatedContext(uid).firestore();
const claim = (uid: string, slug: string, extra: Record<string, unknown> = {}) =>
  setDoc(doc(dbAs(uid), 'publishers', slug), { uid, displayName: 'Someone', claimedAt: serverTimestamp(), ...extra });

async function seedEric() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'publishers', 'eric'), { uid: ERIC, displayName: 'Eric', claimedAt: serverTimestamp() });
  });
}

describe('publishers — claim', () => {
  test('a signed-in user claims a free slug for their own uid', async () => {
    await assertSucceeds(claim(ERIC, 'eric'));
  });

  test('a second user cannot overwrite a claimed slug', async () => {
    await seedEric();
    await assertFails(claim(NICO, 'eric'));
  });

  test('the owner cannot rewrite their own claim either (create-only)', async () => {
    await seedEric();
    await assertFails(claim(ERIC, 'eric'));
    await assertFails(updateDoc(doc(dbAs(ERIC), 'publishers', 'eric'), { displayName: 'E' }));
  });

  test('nobody deletes a claim', async () => {
    await seedEric();
    await assertFails(deleteDoc(doc(dbAs(ERIC), 'publishers', 'eric')));
  });

  test('a claim must carry the caller\'s own uid', async () => {
    await assertFails(setDoc(doc(dbAs(NICO), 'publishers', 'eric'), { uid: ERIC, displayName: 'Eric', claimedAt: serverTimestamp() }));
  });

  test('a signed-out caller cannot claim', async () => {
    await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), 'publishers', 'eric'), { uid: ERIC, displayName: 'Eric', claimedAt: serverTimestamp() }));
  });

  test.each(['Eric', '-eric', 'eric_l', 'a'.repeat(33)])('rejects the slug %j', async (slug) => {
    await assertFails(claim(ERIC, slug));
  });

  test('accepts a 32-character slug', async () => {
    await assertSucceeds(claim(ERIC, 'a'.repeat(32)));
  });

  test('rejects extra fields', async () => {
    await assertFails(claim(ERIC, 'eric', { role: 'admin' }));
  });

  test('accepts a 100-character displayName, refuses 101', async () => {
    await assertSucceeds(claim(ERIC, 'eric', { displayName: 'x'.repeat(100) }));
    await assertFails(claim(NICO, 'nico', { displayName: 'x'.repeat(101) }));
  });

  test('refuses a non-string displayName', async () => {
    await assertFails(claim(ERIC, 'eric', { displayName: 42 }));
  });

  test('claimedAt must be the server time: serverTimestamp() is accepted, a client-supplied time is refused', async () => {
    await assertFails(claim(ERIC, 'eric', { claimedAt: Timestamp.fromDate(new Date('2020-01-01T00:00:00Z')) }));
    await assertFails(claim(ERIC, 'eric', { claimedAt: Timestamp.now() }));
    await assertSucceeds(claim(ERIC, 'eric', { claimedAt: serverTimestamp() }));
  });
});

describe('publishers — read', () => {
  test('any signed-in user reads a claim and queries by uid', async () => {
    await seedEric();
    await assertSucceeds(getDoc(doc(dbAs(NICO), 'publishers', 'eric')));
    await assertSucceeds(getDocs(query(collection(dbAs(ERIC), 'publishers'), where('uid', '==', ERIC), limit(1))));
  });

  test('a signed-out caller reads nothing', async () => {
    await seedEric();
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'publishers', 'eric')));
  });
});
