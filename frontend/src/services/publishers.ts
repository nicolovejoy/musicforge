// Bundle redesign, Task 11: publishers. A chart's canonical id is
// `publisher/song-id`; the publisher is a free slug one MusicForge account
// claims, first come first served. `publishers/{slug}` holds
// { uid, displayName, claimedAt }; the rules make it create-only, so a claimed
// slug cannot be overwritten (rules-tests/publishers.rules.test.ts).
//
// One slug per account is a client check (usePublisher calls getMyPublisher
// before claiming): rules cannot query, and a second slug for one uid is a
// nuisance, not a security issue.
//
// `db` is injected so this module never imports ../firebase itself.
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Firestore,
} from 'firebase/firestore';

/** Same grammar as the publisher half of a chart id (bundleManifest.ts), mirrored in firestore.rules. */
const PUBLISHER_SLUG = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const PUBLISHER_TAKEN_MESSAGE = 'That publisher name is already taken.';
export const PUBLISHER_LOAD_FAILED_MESSAGE = "Couldn't load your publisher name.";
export const PUBLISHER_CLAIM_FAILED_MESSAGE = 'Could not claim that name right now. Try again later.';
export const PUBLISHER_INVALID_MESSAGE = 'Use lowercase letters, digits and hyphens (up to 32), starting with a letter or digit.';

export interface Publisher {
  slug: string;
  displayName?: string;
}

export function isValidPublisherSlug(s: string): boolean {
  return PUBLISHER_SLUG.test(s);
}

export async function claimPublisher(db: Firestore, uid: string, slug: string, displayName: string): Promise<void> {
  if (!isValidPublisherSlug(slug)) throw new Error(PUBLISHER_INVALID_MESSAGE);
  try {
    await setDoc(doc(db, 'publishers', slug), { uid, displayName, claimedAt: serverTimestamp() });
  } catch (error) {
    if ((error as { code?: string } | null)?.code !== 'permission-denied') throw error;
    // A held slug makes the write an update, which the rules refuse. But
    // undeployed rules or a stale token deny too, so only say "taken" when the
    // doc is really there.
    let taken = false;
    try {
      taken = (await getDoc(doc(db, 'publishers', slug))).exists();
    } catch {
      taken = false;
    }
    throw new Error(taken ? PUBLISHER_TAKEN_MESSAGE : PUBLISHER_CLAIM_FAILED_MESSAGE);
  }
}

export async function getMyPublisher(db: Firestore, uid: string): Promise<Publisher | null> {
  const snap = await getDocs(query(collection(db, 'publishers'), where('uid', '==', uid), limit(1)));
  const first = snap.docs[0];
  if (!first) return null;
  const displayName = (first.data() as { displayName?: unknown }).displayName;
  return typeof displayName === 'string' && displayName !== '' ? { slug: first.id, displayName } : { slug: first.id };
}
