import type { SongwriterDraft } from '@/types/songwriter';
import type { StoredDraft } from '@/storage/driveTypes';

export function storedDraftToDraft(d: StoredDraft, uid: string): SongwriterDraft {
  return {
    id: d.id, ownerId: uid, title: d.title, content: d.content, source: 'drive',
    catalogStatus: d.catalogStatus === 'saved' ? 'saved' : 'draft',
    catalogTitle: d.catalogStatus === 'saved' ? d.title : undefined,
    catalogChartId: d.savedChartFileId,
    createdAt: new Date(d.createdAt || 0), updatedAt: new Date(d.updatedAt || 0),
  };
}

export function mergeDrafts(firestore: SongwriterDraft[], drive: StoredDraft[], uid: string): SongwriterDraft[] {
  return [...firestore, ...drive.map((d) => storedDraftToDraft(d, uid))]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/**
 * Reconciles a fresh `listDrafts()` fetch against the locally held Drive
 * drafts, keyed by recency rather than blindly replacing local state.
 *
 * A re-list can resolve after a local optimistic patch (e.g. a debounced
 * autosave written directly via `store.updateDraftContent`, which never
 * bumps `version`, but some other write elsewhere did). Without this, the
 * re-list would silently overwrite the just-edited entry with the older
 * snapshot the fetch started from. `updatedAt` is an ISO 8601 string, which
 * compares correctly with plain `>`/`<`.
 */
export function mergeDriveDrafts(prev: StoredDraft[], fetched: StoredDraft[]): StoredDraft[] {
  return fetched.map((f) => {
    const local = prev.find((p) => p.id === f.id);
    return local && local.updatedAt > f.updatedAt ? local : f;
  });
}
