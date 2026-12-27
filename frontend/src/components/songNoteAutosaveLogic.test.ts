import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AUTOSAVE_DELAY_MS,
  createAutosaveScheduler,
  isEditorDirty,
  type PendingWrite,
} from './songNoteAutosaveLogic';
import contract from '../../../tests/fixtures/song-annotations-contract.json';

/** A schedule key shaped like the component's: whatever identity a write needs. */
type Key = { docId: string };

function harness(seed = '') {
  const fired: PendingWrite<Key>[] = [];
  const scheduler = createAutosaveScheduler<Key>({
    seed,
    keyId: (k) => k.docId,
    onFire: (p) => fired.push(p),
  });
  return { scheduler, fired };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the debounce window is cross-platform', () => {
  it('matches the shared contract fixture', () => {
    // Two devices editing the same song race two debounces against one
    // document, so the window is part of the wire contract (the retired iOS suite asserted the
    // same field in SongAnnotationsContractTests.swift).
    expect(AUTOSAVE_DELAY_MS).toBe(contract.autosaveDebounceMs);
  });
});

describe('createAutosaveScheduler — the debounce', () => {
  it('fires one write a beat after typing stops', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('c', { docId: 'a' });
    scheduler.schedule('ca', { docId: 'a' });
    scheduler.schedule('cap', { docId: 'a' });
    expect(fired).toEqual([]);

    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(fired).toEqual([{ text: 'cap', key: { docId: 'a' } }]);
  });

  it('restarts the timer on every keystroke rather than firing mid-word', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('c', { docId: 'a' });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    scheduler.schedule('ca', { docId: 'a' });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired.map((p) => p.text)).toEqual(['ca']);
  });

  it('leaves nothing pending after it fires', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('x', { docId: 'a' });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(scheduler.flush()).toBeNull();
    expect(fired).toHaveLength(1);
  });
});

describe('createAutosaveScheduler — identity is captured at SCHEDULE time (hazard 1)', () => {
  it('fires against the key the keystroke happened under, not a later one', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('note for A', { docId: 'A' });
    // The song changes; the pending write is flushed by the caller.
    const flushed = scheduler.flush();
    expect(flushed).toEqual({ text: 'note for A', key: { docId: 'A' } });
    // MUTATION GUARD: read the key at fire time instead of storing the one
    // handed in, and this is 'B' — the wrong song's document.
    expect(fired).toEqual([{ text: 'note for A', key: { docId: 'A' } }]);
  });

  it('flush is immediate — it does not wait out the debounce', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('half a thought', { docId: 'A' });
    scheduler.flush();
    expect(fired.map((p) => p.text)).toEqual(['half a thought']);
    // And the timer that was already ticking must not fire a second write.
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(fired).toHaveLength(1);
  });

  it('flush with nothing pending is a no-op, not an empty write', () => {
    const { scheduler, fired } = harness('capo 3');
    expect(scheduler.flush()).toBeNull();
    expect(fired).toEqual([]);
  });

  it('sends the pending write before accepting a keystroke under a different key', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('note for A', { docId: 'A' });
    // The caller is supposed to flush on a song change; this is what happens if
    // it ever stops doing so. MUTATION GUARD: replace the pending write
    // silently (drop the keyChanged branch) and A's edit is [] — gone.
    scheduler.schedule('note for B', { docId: 'B' });
    expect(fired).toEqual([{ text: 'note for A', key: { docId: 'A' } }]);

    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(fired).toEqual([
      { text: 'note for A', key: { docId: 'A' } },
      { text: 'note for B', key: { docId: 'B' } },
    ]);
  });

  it('does not suppress the new key\'s text just because the old key ended there', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('capo 3', { docId: 'A' });
    // Same text, different song: a real write, not a repeat.
    scheduler.schedule('capo 3', { docId: 'B' });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(fired.map((p) => p.key.docId)).toEqual(['A', 'B']);
  });
});

