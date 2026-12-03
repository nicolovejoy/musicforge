import { describe, it, expect, afterEach } from 'vitest';
import contract from '../../../tests/fixtures/gig-notes-contract.json';
import {
  clearGigNoteFailure,
  holdGigNoteFailure,
  pruneGigNoteFailure,
  resetGigNoteFailures,
  resolveGigNoteFailure,
} from './gigNoteFailures';

/**
 * Holding refused text across a page-through (#290 review 8) opened a second
 * hole, and this pins the fix for it: a band note is SHARED, so "a bandmate
 * wrote while your write sat refused" is an ordinary case. Without an expiry
 * the hold masks their note for the whole session and Retry writes the refused
 * text straight over it.
 *
 * Driven from the shared fixture — `MusicForgeTests/GigNoteAutosaveTests`
 * asserts the same rows against `AutosaveQueue`'s per-target failure map, which
 * carries the identical baseline.
 */

interface SupersessionCase {
  name: string;
  baseline: string;
  refusedText: string;
  storedNow: string;
  expectedHeldText: string | null;
}

afterEach(resetGigNoteFailures);

const KEY = 'sl-1/item-1';

describe('gig note failure supersession (contract)', () => {
  const cases = contract.failureSupersession as SupersessionCase[];

  it('the fixture section is populated', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$name', ({ baseline, refusedText, storedNow, expectedHeldText }) => {
    holdGigNoteFailure(KEY, refusedText, baseline);
    expect(resolveGigNoteFailure(KEY, storedNow) ?? null).toBe(expectedHeldText);
  });

  it.each(cases)('pruning agrees with resolution: $name', ({ baseline, refusedText, storedNow, expectedHeldText }) => {
    // `resolve` is pure so it can run during render; `prune` is what actually
    // deletes. They must never disagree, or a hold reported absent would come
    // back the moment the stored note flipped back.
    holdGigNoteFailure(KEY, refusedText, baseline);
    pruneGigNoteFailure(KEY, storedNow);
    expect(resolveGigNoteFailure(KEY, baseline) ?? null).toBe(
      expectedHeldText === null ? null : refusedText
    );
  });
});

describe('gig note failure store', () => {
  it('holds nothing until something is refused', () => {
    expect(resolveGigNoteFailure(KEY, '')).toBeUndefined();
  });

  it('keys per target, so two items never share a hold', () => {
    holdGigNoteFailure('sl-1/item-1', 'one', '');
    expect(resolveGigNoteFailure('sl-1/item-2', '')).toBeUndefined();
  });

  it('the same song in two setlists is two holds', () => {
    holdGigNoteFailure('sl-1/item-A', 'friday', '');
    holdGigNoteFailure('sl-2/item-A', 'saturday', '');
    expect(resolveGigNoteFailure('sl-1/item-A', '')).toBe('friday');
    expect(resolveGigNoteFailure('sl-2/item-A', '')).toBe('saturday');
  });

  it('a landed write clears the hold', () => {
    holdGigNoteFailure(KEY, 'refused', '');
    clearGigNoteFailure(KEY);
    expect(resolveGigNoteFailure(KEY, '')).toBeUndefined();
  });

  it('a later refusal replaces an earlier one rather than stacking', () => {
    holdGigNoteFailure(KEY, 'first', '');
    holdGigNoteFailure(KEY, 'second', '');
    expect(resolveGigNoteFailure(KEY, '')).toBe('second');
  });
});
