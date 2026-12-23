// Removes a whole PDF with many songs: the store trashes the PDF and its contents file (ChartStore.deleteCollection),
// through `storage.mutate` so the shelf lists again, and the device's kept copy of the PDF goes with it, as it does
// when a viewer delete trashes a PDF (useViewerDelete). The one write behind the PDF viewer's "Remove this PDF and its
// songs" and the import list's "Remove the older one"; the question and the notices are removeBookLogic's. After a
// remove from the viewer, `removeBookLines` deletes the owner's setlist lines on the PDF's songs. After the import list
// saves the newer file of a PDF it removed, `followBookLinesIn` points the kept lines at the new PDF's songs.
import type { ChartStore } from '@/storage/chartStore';
import type { CollectionEntry } from '@/storage/driveTypes';
import type { ScoreMirror } from '@/storage/scoreMirror';
import copy from '@/content/removeBook.json';

type Mutate = <T>(fn: (store: ChartStore) => Promise<T>) => Promise<T>;

/** Drive is not connected: nothing was asked of it. `message` is the sentence to show. */
export class RemoveBookNotConnectedError extends Error {
  constructor() {
    super(copy.driveNotConnected);
    this.name = 'RemoveBookNotConnectedError';
  }
}

/**
 * Rejects when the PDF was not trashed (the store's error, or RemoveBookNotConnectedError). Once it is in Trash the
 * remove has happened: the kept copy is dropped without waiting, and a failure there is logged, never reported.
 */
export async function removeBook(args: {
  collectionId: string;
  /** storage.mutate; null when Drive is not connected. */
  mutate: Mutate | null;
  /** The device's kept copies; null while the render switch is off. */
  mirror?: Pick<ScoreMirror, 'deletePdf'> | null;
}): Promise<void> {
  const { collectionId, mutate, mirror } = args;
  if (!mutate) throw new RemoveBookNotConnectedError();
  await mutate((s) => s.deleteCollection(collectionId));
  void mirror?.deletePdf(collectionId).catch((e: unknown) =>
    console.warn(`PDF trashed, but dropping its kept copy ${collectionId} failed:`, e));
}

/**
 * After the PDF is in Trash: deletes the lines on its songs from each setlist in `setlistIds` (the owner's, from
 * removeBookLogic's `bookLineRemovals`), one write a setlist. `entries` are the PDF's songs as they were before the
 * remove. Never rejects: the remove has happened, so a setlist that fails is logged and its lines read as missing.
 * Resolves with the ids that failed.
 */
export async function removeBookLines(args: {
  setlistIds: readonly string[];
  collectionId: string;
  entries: readonly CollectionEntry[];
  /** setlistFirestoreService's `removeCollectionLines`. */
  removeLines: (setlistId: string, collectionId: string, entries: readonly CollectionEntry[]) => Promise<void>;
}): Promise<string[]> {
  const { setlistIds, collectionId, entries, removeLines } = args;
  const results = await Promise.allSettled(setlistIds.map((id) => removeLines(id, collectionId, entries)));
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status !== 'rejected') return;
    failed.push(setlistIds[i]);
    console.warn(`PDF ${collectionId} trashed, but removing its lines from setlist ${setlistIds[i]} failed:`, r.reason);
  });
  return failed;
}

/**
 * After the newer file of a removed PDF is saved: points the kept lines of each setlist in `setlistIds` (the owner's,
 * from bookLinesFollowLogic's `setlistsToFollow`) at the new PDF's songs of the same title, one write a setlist.
 * `oldEntries` are the removed PDF's songs as they were before the remove. Never rejects: the import has happened, so
 * a setlist that fails is logged and its lines read as missing. Resolves with the ids that failed.
 */
export async function followBookLinesIn(args: {
  setlistIds: readonly string[];
  oldCollectionId: string;
  oldEntries: readonly CollectionEntry[];
  newCollectionId: string;
  newEntries: readonly CollectionEntry[];
  /** Of the new PDF's bytes; absent when the file carries none. */
  newSha256?: string | null;
  /** setlistFirestoreService's `followCollectionLines`. */
  followLines: (
    setlistId: string,
    oldCollectionId: string,
    oldEntries: readonly CollectionEntry[],
    newCollectionId: string,
    newEntries: readonly CollectionEntry[],
    newSha256?: string | null,
  ) => Promise<void>;
}): Promise<string[]> {
  const { setlistIds, oldCollectionId, oldEntries, newCollectionId, newEntries, newSha256, followLines } = args;
  const results = await Promise.allSettled(
    setlistIds.map((id) => followLines(id, oldCollectionId, oldEntries, newCollectionId, newEntries, newSha256)),
  );
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status !== 'rejected') return;
    failed.push(setlistIds[i]);
    console.warn(`PDF ${newCollectionId} saved, but pointing the lines of setlist ${setlistIds[i]} at it from ${oldCollectionId} failed:`, r.reason);
  });
  return failed;
}

/** The reason to show for a failed remove: ours when Drive is not connected, else null (the caller asks driveFailureReason). */
export function notConnectedReason(err: unknown): string | null {
  return err instanceof RemoveBookNotConnectedError ? err.message : null;
}
