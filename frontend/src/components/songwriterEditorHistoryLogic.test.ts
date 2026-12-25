import { describe, it, expect } from 'vitest';
import { editorHistoryStep, hasEditorEntry, needsLeavePrompt, EDITOR_ENTRY_STATE } from './songwriterEditorHistoryLogic';
import type { SaveStatus } from './lazyDraftLogic';

const s = (editing: boolean, wasEditing: boolean, marked: boolean, wasMarked: boolean) =>
  editorHistoryStep({ editing, wasEditing, marked, wasMarked });

describe('songwriterEditorHistoryLogic', () => {
  it('hasEditorEntry reads only the exact mark', () => {
    expect(hasEditorEntry({ songforgeEditor: true })).toBe(true);
    expect(hasEditorEntry(EDITOR_ENTRY_STATE)).toBe(true);
    expect(hasEditorEntry({ songforgeEditor: 'yes' })).toBe(false);
    expect(hasEditorEntry(null)).toBe(false);
    expect(hasEditorEntry(undefined)).toBe(false);
    expect(hasEditorEntry('x')).toBe(false);
  });
  it('opening the editor pushes an entry', () => expect(s(true, false, false, false)).toBe('push'));
  it('opening on an already marked entry does nothing', () => expect(s(true, false, true, true)).toBe('none'));
  it('browser Back from the editor asks it to close', () => expect(s(true, true, false, true)).toBe('request-close'));
  it('an editor still waiting for its push does nothing', () => expect(s(true, true, false, false)).toBe('none'));
  it('an open, marked editor does nothing', () => expect(s(true, true, true, true)).toBe('none'));
  it('an in-app close pops the entry', () => expect(s(false, true, true, true)).toBe('pop'));
  it('a close that followed browser Back does nothing', () => expect(s(false, true, false, false)).toBe('none'));
  it('a marked entry with no editor is cleared', () => expect(s(false, false, true, true)).toBe('clear'));
  it('a marked entry reached by Forward is cleared', () => expect(s(false, false, true, false)).toBe('clear'));
  it('the plain drafts list does nothing', () => expect(s(false, false, false, false)).toBe('none'));

  it('needsLeavePrompt is true only while text is not yet written', () => {
    const every: Record<SaveStatus, boolean> = { none: false, unsaved: true, saving: true, saved: false };
    for (const status of Object.keys(every) as SaveStatus[]) {
      expect(needsLeavePrompt(status), status).toBe(every[status]);
    }
  });
});
