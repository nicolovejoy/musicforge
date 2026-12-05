/**
 * `derivedCharts` was retired on 2026-12-05: its match is gone from
 * ../firestore.rules, so the default deny applies. A build older than the
 * chords view gets a refused read and opens the PDF.
 *
 * Run with `npm test` in this directory (wraps vitest in the emulator).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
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
  // A doc left over from the retired materializer (Admin SDK: no rules).
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'derivedCharts', 'd1'), { title: 'All of Me' });
  });
});

const dbAs = (uid: string) => env.authenticatedContext(uid).firestore();

describe('derivedCharts (retired)', () => {
  test('a signed-in read of a derivedCharts doc is refused', async () => {
    await assertFails(getDoc(doc(dbAs(READER), 'derivedCharts', 'd1')));
  });

  test('a signed-in list of derivedCharts is refused', async () => {
    await assertFails(getDocs(collection(dbAs(READER), 'derivedCharts')));
  });

  test('a signed-out read is refused', async () => {
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'derivedCharts', 'd1')));
  });

  test('a write is refused', async () => {
    await assertFails(setDoc(doc(dbAs(READER), 'derivedCharts', 'd2'), { title: 'x' }));
  });
});
