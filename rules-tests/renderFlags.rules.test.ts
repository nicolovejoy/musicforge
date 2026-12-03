/**
 * Tests for the `renderFlags` rules in ../firestore.rules (render on device,
 * Task 2.8).
 *
 * renderFlags/<uid> is the per-user render-on-device switch. The admin route
 * writes it with the Admin SDK (rules do not apply); a client may only read
 * its own doc and may never write one, so nobody can switch themselves on.
 * The two dashboard accounts (Nico and Eric) may also read every account's doc.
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
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const READER = 'reader_uid';
const OTHER = 'other_uid';
const NICO = 'KzlTHsP7Q9YPiRPv7QkgT30S03X2';
const ERIC = 'g4BfZQppeWcV1rVyLvvDf5rXka52';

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
  // What the admin route writes (Admin SDK: no rules).
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'renderFlags', READER), { renderOnDevice: true, setBy: 'admin_uid', setAt: new Date() });
  });
});

const dbAs = (uid: string) => env.authenticatedContext(uid).firestore();

describe('renderFlags', () => {
  test('the owner reads their own flag', async () => {
    await assertSucceeds(getDoc(doc(dbAs(READER), 'renderFlags', READER)));
  });

  test('the owner reads their own missing flag (switch off)', async () => {
    await assertSucceeds(getDoc(doc(dbAs(OTHER), 'renderFlags', OTHER)));
  });

  test('the owner cannot write their flag', async () => {
    await assertFails(setDoc(doc(dbAs(READER), 'renderFlags', READER), { renderOnDevice: false }));
    await assertFails(updateDoc(doc(dbAs(READER), 'renderFlags', READER), { renderOnDevice: false }));
    await assertFails(setDoc(doc(dbAs(OTHER), 'renderFlags', OTHER), { renderOnDevice: true }));
  });

  test('another uid cannot read the flag', async () => {
    await assertFails(getDoc(doc(dbAs(OTHER), 'renderFlags', READER)));
  });

  test('signed out cannot read the flag', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'renderFlags', READER)));
  });

  test('a non-dashboard uid cannot get a dashboard account\'s flag', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'renderFlags', NICO), { renderOnDevice: true });
    });
    await assertFails(getDoc(doc(dbAs(OTHER), 'renderFlags', NICO)));
    await assertFails(getDoc(doc(dbAs(READER), 'renderFlags', NICO)));
    await assertSucceeds(getDoc(doc(dbAs(NICO), 'renderFlags', NICO)));
  });

  test('a dashboard account reads any flag, present or missing', async () => {
    for (const uid of [NICO, ERIC]) {
      await assertSucceeds(getDoc(doc(dbAs(uid), 'renderFlags', READER)));
      await assertSucceeds(getDoc(doc(dbAs(uid), 'renderFlags', OTHER)));
    }
  });

  test('a dashboard account lists the flags', async () => {
    await assertSucceeds(getDocs(collection(dbAs(NICO), 'renderFlags')));
    await assertSucceeds(getDocs(collection(dbAs(ERIC), 'renderFlags')));
  });

  test('another uid cannot list the flags', async () => {
    await assertFails(getDocs(collection(dbAs(OTHER), 'renderFlags')));
    await assertFails(getDocs(collection(dbAs(READER), 'renderFlags')));
  });

  test('signed out cannot list the flags', async () => {
    await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(), 'renderFlags')));
  });

  test('a dashboard account still cannot write, update or delete a flag', async () => {
    for (const uid of [NICO, ERIC]) {
      await assertFails(setDoc(doc(dbAs(uid), 'renderFlags', READER), { renderOnDevice: false }));
      await assertFails(updateDoc(doc(dbAs(uid), 'renderFlags', READER), { renderOnDevice: false }));
      await assertFails(setDoc(doc(dbAs(uid), 'renderFlags', OTHER), { renderOnDevice: true }));
      await assertFails(deleteDoc(doc(dbAs(uid), 'renderFlags', READER)));
    }
  });
});
