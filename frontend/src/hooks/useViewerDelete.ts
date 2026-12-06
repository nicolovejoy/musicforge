// #718: executes a viewer's delete plan. App owns the plan (viewerDeletePlan)
// and the toasts; this hook owns the order of operations: remove, then close,
// then tell App — so a failed remove leaves the chart on screen with an error
// and no "moved to Trash" notice.
import { useCallback, useEffect, useRef } from 'react';
import type { ChartStore } from '@/storage/chartStore';
import type { ScoreMirror } from '@/storage/scoreMirror';
import { driveFailureReason } from '@/storage/driveFailureReason';
import { draftsSavedTo, type ViewerDeletePlan } from '@/utils/viewerDeleteLogic';
import type { SongwriterDraft } from '@/types/songwriter';
import manySongsCopy from '@/content/manySongsPdf.json';

type Mutate = <T>(fn: (store: ChartStore) => Promise<T>) => Promise<T>;

/** The backend's text is ours, so it is safe to show. */
function catalogFailureReason(err: unknown): string {
  return err instanceof Error ? err.message : 'try again.';
}

export function useViewerDelete(args: {
  plan: ViewerDeletePlan | null;
  /** storage.mutate; null when Drive is not connected. */
  mutate: Mutate | null;
  /** #769: the SongForge drafts, so the one saved to a trashed chart goes back to draft. */
  drafts: readonly Pick<SongwriterDraft, 'id' | 'source' | 'catalogStatus' | 'catalogChartId'>[];
  unpublish: (title: string) => Promise<unknown>;
  close: () => void;
  /** `outcome` comes only with a song of a PDF with many songs: whether removing it trashed the PDF (the last song). */
  onDeleted: (plan: ViewerDeletePlan, outcome?: { pdfTrashed: boolean }) => void;
  onError: (message: string) => void;
  /** The device's kept copies (Decision 9): a trashed PDF's copy goes with it. Null while the render switch is off. */
  mirror?: Pick<ScoreMirror, 'deletePdf'> | null;
}): { onDelete: (() => Promise<void>) | undefined; confirmText: string | undefined } {
  const { plan, mutate, drafts, unpublish, close, onDeleted, onError, mirror } = args;
  // Read through a ref: the drafts snapshot changes on every autosave while a
  // chart is open, and `onDelete` must keep its identity across those ticks.
  const draftsRef = useRef(drafts);
  useEffect(() => { draftsRef.current = drafts; }, [drafts]);

  const run = useCallback(async () => {
    if (!plan) return;
    if (plan.kind === 'collectionEntry') {
      // One song of a PDF with many songs: only its entry leaves the contents
      // file. The store trashes the PDF and its contents file itself when this
      // was the last entry (it answers null); nothing here trashes a file.
      const failed = (reason: string) => onError(manySongsCopy.removeEntryFailed.replace('{reason}', reason));
      if (!mutate) { failed(manySongsCopy.driveNotConnected); return; }
      let pdfTrashed: boolean;
      try {
        const left = await mutate((s) => s.removeCollectionEntry(plan.collectionId, plan.entryId));
        pdfTrashed = left === null;
      } catch (err) {
        console.error('Remove failed:', err);
        failed(driveFailureReason(err));
        return;
      }
      if (pdfTrashed) {
        void mirror?.deletePdf(plan.collectionId).catch((e: unknown) =>
          console.warn(`PDF trashed, but dropping its kept copy ${plan.collectionId} failed:`, e));
      }
      close();
      onDeleted(plan, { pdfTrashed });
      return;
    }
    if (plan.kind === 'drive') {
      if (!mutate) {
        onError("Couldn't move the chart to Drive Trash: Drive is not connected.");
        return;
      }
      try {
        await mutate(async (s) => {
          await s.deleteChart(plan.fileId);
          // #769: the chart is gone; its draft becomes an editable draft
          // again. A failed reset is not a failed delete — the chart is in
          // Trash either way — so each rejection is logged, never reported.
          // Only `mfCatalogStatus` is written. The store can clear a property
          // (`mfSha256: null` in setChartIdentity), but `mfChartId` is kept on
          // purpose: it still names the trashed chart, and it is the hook a
          // future "restore from Drive Trash re-links the draft" would use.
          const ids = draftsSavedTo(draftsRef.current, plan.fileId);
          const results = await Promise.allSettled(ids.map((id) => s.setDraftCatalogStatus(id, 'draft')));
          results.forEach((r, i) => {
            if (r.status === 'rejected') console.error(`Chart trashed, but resetting SongForge draft ${ids[i]} failed:`, r.reason);
          });
        });
        // The chart is in Trash: its kept copy goes too. Not awaited, and a
        // failure is not a failed delete.
        void mirror?.deletePdf(plan.fileId).catch((e: unknown) =>
          console.warn(`Chart trashed, but dropping its kept copy ${plan.fileId} failed:`, e));
      } catch (err) {
        console.error('Delete failed:', err);
        onError(`Couldn't move the chart to Drive Trash: ${driveFailureReason(err)}`);
        return;
      }
    } else {
      try {
        await unpublish(plan.title);
      } catch (err) {
        console.error('Delete failed:', err);
        onError(`Couldn't remove the song from the catalog: ${catalogFailureReason(err)}`);
        return;
      }
    }
    close();
    onDeleted(plan);
  }, [plan, mutate, unpublish, close, onDeleted, onError, mirror]);

  return { onDelete: plan ? run : undefined, confirmText: plan?.confirmText };
}
