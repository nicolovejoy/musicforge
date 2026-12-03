// #718: the one decision for a viewer's Delete. The viewers show a button
// when App hands them `onDelete` and confirm with the text App hands them;
// neither knows whether the chart is in Drive or the catalog. The table says
// how a holding deletes; this file says whether this chart may, and how to
// ask.
import { capabilitiesOf, type HoldingKind } from '@/types/songFormat';
import { driveFileIdOf } from '@/types/chartRef';
import { deletedNotice } from '@/components/draftDeleteCopyLogic';
import type { SongwriterDraft } from '@/types/songwriter';

export type ViewerDeletePlan =
  | { kind: 'drive'; fileId: string; confirmText: string }
  | { kind: 'catalog'; title: string; confirmText: string };

export function viewerDeletePlan(input: {
  holding: HoldingKind;
  songID?: string | null;
  title: string;
  ownerId?: string | null;
  uid?: string | null;
  derived?: boolean;
  /** #771: the viewer is following a Groove Sync session. */
  following?: boolean;
}): ViewerDeletePlan | null {
  // #771: no delete while following a session, whatever the chart is. The
  // follower is on the leader's chart; that is not the moment to trash it.
  // Leading a session is unchanged.
  if (input.following) return null;
  // #267: a derived chart is read-only regardless of what its doc says.
  if (input.derived) return null;
  const deletes = capabilitiesOf(input.holding).deletes;
  if (deletes === 'drive') {
    // A Drive chart is the holder's own file: no ownership check. The
    // summary's owner_id is the uid anyway (catalogMergeLogic.ts).
    const fileId = driveFileIdOf(input.songID);
    if (!fileId) return null;
    return { kind: 'drive', fileId, confirmText: `Move "${input.title}" to Drive Trash?` };
  }
  if (deletes === 'catalog') {
    if (!input.ownerId || !input.uid || input.ownerId !== input.uid) return null;
    return { kind: 'catalog', title: input.title, confirmText: `Delete "${input.title}" from the catalog?` };
  }
  return null;
}

/**
 * #769: "Save to my charts" leaves a SongForge draft pointing at the chart
 * file (`mfChartId`, read as `catalogChartId`). When the viewer trashes that
 * chart, these drafts go back to `draft` so the author keeps an editable
 * draft instead of a dead "In Catalog". Only saved Drive drafts qualify: a
 * Firestore draft's companion is a catalog song, never a Drive file.
 */
export function draftsSavedTo(
  drafts: readonly Pick<SongwriterDraft, 'id' | 'source' | 'catalogStatus' | 'catalogChartId'>[],
  chartFileId: string,
): string[] {
  return drafts
    .filter((d) => d.source === 'drive' && d.catalogStatus === 'saved' && d.catalogChartId === chartFileId)
    .map((d) => d.id);
}

/** After a Drive delete: the same words a draft delete uses (#477). */
export function deletedChartNotice(): { text: string; href: string } {
  const notice = deletedNotice('drive');
  // deletedNotice('drive') is never null; the cast keeps the one source of truth.
  return notice as { text: string; href: string };
}
