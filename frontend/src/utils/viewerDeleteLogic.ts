// #718: the one decision for a viewer's Delete. The viewers show a button
// when App hands them `onDelete` and confirm with the text App hands them;
// neither knows whether the chart is in Drive or the catalog. The table says
// how a holding deletes; this file says whether this chart may, and how to
// ask.
import { capabilitiesOf, type HoldingKind } from '@/types/songFormat';
import { driveFileIdOf, pageRangeOfSongId } from '@/types/chartRef';
import { isCollectionEntry, type SongSummary } from '@/types/catalog';
import manySongsCopy from '@/content/manySongsPdf.json';
import { deletedNotice } from '@/components/draftDeleteCopyLogic';
import type { SongwriterDraft } from '@/types/songwriter';

export type ViewerDeletePlan =
  | { kind: 'drive'; fileId: string; confirmText: string }
  | { kind: 'catalog'; title: string; confirmText: string }
  /** One song of a PDF with many songs: remove its entry from the contents file, never trash the PDF itself. */
  | { kind: 'collectionEntry'; collectionId: string; entryId: string; title: string; collectionTitle: string | null; confirmText: string };

/** The PDF's title as the copy names it, or "this PDF". */
const pdfName = (collectionTitle: string | null | undefined) => collectionTitle || manySongsCopy.thisPdf;

/** `{title}` and `{pdf}` filled in one pass, so neither value is read as a pattern or as the other's slot. */
const fillEntryCopy = (template: string, title: string, pdf: string) =>
  template.replace(/\{(title|pdf)\}/g, (_m, slot: string) => (slot === 'title' ? title : pdf));

export function viewerDeletePlan(input: {
  holding: HoldingKind;
  songID?: string | null;
  title: string;
  ownerId?: string | null;
  uid?: string | null;
  derived?: boolean;
  /** #771: the viewer is following a Groove Sync session. */
  following?: boolean;
  /** The open row's entry id when it is one song of a PDF with many songs. */
  collectionEntryId?: string | null;
  /** That PDF's title, for the confirm. */
  collectionTitle?: string | null;
  /** No other song of that PDF is on the shelf: removing this one trashes the PDF. */
  lastEntry?: boolean;
}): ViewerDeletePlan | null {
  // #771: no delete while following a session, whatever the chart is. The
  // follower is on the leader's chart; that is not the moment to trash it.
  // Leading a session is unchanged.
  if (input.following) return null;
  // #267: a derived chart is read-only regardless of what its doc says.
  if (input.derived) return null;
  const deletes = capabilitiesOf(input.holding).deletes;
  // A page-range song id (with or without its entry id) names a song of a PDF
  // with many songs, whose file id is the whole PDF's: never the 'drive'
  // branch below. The entry to remove is the resolved row's, handed in; with
  // none there is nothing safe to remove, so no Delete.
  if (deletes === 'drive' && pageRangeOfSongId(input.songID)) {
    const collectionId = driveFileIdOf(input.songID);
    if (!collectionId || !input.collectionEntryId) return null;
    const collectionTitle = input.collectionTitle || null;
    const template = input.lastEntry ? manySongsCopy.removeLastEntryConfirm : manySongsCopy.removeEntryConfirm;
    return {
      kind: 'collectionEntry', collectionId, entryId: input.collectionEntryId, title: input.title, collectionTitle,
      confirmText: fillEntryCopy(template, input.title, pdfName(collectionTitle)),
    };
  }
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

type EntryRow = Pick<SongSummary, 'collection_id' | 'collection_entry_id' | 'pdf_pages'>;

/** No other entry of the same PDF with many songs is on the shelf, counted by entry id.
 *  False for a row that is not one. */
export function isLastCollectionEntry(shelf: readonly EntryRow[], row: EntryRow | undefined): boolean {
  if (!row || !isCollectionEntry(row)) return false;
  return !shelf.some((r) => isCollectionEntry(r) && r.collection_id === row.collection_id && r.collection_entry_id !== row.collection_entry_id);
}

/**
 * What App shows once a viewer delete is done: the Drive Trash notice when a
 * file went to Trash (a Drive chart, or the last song of a PDF with many
 * songs), a line naming the song and the PDF it left, or nothing.
 */
export function viewerDeletedNotice(
  plan: ViewerDeletePlan, outcome?: { pdfTrashed: boolean },
): { text: string; href?: string } | null {
  if (plan.kind === 'drive') return deletedChartNotice();
  if (plan.kind === 'collectionEntry') {
    if (outcome?.pdfTrashed) return deletedChartNotice();
    return { text: fillEntryCopy(manySongsCopy.entryRemoved, plan.title, pdfName(plan.collectionTitle)) };
  }
  return null;
}
