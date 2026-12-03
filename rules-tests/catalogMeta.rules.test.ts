/**
 * Tests for the `catalogMeta` rule in ../firestore.rules (retire-Fly lane 1).
 *
 * catalogMeta/current holds what the song docs do not carry: the Include
 * version per provider and the chart-options registry. The catalog sync writes
 * it through the Admin SDK (rules do not apply); any signed-in client may read
 * it and none may write it.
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
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const READER = 'reader_uid';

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
  // What the catalog sync writes (Admin SDK: no rules).
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'catalogMeta', 'current'), {
      providers: { standard: { id: 'standard', includeVersion: 'abc123' } },
      chartOptionsRegistry: { options: [], choices: [] },
      catalogDbHash: 'h1',
      builtAt: '2026-11-09T16:51:00',
      syncedAt: new Date(),
    });
  });
});

const dbAs = (uid: string) => env.authenticatedContext(uid).firestore();

describe('catalogMeta', () => {
  test('a signed-in user reads the doc', async () => {
    await assertSucceeds(getDoc(doc(dbAs(READER), 'catalogMeta', 'current')));
  });

  test('signed out cannot read it', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'catalogMeta', 'current')));
  });

  test('no client can write, change or delete it', async () => {
    await assertFails(setDoc(doc(dbAs(READER), 'catalogMeta', 'current'), { providers: {} }));
    await assertFails(updateDoc(doc(dbAs(READER), 'catalogMeta', 'current'), { catalogDbHash: 'x' }));
    await assertFails(deleteDoc(doc(dbAs(READER), 'catalogMeta', 'current')));
    await assertFails(setDoc(doc(dbAs(READER), 'catalogMeta', 'other'), { providers: {} }));
  });
});
