/**
 * #727 — a new draft does not persist until the user edits it or gives it a
 * name (Nico's ruling). New Draft opens the editor on an in-memory template
 * with no Drive or Firestore write; the first content change or title entry
 * creates the file, and from then on saves update it as before. Back on an
 * untouched draft discards it: no file, no Drafts row.
 *
 * The editor only executes these decisions. The writer below is the one
 * place that knows whether a draft has a file yet.
 */
import type { SongwriterDraft } from '@/types/songwriter';
import copy from '@/content/songforge.json';
import copyFeedback from '@/content/copyFeedback.json';
import { DriveError } from '@/storage/driveTypes';

/** The id an in-memory draft carries until its first write. */
export const UNSAVED_DRAFT_ID = '';

/** An in-memory draft the editor can open: the template, no file behind it.
 *  `source` is a placeholder — the destination is chosen at the first write
 *  (draftDestination.ts), never at the tap. */
export function unsavedDraft(template: string, ownerId: string, now: Date = new Date()): SongwriterDraft {
  return {
    id: UNSAVED_DRAFT_ID,
    ownerId,
    title: '',
    content: template,
    source: 'firestore',
    catalogStatus: 'draft',
    createdAt: now,
    updatedAt: now,
  };
}

export function isUnsavedDraft(draft: Pick<SongwriterDraft, 'id'>): boolean {
  return draft.id === UNSAVED_DRAFT_ID;
}

/** A write is owed once the content differs from the template. A title entry
 *  is a content change, so it counts. */
export function draftTouched(content: string, template: string): boolean {
  return content !== template;
}

/** Back stays in the editor when leaving would drop text that is not
 *  written: the save on Back failed, or the draft has no file at all. A save
 *  that worked leaves, and so does a draft with nothing unwritten. */
export function backStaysInEditor(state: { flushFailed: boolean; persisted: boolean; touched: boolean }): boolean {
  return state.touched && (state.flushFailed || !state.persisted);
}

/** Why a save failed, as far as the editor can act on it. `retry`: the
 *  network, or anything unrecognised, where trying again can work. `reconnect`:
 *  the Drive session has ended, so no retry works until Drive is connected
 *  again. `missing`: the draft's file or record is gone for good. */
export type DraftSaveFailureKind = 'retry' | 'reconnect' | 'missing';

/** `driveDraft` and `driveConnected` cover the write that never reached
 *  Drive: with the connection gone there is no store, and the error thrown
 *  is a plain one. A file in Drive's trash is not `missing`: Drive accepts a
 *  write to it, so that save does not fail. */
export function draftSaveFailureKind(err: unknown, ctx: { driveDraft: boolean; driveConnected: boolean }): DraftSaveFailureKind {
  if (err instanceof DriveError) {
    if (err.kind === 'unauthorized') return 'reconnect';
    if (err.kind === 'not_found') return 'missing';
    return 'retry';
  }
  // Firestore's own code for an update of a record that does not exist.
  if (typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'not-found') return 'missing';
  if (ctx.driveDraft && !ctx.driveConnected) return 'reconnect';
  return 'retry';
}

/** The notice for a failed save that keeps the person in the editor: its
 *  words and which ways on it offers. */
export function draftSaveFailureNotice(kind: DraftSaveFailureKind): { text: string; reconnect: boolean; copy: boolean } {
  if (kind === 'reconnect') return { text: DRAFT_SAVE_COPY.backSaveReconnect, reconnect: true, copy: true };
  if (kind === 'missing') return { text: DRAFT_SAVE_COPY.backSaveMissing, reconnect: false, copy: true };
  return { text: DRAFT_SAVE_COPY.firstWriteFailed, reconnect: false, copy: false };
}

export interface DraftWriteOps {
  /** Create the draft's file with this content; resolves to its id. */
  create(content: string): Promise<string>;
  /** Overwrite an existing draft's content. */
  update(id: string, content: string): Promise<void>;
}

