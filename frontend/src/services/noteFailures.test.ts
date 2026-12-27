import { describe, it, expect, afterEach, vi } from 'vitest';
import contract from '../../../tests/fixtures/gig-notes-contract.json';
import {
  clearNoteFailure,
  getNoteFailureVersion,
  hasHeldFailure,
  hasNoteFailure,
  heldFailureText,
  holdNoteFailure,
  noteFailureKey,
  pruneNoteFailure,
  resetNoteFailures,
  resolveNoteFailure,
  subscribeNoteFailures,
  type HeldNoteFailure,
  type NoteFailureQuery,
} from './noteFailures';

/**
 * Decision N3: chrome that outlives the editor — the PDF badge, the toolbar note
 * icon, a setlist row's note button — has to be able to ask "is this song
 * holding text the store refused". These are that predicate's rules.
 *
 * The contract rows are driven from the SAME fixture section
 * `NoteFailureLedgerTests` of the retired iOS app read, because both apps drew
 * the same mark and a silent disagreement about WHEN would have been a warning that
 * appears on the iPad and not the laptop for the same unsaved note.
 */

interface WarningCase {
  name: string;
  holds: { key: string; text: string; baseline: string }[];
  queries: { key: string; stored: string | null }[];
  expectedWarns: boolean;
}

const asQueries = (rows: WarningCase['queries']): NoteFailureQuery[] =>
  rows.map(({ key, stored }) => (stored === null ? { key } : { key, stored }));

afterEach(resetNoteFailures);

describe('held-failure warning (contract)', () => {
  const cases = contract.heldFailureWarning as WarningCase[];

  it('the fixture section is populated', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$name', ({ holds, queries, expectedWarns }) => {
    for (const h of holds) holdNoteFailure(h.key, h.text, h.baseline);
    expect(hasNoteFailure(asQueries(queries))).toBe(expectedWarns);
  });

  it.each(cases)('the pure form agrees: $name', ({ holds, queries, expectedWarns }) => {
    // The registry is the pure function plus a Map. Asserting both against the
    // same rows is what keeps a future caller that passes its own map (a test
    // harness, a future per-viewer scope) from getting different answers.
    const map = new Map<string, HeldNoteFailure>(
      holds.map((h) => [h.key, { text: h.text, baseline: h.baseline }])
    );
    expect(hasHeldFailure(map, asQueries(queries))).toBe(expectedWarns);
  });
});

describe('note failure key space', () => {
  it('namespaces the two tiers so a doc ID cannot collide with a setlist item', () => {
    expect(noteFailureKey('mine', 'sl-1/item-1')).not.toBe(noteFailureKey('band', 'sl-1/item-1'));
  });

  it('a private hold does not answer for the band tier on the same string', () => {
    holdNoteFailure(noteFailureKey('mine', 'x'), 'mine', '');
    expect(resolveNoteFailure(noteFailureKey('band', 'x'), '')).toBeUndefined();
  });
});

describe('note failure registry', () => {
  it('holds nothing until something is refused', () => {
    expect(hasNoteFailure([{ key: 'mine:song-1', stored: '' }])).toBe(false);
  });

  it('a landed write clears the warning', () => {
    holdNoteFailure('mine:song-1', 'capo 3', '');
    clearNoteFailure('mine:song-1');
    expect(hasNoteFailure([{ key: 'mine:song-1', stored: '' }])).toBe(false);
  });

  it('a superseded hold is reported absent by resolve but only deleted by prune', () => {
    holdNoteFailure('mine:song-1', 'capo 3', 'capo 2');
    expect(resolveNoteFailure('mine:song-1', 'capo 4')).toBeUndefined();
    // Still there: resolve is pure so it can run during render.
    expect(resolveNoteFailure('mine:song-1', 'capo 2')).toBe('capo 3');
    pruneNoteFailure('mine:song-1', 'capo 4');
    expect(resolveNoteFailure('mine:song-1', 'capo 2')).toBeUndefined();
  });

  it('notifies subscribers on hold, prune and clear — the icon has to repaint', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeNoteFailures(listener);

    holdNoteFailure('mine:song-1', 'capo 3', '');
    expect(listener).toHaveBeenCalledTimes(1);

    pruneNoteFailure('mine:song-1', 'something else entirely');
    expect(listener).toHaveBeenCalledTimes(2);

    holdNoteFailure('mine:song-1', 'capo 3', '');
    clearNoteFailure('mine:song-1');
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
    holdNoteFailure('mine:song-1', 'capo 3', '');
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('does not churn the version when nothing actually changed', () => {
    // `useSyncExternalStore` re-renders every subscriber on a version bump, and
    // both of these run on paths that fire per keystroke and per snapshot.
    const before = getNoteFailureVersion();
    clearNoteFailure('mine:never-held');
    holdNoteFailure('mine:song-1', 'capo 3', 'capo 2');
    const afterHold = getNoteFailureVersion();
    pruneNoteFailure('mine:song-1', 'capo 2'); // baseline matches — nothing to prune
    expect(getNoteFailureVersion()).toBe(afterHold);
    expect(afterHold).toBe(before + 1);
  });
});

describe('heldFailureText', () => {
  const map = new Map<string, HeldNoteFailure>([
    ['mine:song-1', { text: 'capo 3', baseline: 'capo 2' }],
  ]);

  it('an unknown key holds nothing', () => {
    expect(heldFailureText(map, 'mine:song-9', '')).toBeUndefined();
  });

  it('an undefined stored value means "cannot say", never "superseded"', () => {
    expect(heldFailureText(map, 'mine:song-1', undefined)).toBe('capo 3');
  });
});
