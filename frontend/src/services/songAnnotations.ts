/**
 * Song annotations — Firestore side (#288).
 *
 * Collection: `users/{uid}/songAnnotations/{docId}`, one document per annotated
 * song, docId = songID-first key (songAnnotationsLogic.annotationDocId).
 *
 * Pure keying/decoding lives in songAnnotationsLogic.ts. This module is the
 * only place annotations touch Firestore.
 *
 * There is no backend HTTP path by design: a plain Firestore collection rides
 * the offline persistence already enabled in firebase.ts, so a note written at
 * camp with no signal is queued and a note read at camp comes out of IndexedDB.
 * A backend endpoint would need its own offline story for the one surface where
 * offline matters most.
 *
 * The whole collection is subscribed at once rather than per-song. That is what
 * makes a note available offline for a song opened for the first time after the
 * network is gone, and it keeps the songID-first/title-fallback resolution a
 * pure map lookup (no second round trip on a miss). The collection is one
 * user's own notes — realistically tens, pathologically hundreds — and each is
 * capped at MAX_ANNOTATION_LENGTH.
 */

import {
  collection,
  doc,
  deleteDoc,
  onSnapshot,
  setDoc,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  annotationDocIds,
  decodeAnnotation,
  MAX_ANNOTATION_LENGTH,
  type SongAnnotation,
  type SongRef,
} from './songAnnotationsLogic';

export const SONG_ANNOTATIONS_COLLECTION = 'songAnnotations';

function annotationsCollection(uid: string) {
  return collection(db, 'users', uid, SONG_ANNOTATIONS_COLLECTION);
}

/**
 * Live map of docId → annotation for one user. Tolerant: a corrupt document is
 * skipped, never fails the snapshot.
 *
 * `onError` is not optional in practice even though the signature allows it:
 * an `onSnapshot` error **terminates the listener**, so without it the store
 * would wait for a first snapshot that can never arrive. The caller needs that
 * signal to leave its loading state — see SongAnnotationsProvider.
 */
export function subscribeToAnnotations(
  uid: string,
  onChange: (byDocId: Record<string, SongAnnotation>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    annotationsCollection(uid),
    (snap) => {
      const byDocId: Record<string, SongAnnotation> = {};
      snap.forEach((d) => {
        const decoded = decodeAnnotation(d.data(), d.id);
        if (decoded) byDocId[d.id] = decoded;
      });
      onChange(byDocId);
    },
    (err) => {
      // Offline is not an error worth surfacing: the SDK serves the cache and
      // re-fires when the network returns. A rules denial lands here too, which
      // is exactly the signal a future permission bug should leave behind.
      console.error('songAnnotations subscription error:', err);
      onError?.(err);
    }
  );
}

/**
 * Write one annotation to every key it belongs under — the canonical
 * (songID-first) document and, when it differs, the title-keyed one.
 *
 * The dual-write is what keeps a songID-less session (a viewer opened before
 * the catalog resolved) and a resolved session looking at the same note
 * instead of at two divergent documents. See songAnnotationsLogic's module doc
 * for why that state is reachable in this build.
 */
export async function setAnnotation(uid: string, ref: SongRef, text: string): Promise<void> {
  const trimmed = text.trim().slice(0, MAX_ANNOTATION_LENGTH);
  if (trimmed === '') {
    await clearAnnotation(uid, ref);
    return;
  }
  const payload = {
    text: trimmed,
    songID: ref.songID ?? null,
    title: ref.title,
    updatedAt: serverTimestamp(),
  };
  // Issued together, not in sequence: a Firestore write promise settles on
  // server ack, so awaiting the first one offline would never reach the second
  // and the two keys would drift exactly when the user cannot tell.
  await Promise.all(
    annotationDocIds(ref).map((id) => setDoc(doc(annotationsCollection(uid), id), payload))
  );
}

/**
 * Delete a song's annotation under every key it could be stored at. Partial
 * deletion is the #223 failure: a surviving sibling gets resurrected by the
 * read fallback and the cleared note reappears.
 */
export async function clearAnnotation(uid: string, ref: SongRef): Promise<void> {
  await Promise.all(
    annotationDocIds(ref).map((id) => deleteDoc(doc(annotationsCollection(uid), id)))
  );
}
