import { describe, it, expect } from 'vitest';
import {
  setlistNoteAvailable,
  setlistNoteLabel,
  setlistNoteResetKey,
  setlistNoteState,
  setlistNoteWarningQueries,
} from './setlistNoteLogic';
import { gigNoteFailureKey } from '@/services/gigNoteFailures';

/**
 * #742: the "Setlist note" control's decisions, shared by the PDF viewer and
 * the paged BarStock viewer. Pinned here so the two viewers cannot drift: the
 * reader gate (#603), the three icon states (#296), the label
 * (the warning is appended, never a different affordance) and the warning
 * query (owner only).
 */

const TARGET = { setlistId: 'sl-1', itemId: 'item-1' };

describe('setlistNoteState', () => {
  it('is unknown while the setlist has not answered, whatever hasNote says', () => {
    expect(setlistNoteState(true, false)).toBe('unknown');
    expect(setlistNoteState(true, true)).toBe('unknown');
  });
  it('is has / none once it has', () => {
    expect(setlistNoteState(false, true)).toBe('has');
    expect(setlistNoteState(false, false)).toBe('none');
  });
});

describe('setlistNoteAvailable (#603 reader gate)', () => {
  it('needs a target: catalog browse has none, so no control', () => {
    expect(setlistNoteAvailable({ target: null, canEdit: true, hasNote: true })).toBe(false);
  });
  it('the owner always gets the control, note or not', () => {
    expect(setlistNoteAvailable({ target: TARGET, canEdit: true, hasNote: false })).toBe(true);
  });
  it('a reader gets it only when a note exists', () => {
    expect(setlistNoteAvailable({ target: TARGET, canEdit: false, hasNote: true })).toBe(true);
    expect(setlistNoteAvailable({ target: TARGET, canEdit: false, hasNote: false })).toBe(false);
  });
});

describe('setlistNoteLabel', () => {
  it('says loading, has, or add', () => {
    expect(setlistNoteLabel('unknown', false)).toBe('Notes about this song — loading');
    expect(setlistNoteLabel('has', false)).toBe('Notes about this song');
    expect(setlistNoteLabel('none', false)).toBe('Add a note about this song');
  });
  it('appends "not saved" when the store refused text (N3); the affordance is unchanged', () => {
    expect(setlistNoteLabel('has', true)).toBe('Notes about this song — not saved');
    expect(setlistNoteLabel('none', true)).toBe('Add a note about this song — not saved');
  });
});

describe('setlistNoteWarningQueries', () => {
  it('asks about the band tier for this item, against the stored note, for the owner', () => {
    expect(setlistNoteWarningQueries({ target: TARGET, canEdit: true, note: 'stored', hasNote: true, loading: false }))
      .toEqual([{ key: gigNoteFailureKey('sl-1/item-1'), stored: 'stored' }]);
  });
  it('asks nothing for a reader or outside a setlist — their chrome never warns', () => {
    expect(setlistNoteWarningQueries({ target: TARGET, canEdit: false, note: 'stored', hasNote: true, loading: false })).toEqual([]);
    expect(setlistNoteWarningQueries({ target: null, canEdit: true, note: '', hasNote: false, loading: false })).toEqual([]);
  });
});

describe('setlistNoteResetKey', () => {
  it('changes when either the id or the title changes, and only then', () => {
    expect(setlistNoteResetKey('s1', 'All of Me')).toBe(setlistNoteResetKey('s1', 'All of Me'));
    expect(setlistNoteResetKey('s1', 'All of Me')).not.toBe(setlistNoteResetKey('s2', 'All of Me'));
    expect(setlistNoteResetKey('s1', 'All of Me')).not.toBe(setlistNoteResetKey('s1', 'All of You'));
    expect(setlistNoteResetKey(null, 'All of Me')).not.toBe(setlistNoteResetKey('All of Me', undefined));
  });
});
