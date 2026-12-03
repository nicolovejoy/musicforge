// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react';
import { GigNote } from './GigNote';
import { AUTOSAVE_DELAY_MS } from './songNoteAutosaveLogic';
import { resolveGigNoteFailure, resetGigNoteFailures } from '@/services/gigNoteFailures';
import contract from '../../../tests/fixtures/gig-notes-contract.json';

/**
 * The three hazard classes from tests/fixtures/gig-notes-contract.json,
 * driven against the REAL component — and driven from the same fixture the iOS
 * suite reads, so the two platforms are asserting the same sentences.
 *
 * These are the classes that got #288 sent back twice: a write landing on the
 * wrong item after a page-through, a settlement surfacing on a song the reader
 * has left, and an editor carrying the previous song's draft into the next one.
 * The vocabulary sections of the fixture pin what words mean; this pins what
 * the editor does when time and identity interact.
 */

const hoisted = vi.hoisted(() => ({ updateItemNotes: vi.fn() }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ updateItemNotes: hoisted.updateItemNotes }),
}));

interface TargetRef { setlistId: string; itemId: string }
interface HazardCase {
  name: string;
  typedOn: TargetRef;
  text: string;
  pageAt: 'beforeFlush' | 'beforeSettle';
  pagedTo: TargetRef;
  pagedToStoredNote?: string;
  settle: 'ok' | 'reject';
  /** 'swap' = the item change itself must have caused the write, not a timer. */
  writeCausedBy: 'swap' | 'debounce';
  expectedWrites: Array<{ target: string; text: string }>;
  expectedHeldText: Record<string, string | null>;
  expectedRetryOnReturn: boolean;
  expectedDraftOnPagedTo: string;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  hoisted.updateItemNotes.mockReset();
  resetGigNoteFailures();
});

const EDITOR = 'Setlist note for this song in this setlist';
const RETRY = 'Retry saving the setlist note';

describe('GigNote hazards (contract-driven)', () => {
  const cases = contract.hazards as unknown as HazardCase[];

  it('the fixture section is populated', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)('$name', async (c) => {
    vi.useFakeTimers();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // A settlement we control, so "paged away while in flight" is a real
      // ordering rather than a hope about timers.
      let settle: (() => void) | undefined;
      let refuse: ((e: unknown) => void) | undefined;
      hoisted.updateItemNotes.mockImplementation(
        () => new Promise<void>((resolve, reject) => { settle = resolve; refuse = reject; })
      );

      const { rerender } = render(
        <GigNote target={c.typedOn} note="" canEdit variant="panel" startEditing />
      );
      fireEvent.change(screen.getByLabelText(EDITOR), { target: { value: c.text } });

      if (c.pageAt === 'beforeSettle') {
        // Let the debounce fire so the write is genuinely in flight...
        await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS); });
      }

      // ...then page to the next setlist item.
      rerender(
        <GigNote
          target={c.pagedTo}
          note={c.pagedToStoredNote ?? ''}
          canEdit
          variant="panel"
          startEditing
        />
      );

      // TEETH. For a swap-caused write the assertion has to land BEFORE any
      // clock moves, or the test cannot tell "the swap flushed it" from "the
      // debounce came due anyway" — and deleting the flush-on-swap layout
      // effect outright would still pass. Nothing here has advanced a timer
      // since the keystroke, so a write present now was caused by the swap.
      if (c.writeCausedBy === 'swap') {
        expect(hoisted.updateItemNotes.mock.calls.map(([sl, it, n]) => ({
          target: `${sl}/${it}`,
          text: n ?? '',
        }))).toEqual(c.expectedWrites);
      }

      await act(async () => {
        if (c.settle === 'ok') settle?.(); else refuse?.(new Error('permission-denied'));
        await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
      });

      // Which target each write landed on — the wrong-item write in its
      // primary form.
      const writes = hoisted.updateItemNotes.mock.calls.map(([setlistId, itemId, notes]) => ({
        target: `${setlistId}/${itemId}`,
        text: notes ?? '',
      }));
      expect(writes).toEqual(c.expectedWrites);

      // What the surface shows for the item we paged TO. Never the previous
      // item's draft. The reset closes the editor as well as reseeding it —
      // `startEditing` is a mount-time prop — so the collapsed affordance is
      // checked first, then the editor is reopened and its box inspected.
      if (c.expectedDraftOnPagedTo === '') {
        expect(screen.getByLabelText('Add a setlist note for this song')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
      } else {
        const read = screen.getByLabelText('Edit the setlist note for this song');
        expect(read.textContent).toBe(c.expectedDraftOnPagedTo);
        fireEvent.click(read);
      }
      expect((screen.getByLabelText(EDITOR) as HTMLTextAreaElement).value)
        .toBe(c.expectedDraftOnPagedTo);

      // Refused text is held per target and outlives the component's state.
      // Resolved against the stored note it was written over — a hold whose
      // world has moved on reads as absent.
      for (const [key, expected] of Object.entries(c.expectedHeldText)) {
        expect(resolveGigNoteFailure(key, '') ?? null).toBe(expected);
      }

      // A settlement for a song the reader has left is never surfaced there.
      expect(screen.queryByLabelText(RETRY)).toBeNull();

      // Paging BACK restores what was refused, with the retry affordance.
      rerender(<GigNote target={c.typedOn} note="" canEdit variant="panel" startEditing />);
      if (c.expectedRetryOnReturn) {
        // The retry affordance, not an editor — the reset closed that. Tapping
        // it must reopen holding what the store REFUSED, not the stored value
        // the failed write was trying to replace.
        expect(screen.getByLabelText(RETRY)).toBeTruthy();
        fireEvent.click(screen.getByLabelText(RETRY));
        expect((screen.getByLabelText(EDITOR) as HTMLTextAreaElement).value).toBe(c.text);
      } else {
        expect(screen.queryByLabelText(RETRY)).toBeNull();
      }
    } finally {
      vi.useRealTimers();
      consoleError.mockRestore();
    }
  });
});

