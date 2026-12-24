import type { SongwriterDraft } from '@/types/songwriter';
import type { StoredChart } from '@/storage/driveTypes';
import copy from '@/content/songforge.json';
import { isUnsavedDraft } from './lazyDraftLogic';

export function saveButtonLabel(draft: Pick<SongwriterDraft, 'source' | 'catalogStatus'>, saving: boolean): string {
  const saved = draft.catalogStatus === 'saved';
  const labels = draft.source === 'drive' ? copy.saveButton.drive : copy.saveButton.catalog;
  return saving ? labels.saving : saved ? labels.update : labels.idle;
}

export function saveWhereLine(draft: Pick<SongwriterDraft, 'source' | 'catalogStatus'>): string {
  const lines = draft.source === 'drive' ? copy.whereLine.drive : copy.whereLine.catalog;
  return draft.catalogStatus === 'saved' ? lines.update : lines.first;
}

// A new draft carries a placeholder source until its first write chooses the
// destination (draftDestination.ts), so the line would name a place the chart
// is not going yet.
export function showSaveWhereLine(draft: Pick<SongwriterDraft, 'id'>, previewOnly: boolean, hasContent: boolean): boolean {
  return previewOnly && hasContent && !isUnsavedDraft(draft);
}

export function saveConfirmation(source: SongwriterDraft['source'], wasSaved: boolean, filedInSetlist: boolean): string {
  if (source === 'drive') return wasSaved ? copy.confirmation.drive.update : copy.confirmation.drive.first;
  if (wasSaved) return copy.confirmation.catalog.update;
  return filedInSetlist ? copy.confirmation.catalog.firstWithSetlist : copy.confirmation.catalog.first;
}

export function openChartLabel(source: SongwriterDraft['source']): string {
  return source === 'drive' ? copy.openButton.drive : copy.openButton.catalog;
}

export function savedBadgeLabel(source: SongwriterDraft['source']): string {
  return source === 'drive' ? copy.listBadge.drive : copy.listBadge.catalog;
}

// A saved Drive chart is in no catalog, so there is nothing to unpublish: the
// unpublish route would 404 and the follow-up write would target Firestore
// with a Drive file id.
export function canUnpublishRow(draft: Pick<SongwriterDraft, 'source' | 'catalogStatus' | 'catalogTitle'>): boolean {
  return draft.source !== 'drive' && draft.catalogStatus === 'saved' && Boolean(draft.catalogTitle);
}

export function existingChartIdForDraft(
  charts: readonly StoredChart[],
  draft: Pick<SongwriterDraft, 'catalogStatus' | 'catalogTitle' | 'catalogChartId'>,
): string | undefined {
  if (draft.catalogStatus !== 'saved') return undefined;
  // The saved chart id is the stable match: a rename autosaves draft.title
  // (and the catalogTitle recomputed from it) out from under a title lookup,
  // which would otherwise create a duplicate/orphaned chart instead of
  // updating the original (see #task-11-review finding 1).
  if (draft.catalogChartId && charts.some((c) => c.id === draft.catalogChartId)) return draft.catalogChartId;
  if (!draft.catalogTitle) return undefined;
  const t = draft.catalogTitle.trim().toLowerCase();
  return charts.find((c) => c.format === 'barstock' && c.title.trim().toLowerCase() === t)?.id;
}
