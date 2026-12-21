// Removes a whole PDF with many songs: the store trashes the PDF and its contents file (ChartStore.deleteCollection),
// through `storage.mutate` so the shelf lists again, and the device's kept copy of the PDF goes with it, as it does
// when a viewer delete trashes a PDF (useViewerDelete). The one write behind the PDF viewer's "Remove this PDF and its
// songs" and the import list's "Remove the older one"; the question and the notices are removeBookLogic's.
import type { ChartStore } from '@/storage/chartStore';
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

/** The reason to show for a failed remove: ours when Drive is not connected, else null (the caller asks driveFailureReason). */
export function notConnectedReason(err: unknown): string | null {
  return err instanceof RemoveBookNotConnectedError ? err.message : null;
}
