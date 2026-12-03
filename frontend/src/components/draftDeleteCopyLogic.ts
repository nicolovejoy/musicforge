import type { SongwriterDraft } from '@/types/songwriter';

export const DRIVE_TRASH_URL = 'https://drive.google.com/drive/trash';

/** Label of the link a Drive-delete notice carries (#477, #718). */
export const DRIVE_TRASH_LINK_LABEL = 'Open Drive Trash';

type Source = SongwriterDraft['source'];

/** #477: a Drive delete is a move to Drive's Trash, and the armed button should say so. */
export function armedDeleteLabel(source: Source): string {
  return source === 'drive' ? 'Tap again to move to Drive Trash' : 'Tap again to delete';
}

/** What a delete removes besides the draft itself. */
export type DeleteCompanion =
  | { kind: 'catalog'; title: string }        // Firestore draft published to the catalog: backend unpublish by title
  | { kind: 'drive-chart'; fileId: string }; // Drive draft saved to My Charts: trash the linked chart file

export interface DeletePlan {
  companion: DeleteCompanion | null;
  /** Browser confirm text when a companion is involved; null = delete without asking (the two-tap arm is the confirm). */
  confirmText: string | null;
}

/**
 * The one decision for every draft delete. Two stores × (draft alone | draft
 * + published companion) = four cases; the view executes the plan without
 * branching on `source`. A Drive draft must never reach the catalog API —
 * Firestore never had its song, so unpublish 404s and the delete used to bail
 * with nothing removed.
 */
export function deletePlan(
  draft: Pick<SongwriterDraft, 'source' | 'catalogStatus' | 'catalogTitle' | 'catalogChartId'>,
): DeletePlan {
  if (draft.catalogStatus !== 'saved') return { companion: null, confirmText: null };
  if (draft.source === 'drive') {
    if (!draft.catalogChartId) return { companion: null, confirmText: null };
    return {
      companion: { kind: 'drive-chart', fileId: draft.catalogChartId },
      confirmText: `"${draft.catalogTitle ?? 'This chart'}" is in My Charts. Move this draft AND that chart to Drive Trash?`,
    };
  }
  if (!draft.catalogTitle) return { companion: null, confirmText: null };
  return {
    companion: { kind: 'catalog', title: draft.catalogTitle },
    confirmText: `"${draft.catalogTitle}" is in the catalog. Delete this draft AND remove the song from the catalog?`,
  };
}

/**
 * #947: true when a failed catalog unpublish failed because the song is not in
 * the catalog (the route answers 404 "Song not found"). Nothing is left to
 * remove, so the draft's own cleanup goes ahead. The message is checked too:
 * a 404 for a missing route carries no such text and must not count.
 */
export function isGoneFromCatalog(err: unknown): boolean {
  return err instanceof Error
    && (err as { status?: unknown }).status === 404
    && err.message.startsWith('Song not found');
}

/** #477: what to show after a delete succeeds. Firestore deletes are silent (unchanged). */
export function deletedNotice(source: Source): { text: string; href?: string } | null {
  if (source !== 'drive') return null;
  return { text: 'Moved to your Google Drive Trash. Restorable there for 30 days.', href: DRIVE_TRASH_URL };
}
