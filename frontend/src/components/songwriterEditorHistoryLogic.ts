// Browser Back from the SongForge editor. Opening the editor adds one history
// entry marked in location.state; this decides what to do when the editor or
// the mark changes. The address stays /songforge. Wiring is in SongwriterView.
import type { SaveStatus } from './lazyDraftLogic';

/** The mark an editor's history entry carries in react-router's location.state. */
export const EDITOR_ENTRY_STATE = { songforgeEditor: true } as const;

/** True only for an object carrying exactly the editor mark. */
export function hasEditorEntry(state: unknown): boolean {
  return typeof state === 'object' && state !== null
    && (state as { songforgeEditor?: unknown }).songforgeEditor === true;
}

export type EditorHistoryStep = 'push' | 'pop' | 'clear' | 'request-close' | 'none';

/**
 * `editing` / `marked`: now. `wasEditing` / `wasMarked`: at the previous run.
 * - push: the editor just opened on an unmarked entry.
 * - request-close: the mark went away under an open editor (browser Back).
 * - pop: the editor closed in-app and left its entry behind.
 * - clear: a marked entry with no editor (Forward, reload, return).
 */
export function editorHistoryStep(a: {
  editing: boolean; wasEditing: boolean; marked: boolean; wasMarked: boolean;
}): EditorHistoryStep {
  const { editing, wasEditing, marked, wasMarked } = a;
  if (editing) {
    if (!wasEditing) return marked ? 'none' : 'push';
    return !marked && wasMarked ? 'request-close' : 'none';
  }
  if (wasEditing) return marked ? 'pop' : 'none';
  return marked ? 'clear' : 'none';
}

/** Closing or reloading the tab loses text that is typed but not yet written. */
export function needsLeavePrompt(status: SaveStatus): boolean {
  return status === 'unsaved' || status === 'saving';
}
