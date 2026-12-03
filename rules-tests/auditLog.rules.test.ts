/**
 * Tests for the `auditLog` rules in ../firestore.rules.
 *
 * auditLog rows are written by the backend with the Admin SDK (rules do not
 * apply): band_ops.py for band actions, app.py for the admin routes. A client
 * never writes one. A member of the band a row names may read it.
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
import { addDoc, collection, deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const BAND = 'band_1';
const MEMBER = 'member_uid';
const OTHER = 'other_uid';
const ROW = 'row_1';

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
  // What the backend writes (Admin SDK: no rules).
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'groups', BAND), { name: 'Band', code: 'band1', ownerId: MEMBER });
    await setDoc(doc(db, 'groups', BAND, 'members', MEMBER), { role: 'admin' });
    await setDoc(doc(db, 'auditLog', ROW), { groupId: BAND, action: 'join', actorId: MEMBER, targetId: MEMBER });
  });
});

const dbAs = (uid: string) => env.authenticatedContext(uid).firestore();
const row = (actorId: string) => ({ groupId: BAND, action: 'join', actorId, targetId: actorId });

describe('auditLog', () => {
  test('a member of the band reads its row', async () => {
    await assertSucceeds(getDoc(doc(dbAs(MEMBER), 'auditLog', ROW)));
  });

  test('an account outside the band cannot read the row', async () => {
    await assertFails(getDoc(doc(dbAs(OTHER), 'auditLog', ROW)));
  });

  test('signed out cannot read the row', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'auditLog', ROW)));
  });

  test('no client creates a row, a band member included', async () => {
    await assertFails(addDoc(collection(dbAs(MEMBER), 'auditLog'), row(MEMBER)));
    await assertFails(addDoc(collection(dbAs(OTHER), 'auditLog'), row(OTHER)));
    await assertFails(setDoc(doc(dbAs(OTHER), 'auditLog', 'row_2'), row(OTHER)));
    await assertFails(addDoc(collection(env.unauthenticatedContext().firestore(), 'auditLog'), row(OTHER)));
  });

  test('no client changes or deletes a row', async () => {
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'auditLog', ROW), { action: 'leave' }));
    await assertFails(deleteDoc(doc(dbAs(MEMBER), 'auditLog', ROW)));
  });
});