export interface LazyDraftWriter {
  /** The draft's id once it has a file, else null. */
  readonly id: string | null;
  readonly persisted: boolean;
  /** Persist `content`: a create on the first write, an update after. Resolves
   *  to the draft's id. A write that lands while the create is still in
   *  flight shares that create and follows it with an update, since its
   *  content may be newer than what the create carried. A failed create
   *  leaves the draft unsaved, so the next write tries again. */
  write(content: string): Promise<string>;
}

export function createLazyDraftWriter(ops: DraftWriteOps, initialId: string | null): LazyDraftWriter {
  let id: string | null = initialId;
  let creating: Promise<string> | null = null;
  // The content the in-flight create carries: a write queued behind it with
  // the same bytes has nothing to add, so it skips the follow-up update.
  let creatingContent: string | null = null;
  return {
    get id() { return id; },
    get persisted() { return id !== null; },
    async write(content: string): Promise<string> {
      if (id !== null) {
        await ops.update(id, content);
        return id;
      }
      if (!creating) {
        creatingContent = content;
        creating = ops.create(content)
          .then((created) => { id = created; return created; })
          .finally(() => { creating = null; creatingContent = null; });
        return creating;
      }
      const sameAsCreate = content === creatingContent;
      const created = await creating;
      if (!sameAsCreate) await ops.update(created, content);
      return created;
    },
  };
}

/** Reader-facing copy for the save paths (#727). Kept out of the component
 *  so a copy edit or a translation never touches the editor. */
export const DRAFT_SAVE_COPY = {
  /** A save failed and Back stays in the editor. Two cases: the first write
   *  of a new draft failed for a reason other than a blocked destination, so
   *  nothing exists yet (shown as soon as it fails); or the save on Back
   *  failed for a draft saved before, with text not yet written. */
  firstWriteFailed: 'Could not save the draft. Check your connection and try again.',
  /** The save failed because Google Drive must be connected again, which
   *  leaves this page: the text goes with it unless it is copied first. */
  backSaveReconnect: copy.saveFailed.reconnect,
  /** The draft's file or record is gone, so no retry can save it. */
  backSaveMissing: copy.saveFailed.missing,
  copyText: copy.saveFailed.copyText,
  copied: copyFeedback.copied,
  reconnectFailed: 'Could not reconnect Google Drive. Try again.',
  /** Editor save indicator (#741). */
  statusUnsaved: 'Unsaved changes',
  statusSaving: 'Saving…',
  statusSaved: copy.status.saved,
  cannotPublishUnsaved: 'The draft could not be saved yet, so it cannot be published.',
} as const;

/** What the editor's save indicator is in (#741). `none` is an untouched
 *  in-memory template: nothing to report. */
export type SaveStatus = 'none' | 'unsaved' | 'saving' | 'saved';

/** The status right after an edit: a written draft or a touched template has
 *  an unwritten edit; an untouched template (typed then reverted) has none. */
export function statusAfterEdit(persisted: boolean, touched: boolean): SaveStatus {
  return persisted || touched ? 'unsaved' : 'none';
}

/** Text and tone for the indicator, or null when nothing is shown. The text
 *  is absent from the DOM, not merely transparent, when there is no status. */
export function saveStatusDisplay(status: SaveStatus): { text: string; tone: 'accent' | 'faint' } | null {
  switch (status) {
    case 'saving': return { text: DRAFT_SAVE_COPY.statusSaving, tone: 'accent' };
    case 'saved': return { text: DRAFT_SAVE_COPY.statusSaved, tone: 'faint' };
    case 'unsaved': return { text: DRAFT_SAVE_COPY.statusUnsaved, tone: 'faint' };
    default: return null;
  }
}

/** Status once a write lands: Saved only if nothing newer was typed while it
 *  was in flight; otherwise the newer edit is still unwritten (#741). */
export function statusAfterWrite(written: string, current: string): SaveStatus {
  return written === current ? 'saved' : 'unsaved';
}