describe('GigNote — a refused write survives a page-through (#290 review 8)', () => {
  it('restores the text and the retry affordance when the reader pages back', async () => {
    // The reviewer's exact repro. Before the per-target failure store this text
    // lived only in component state, and the render-phase reset — the guard
    // that stops the previous song's draft leaking onto the next one — was what
    // destroyed it. No error, no retry, sentence gone.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let refuse: ((e: unknown) => void) | undefined;
      hoisted.updateItemNotes.mockImplementation(
        () => new Promise<void>((_, reject) => { refuse = reject; })
      );

      const one = { setlistId: 'sl-1', itemId: 'item-1' };
      const two = { setlistId: 'sl-1', itemId: 'item-2' };

      const { rerender } = render(<GigNote target={one} note="" canEdit />);
      fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
      const box = screen.getByLabelText(EDITOR);
      fireEvent.change(box, { target: { value: 'Eric takes the bridge' } });
      fireEvent.blur(box);
      await act(async () => { refuse?.(new Error('permission-denied')); });

      rerender(<GigNote target={two} note="" canEdit />);
      expect(screen.queryByLabelText(RETRY)).toBeNull();

      rerender(<GigNote target={one} note="" canEdit />);
      expect(screen.getByLabelText(RETRY)).toBeTruthy();
      fireEvent.click(screen.getByLabelText(RETRY));
      expect((screen.getByLabelText(EDITOR) as HTMLTextAreaElement).value)
        .toBe('Eric takes the bridge');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('newer typing supersedes a held failure', async () => {
    // Mirrors AutosaveQueue.schedule on iOS: retrying the old text over what
    // the reader has since written would be the loss.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let refuse: ((e: unknown) => void) | undefined;
      hoisted.updateItemNotes.mockImplementation(
        () => new Promise<void>((_, reject) => { refuse = reject; })
      );
      const one = { setlistId: 'sl-1', itemId: 'item-1' };
      render(<GigNote target={one} note="" canEdit variant="panel" startEditing />);
      fireEvent.change(screen.getByLabelText(EDITOR), { target: { value: 'old' } });
      fireEvent.blur(screen.getByLabelText(EDITOR));
      await act(async () => { refuse?.(new Error('nope')); });
      expect(resolveGigNoteFailure('sl-1/item-1', '')).toBe('old');

      fireEvent.change(screen.getByLabelText(EDITOR), { target: { value: 'newer' } });
      expect(resolveGigNoteFailure('sl-1/item-1', '')).toBeUndefined();
    } finally {
      consoleError.mockRestore();
    }
  });
});
