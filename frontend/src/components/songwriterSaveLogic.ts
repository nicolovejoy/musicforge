import type { SongwriterDraft } from '@/types/songwriter';
import type { StoredChart } from '@/storage/driveTypes';
import copy from '@/content/songforge.json';

export function saveButtonLabel(draft: Pick<SongwriterDraft, 'source' | 'catalogStatus'>, saving: boolean): string {
  const saved = draft.catalogStatus === 'saved';
  const labels = draft.source === 'drive' ? copy.saveButton.drive : copy.saveButton.catalog;
  return saving ? labels.saving : saved ? labels.update : labels.idle;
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
