import { doc, writeBatch, serverTimestamp, FieldPath } from 'firebase/firestore';
import { db } from '../firebase';
import type { HeardAbout } from '@/utils/consentGateLogic';

export interface ConsentInput {
  termsVersion: string;
  /** Absent on a renewal: the question is asked once. */
  heardAbout?: HeardAbout;
  /** Absent on a renewal: the existing choice stands. */
  emailOptIn?: boolean;
  build: string;
}

/**
 * #580: record that this person accepted a terms version and mark their
 * profile, in one batch so the two land together or not at all. The record is
 * write-once (firestore.rules), so a key is omitted rather than written as
 * undefined, which Firestore rejects.
 */
export async function recordConsent(uid: string, input: ConsentInput): Promise<void> {
  const batch = writeBatch(db);

  batch.set(doc(db, 'consents', uid, 'acceptances', input.termsVersion), {
    termsVersion: input.termsVersion,
    acceptedAt: serverTimestamp(),
    ...(input.heardAbout !== undefined ? { heardAbout: input.heardAbout } : {}),
    ...(input.emailOptIn !== undefined ? { emailOptIn: input.emailOptIn } : {}),
    build: input.build,
  });

  // A FieldPath leaf, so the other list's flag survives (see setMailingListItem).
  batch.update(
    doc(db, 'users', uid),
    'acceptedTermsVersion',
    input.termsVersion,
    ...(input.emailOptIn !== undefined
      ? [new FieldPath('mailingLists', 'productUpdates'), input.emailOptIn]
      : []),
    'updatedAt',
    serverTimestamp(),
  );

  await batch.commit();
}