describe('createAutosaveScheduler — seed-write suppression (hazard 2)', () => {
  it('never schedules the value it was seeded with', () => {
    const { scheduler, fired } = harness('capo 3');
    expect(scheduler.schedule('capo 3', { docId: 'A' })).toBe(false);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    // MUTATION GUARD: drop the equality check and opening an editor queues a
    // write of the seeded text, which a snapshot landing mid-debounce turns
    // into a clobber of the newer remote note.
    expect(fired).toEqual([]);
  });

  it('re-seeding moves the suppressed value — a later snapshot does not re-arm the old one', () => {
    const { scheduler, fired } = harness('');
    scheduler.seed('capo 3'); // the first snapshot landed under an untouched editor
    expect(scheduler.schedule('capo 3', { docId: 'A' })).toBe(false);
    expect(scheduler.schedule('', { docId: 'A' })).toBe(true); // clearing is a real edit
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(fired.map((p) => p.text)).toEqual(['']);
  });

  it('suppression is against the LAST value handed over, not the original seed', () => {
    const { scheduler, fired } = harness('capo 3');
    scheduler.schedule('capo 3, watch the tag', { docId: 'A' });
    // Undo restores exactly the seed. It must still write — the store now holds
    // the edited text, so "equal to the seed" is not "equal to what is stored".
    expect(scheduler.schedule('capo 3', { docId: 'A' })).toBe(true);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    // MUTATION GUARD: compare against the original seed instead of the last
    // value and Undo writes nothing, leaving the edit permanent.
    expect(fired.map((p) => p.text)).toEqual(['capo 3']);
  });

  it('an ack landing between keystrokes cannot leave a stale write armed', () => {
    // The reviewer's reproduced data-loss sequence. `seed()` moves the
    // suppression baseline BACKWARDS when a write acks, so comparing against it
    // while a newer write is queued suppresses the very keystroke that was
    // meant to supersede the queued one.
    const { scheduler, fired } = harness('');
    scheduler.schedule('a', { docId: 'A' });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); // write("a") goes out
    scheduler.schedule('ab', { docId: 'A' }); // typed "b" while it is in flight
    scheduler.seed('a'); // write("a") acks: baseline moves back to "a"

    // The user deletes the "b" they just typed.
    // MUTATION GUARD: suppress against `lastValue` instead of the pending text
    // and this returns false, the queued {ab} survives, and the deleted
    // character is written to the store behind the user's back.
    expect(scheduler.schedule('a', { docId: 'A' })).toBe(true);

    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(fired.map((p) => p.text)).toEqual(['a', 'a']);
  });

  it('a repeated identical keystroke value does not re-arm the timer', () => {
    const { scheduler, fired } = harness('');
    scheduler.schedule('x', { docId: 'A' });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    expect(scheduler.schedule('x', { docId: 'A' })).toBe(false);
    vi.advanceTimersByTime(1);
    expect(fired.map((p) => p.text)).toEqual(['x']);
  });
});

describe('isEditorDirty — the successor to the hand-maintained dirty flag (hazard 3)', () => {
  /**
   * "Dirty" under autosave means exactly one thing: the editor holds text the
   * store has not confirmed. It is DERIVED, so the `!editing ⇒ !dirty`
   * invariant that used to be hand-maintained at three call sites cannot be
   * broken by forgetting a reset.
   */
  it('is false whenever the editor is closed, whatever the two strings are', () => {
    const values = ['', 'capo 3', 'capo 3, watch the tag', '  '];
    const violations: string[] = [];
    for (const draft of values) {
      for (const persisted of values) {
        if (isEditorDirty(false, draft, persisted)) violations.push(`${draft}|${persisted}`);
      }
    }
    // MUTATION GUARD: drop the `editing &&` term and every unequal pair here
    // reports dirty with no editor open — which blocks the re-seed that keeps a
    // closed surface in step with the store.
    expect(violations).toEqual([]);
  });

  it('is true only while the open draft differs from the last confirmed value', () => {
    expect(isEditorDirty(true, 'capo 3, watch the tag', 'capo 3')).toBe(true);
    expect(isEditorDirty(true, 'capo 3', 'capo 3')).toBe(false);
    // The untouched popover: seeded '' while the store was still loading, and
    // the snapshot then answers 'capo 3'. Not dirty — nothing was typed — so
    // the re-seed is allowed and the editor shows the real note.
    expect(isEditorDirty(true, '', '')).toBe(false);
  });

  it('an autosaved edit stops being dirty once the write is confirmed', () => {
    expect(isEditorDirty(true, 'capo 3, watch the tag', 'capo 3')).toBe(true);
    expect(isEditorDirty(true, 'capo 3, watch the tag', 'capo 3, watch the tag')).toBe(false);
  });
});
