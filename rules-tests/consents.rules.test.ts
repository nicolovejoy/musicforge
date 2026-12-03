/**
 * Tests for the `consents` rules in ../firestore.rules (#580, sign-up consent
 * gate).
 *
 * consents/<uid>/acceptances/<version> is a write-once record that a person
 * accepted a terms version. The owner creates it (server time, exact key set,
 * doc id equals termsVersion); nobody updates or deletes it. The owner and the
 * two admin uids read it.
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
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));

const READER = 'reader_uid';
const OTHER = 'other_uid';
const NICO = 'KzlTHsP7Q9YPiRPv7QkgT30S03X2';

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
const consentRef = (db: ReturnType<typeof dbAs>, uid = READER, version = '1') =>
  doc(db, 'consents', uid, 'acceptances', version);

const valid = () => ({
  termsVersion: '1',
  acceptedAt: serverTimestamp(),
  heardAbout: { choice: 'friend', detail: 'Pat' },
  emailOptIn: false,
  build: 'abc',
});

describe('consents', () => {
  describe('create', () => {
    test('the owner creates a full record', async () => {
      await assertSucceeds(setDoc(consentRef(dbAs(READER)), valid()));
    });

    test('the owner creates a record with only termsVersion and acceptedAt', async () => {
      await assertSucceeds(
        setDoc(consentRef(dbAs(READER)), { termsVersion: '1', acceptedAt: serverTimestamp() }),
      );
    });

    test('termsVersion must equal the doc id', async () => {
      await assertFails(setDoc(consentRef(dbAs(READER), READER, '2'), valid()));
    });

    test('acceptedAt must be server time', async () => {
      await assertFails(setDoc(consentRef(dbAs(READER)), { ...valid(), acceptedAt: new Date(0) }));
    });

    test('an extra key is refused', async () => {
      await assertFails(setDoc(consentRef(dbAs(READER)), { ...valid(), admin: true }));
    });

    test('heardAbout.choice over 40 characters is refused', async () => {
      await assertFails(
        setDoc(consentRef(dbAs(READER)), { ...valid(), heardAbout: { choice: 'x'.repeat(41), detail: 'Pat' } }),
      );
    });

    test('heardAbout.detail over 200 characters is refused', async () => {
      await assertFails(
        setDoc(consentRef(dbAs(READER)), { ...valid(), heardAbout: { choice: 'friend', detail: 'x'.repeat(201) } }),
      );
    });

    test('heardAbout must be a map', async () => {
      await assertFails(setDoc(consentRef(dbAs(READER)), { ...valid(), heardAbout: 'friend' }));
    });

    test('emailOptIn must be a bool', async () => {
      await assertFails(setDoc(consentRef(dbAs(READER)), { ...valid(), emailOptIn: 'yes' }));
    });

    test('another uid cannot create at the owner path', async () => {
      await assertFails(setDoc(consentRef(dbAs(OTHER)), valid()));
    });
  });

  describe('write once', () => {
    beforeEach(async () => {
      await assertSucceeds(setDoc(consentRef(dbAs(READER)), valid()));
    });

    test('the owner cannot update the record', async () => {
      await assertFails(updateDoc(consentRef(dbAs(READER)), { emailOptIn: true }));
    });

    test('the owner cannot overwrite the record', async () => {
      await assertFails(setDoc(consentRef(dbAs(READER)), valid()));
    });

    test('the owner cannot delete the record', async () => {
      await assertFails(deleteDoc(consentRef(dbAs(READER))));
    });
  });

  describe('read', () => {
    beforeEach(async () => {
      await assertSucceeds(setDoc(consentRef(dbAs(READER)), valid()));
    });

    test('the owner reads their record', async () => {
      await assertSucceeds(getDoc(consentRef(dbAs(READER))));
    });

    test('an admin uid reads the record', async () => {
      await assertSucceeds(getDoc(consentRef(dbAs(NICO))));
    });

    test('another uid cannot read the record', async () => {
      await assertFails(getDoc(consentRef(dbAs(OTHER))));
    });

    test('signed out cannot read the record', async () => {
      await assertFails(getDoc(consentRef(env.unauthenticatedContext().firestore())));
    });
  });
});
