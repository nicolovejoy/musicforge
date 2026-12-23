// The import's upload queue: the reviewed files saved to the person's Drive one at a time, in list order. One at a
// time keeps the order, the progress count and the failure handling simple, and a phone's upload link is the limit
// anyway. A failure marks its row and the queue goes on; Stop lets the current file finish and marks the rest stopped;
// a failed row can be tried again. Nothing runs in the background: the saving view stays open until the batch ends.
// useImportQueue drives it.
import { DriveError, type StoredCollection } from '@/storage/driveTypes';
import type { ImportItem } from './importReviewLogic';

export type ImportFailure = 'network' | 'quota' | 'reconnect' | 'duplicate' | 'stopped' | 'other';
export interface QueueItem extends ImportItem {
  status: 'waiting' | 'saving' | 'saved' | 'failed';
  failure?: ImportFailure;
  /** A score saved without its source (ChartStore.saveScoreWithSource answered sourceKept: false). */
  sourceNotKept?: true;
  /** A PDF with many songs as saved (ChartStore.saveCollection). */
  savedCollection?: StoredCollection;
  /** A PDF with many songs saved, and the setlist asked for beside it not made. */
  setlistNotMade?: true;
}
export interface QueueState {
  items: readonly QueueItem[];
  stopping: boolean;
}
export type QueueAction =
  | { type: 'START'; items: readonly ImportItem[] }
  | { type: 'SAVING'; rowId: string }
  | { type: 'SAVED'; rowId: string; sourceNotKept?: true; collection?: StoredCollection }
  | { type: 'SETLIST_NOT_MADE'; rowId: string } // a saved item only
  | { type: 'FAILED'; rowId: string; failure: ImportFailure }
  | { type: 'STOP' } // stopping = true
  | { type: 'STOPPED' } // every waiting item failed 'stopped'; stopping = false
  | { type: 'RETRY'; rowId: string }
  | { type: 'RETRY_ALL' }; // failed -> waiting

export const EMPTY_QUEUE: QueueState = { items: [], stopping: false };

function isActive(item: QueueItem): boolean {
  return item.status === 'waiting' || item.status === 'saving';
}

function setStatus(item: QueueItem, status: QueueItem['status'], failure?: ImportFailure): QueueItem {
  const next: QueueItem = { ...item, status };
  if (failure === undefined) delete next.failure;
  else next.failure = failure;
  return next;
}

/** One item changed by row id; the state itself when no item has that id or `change` keeps it. */
function changeItem(state: QueueState, rowId: string, change: (item: QueueItem) => QueueItem): QueueState {
  const index = state.items.findIndex((i) => i.rowId === rowId);
  if (index < 0) return state;
  const next = change(state.items[index]);
  if (next === state.items[index]) return state;
  return { ...state, items: state.items.map((i, k) => (k === index ? next : i)) };
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  switch (action.type) {
    case 'START':
      return { items: action.items.map((i) => ({ ...i, status: 'waiting' })), stopping: false };
    case 'SAVING':
      return changeItem(state, action.rowId, (i) => setStatus(i, 'saving'));
    case 'SAVED':
      return changeItem(state, action.rowId, (i) => {
        const saved: QueueItem = setStatus(i, 'saved');
        if (action.sourceNotKept) saved.sourceNotKept = true;
        if (action.collection) saved.savedCollection = action.collection;
        return saved;
      });
    case 'SETLIST_NOT_MADE':
      return changeItem(state, action.rowId, (i) => (i.status === 'saved' ? { ...i, setlistNotMade: true } : i));
    case 'FAILED':
      return changeItem(state, action.rowId, (i) => setStatus(i, 'failed', action.failure));
    case 'STOP':
      // Nothing waits or saves: there is nothing to stop, and a stray stop must not hold back a later retry.
      if (state.stopping || !state.items.some(isActive)) return state;
      return { ...state, stopping: true };
    case 'STOPPED':
      return {
        items: state.items.map((i) => (i.status === 'waiting' ? setStatus(i, 'failed', 'stopped') : i)),
        stopping: false,
      };
    case 'RETRY':
      return changeItem(state, action.rowId, (i) => (i.status === 'failed' ? setStatus(i, 'waiting') : i));
    case 'RETRY_ALL':
      if (!state.items.some((i) => i.status === 'failed')) return state;
      return { ...state, items: state.items.map((i) => (i.status === 'failed' ? setStatus(i, 'waiting') : i)) };
  }
}

/** The next waiting item, or null while stopping. */
export function nextWaiting(state: QueueState): QueueItem | null {
  if (state.stopping) return null;
  return state.items.find((i) => i.status === 'waiting') ?? null;
}

/** Saved and failed against the total; active while any item waits or saves. */
export function queueProgress(state: QueueState): { saved: number; failed: number; total: number; active: boolean } {
  let saved = 0;
  let failed = 0;
  for (const i of state.items) {
    if (i.status === 'saved') saved += 1;
    else if (i.status === 'failed') failed += 1;
  }
  return { saved, failed, total: state.items.length, active: state.items.some(isActive) };
}

/** What a rejected listing or upload means for the person (copy.import.saving.failure). A title clash is always
 *  'duplicate': an upload raises one only against a held PDF with the same labels. So is a PDF with many songs whose
 *  bytes are already held as one, and so is any PDF whose bytes are already held. */
export function importFailureOf(err: unknown): ImportFailure {
  if (!(err instanceof Error)) return 'other';
  if (err.name === 'DuplicateTitleError' || err.name === 'DuplicateCollectionError' || err.name === 'DuplicateBytesError') return 'duplicate';
  if (err instanceof DriveError || err.name === 'DriveError') {
    switch ((err as DriveError).kind) {
      case 'network':
        return 'network';
      case 'quota':
        return 'quota';
      case 'unauthorized':
        return 'reconnect';
      default:
        return 'other';
    }
  }
  if (err.message === 'Storage is not connected') return 'reconnect';
  if (err instanceof TypeError) return 'network';
  return 'other';
}
