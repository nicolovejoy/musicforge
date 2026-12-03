// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react';
import { GigNote } from './GigNote';
import { AUTOSAVE_DELAY_MS } from './songNoteAutosaveLogic';
import { resolveGigNoteFailure, resetGigNoteFailures } from '@/services/gigNoteFailures';

/**
 * The setlist note editor (#290). Same autosave machinery as SongNote, different
 * storage — so the cases that matter are the ones where "different storage"
 * changes the answer: the setlist-item write target, the book-bound gate, and
 * the page-through hazard, which here is a change of ITEM rather than of song.
 *
 * SetlistContext is MOCKED WITH A FACTORY, not spied. A spy still loads the
 * real module, and SetlistContext reaches `setlistFirestoreService` →
 * `src/firebase`, which calls `initializeApp` at module load and throws
 * `auth/invalid-api-key` wherever there is no `.env` — i.e. on CI, where the
 * whole FILE would fail to load rather than one assertion. Same discipline the
 * viewer specs use.
 */

const hoisted = vi.hoisted(() => ({
  updateItemNotes: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ updateItemNotes: hoisted.updateItemNotes }),
}));

const TARGET = { setlistId: 'sl-1', itemId: 'item-1' };
const OTHER_TARGET = { setlistId: 'sl-1', itemId: 'item-2' };

function mockSetlists() {
  hoisted.updateItemNotes.mockReset();
  hoisted.updateItemNotes.mockResolvedValue(undefined);
  return hoisted.updateItemNotes;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  hoisted.updateItemNotes.mockReset();
  // Refused text is held at module scope so it survives a page-through; a test
  // that leaked it into the next one would be asserting the wrong thing.
  resetGigNoteFailures();
});

describe('GigNote — affordances', () => {
  it('offers an add affordance when the band has no note yet', () => {
    mockSetlists();
    render(<GigNote target={TARGET} note="" canEdit />);
    expect(screen.getByLabelText('Add a setlist note for this song')).toBeTruthy();
  });

  it('renders an existing note and opens the editor on click', () => {
    mockSetlists();
    render(<GigNote target={TARGET} note="skip the second chorus" canEdit />);
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist') as HTMLTextAreaElement;
    expect(box.value).toBe('skip the second chorus');
  });

  it('explains the shared-setlist audience to the owner', () => {
    mockSetlists();
    render(<GigNote target={TARGET} note="" canEdit variant="panel" startEditing />);
    expect(screen.getByText('Saves as you type · everyone this setlist is shared with sees it')).toBeTruthy();
  });
});

describe('GigNote — read-only viewers', () => {
  it('shows an existing note to a reader but offers no way to edit it', () => {
    mockSetlists();
    render(<GigNote target={TARGET} note="book says: two choruses" canEdit={false} />);
    expect(screen.getByText('book says: two choruses')).toBeTruthy();
    expect(screen.queryByLabelText('Edit the setlist note for this song')).toBeNull();
    expect(screen.queryByLabelText('Add a setlist note for this song')).toBeNull();
  });

  it('renders nothing at all when there is no note to read', () => {
    mockSetlists();
    const { container } = render(<GigNote target={TARGET} note="" canEdit={false} />);
    expect(container.textContent).toBe('');
  });

  it('cancels pending autosave on ownership loss and recovers the draft after remount', () => {
    vi.useFakeTimers();
    try {
      const updateItemNotes = mockSetlists();
      const { rerender, unmount } = render(
        <GigNote target={TARGET} note="stored note" canEdit variant="panel" startEditing />
      );
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'typed before transfer' } });
      rerender(<GigNote target={TARGET} note="stored note" canEdit={false} />);
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.getByText('stored note')).toBeTruthy();
      expect(screen.getByText('Your unsaved edit was not saved — you no longer own this setlist.')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
      fireEvent(window, new Event('pagehide'));
      unmount();
      expect(updateItemNotes).not.toHaveBeenCalled();
      expect(resolveGigNoteFailure('sl-1/item-1', 'stored note')).toBe('typed before transfer');

      render(<GigNote target={TARGET} note="stored note" canEdit />);
      fireEvent.click(screen.getByLabelText('Retry saving the setlist note'));
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('typed before transfer');
      expect(updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', 'typed before transfer');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['reject', 'resolve'] as const)(
    'keeps a newer draft held and readers read-only when an in-flight write %ss',
    async (outcome) => {
      vi.useFakeTimers();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        let resolve!: () => void;
        let reject!: (error: Error) => void;
        const updateItemNotes = mockSetlists().mockImplementationOnce(
          () => new Promise<void>((yes, no) => { resolve = yes; reject = no; })
        );
        const { rerender, unmount } = render(
          <GigNote target={TARGET} note="stored note" canEdit variant="panel" startEditing />
        );
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'first draft' } });
        act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'latest unsaved draft' } });
        rerender(<GigNote target={TARGET} note="stored note" canEdit={false} />);
        await act(async () => {
          if (outcome === 'resolve') resolve();
          else reject(new Error('permission-denied'));
        });
        const storedNote = outcome === 'resolve' ? 'first draft' : 'stored note';
        rerender(<GigNote target={TARGET} note={storedNote} canEdit={false} />);
        expect(screen.getByText(storedNote)).toBeTruthy();
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
        unmount();
        expect(updateItemNotes).toHaveBeenCalledTimes(1);
        expect(resolveGigNoteFailure('sl-1/item-1', storedNote)).toBe('latest unsaved draft');

        render(<GigNote target={TARGET} note={storedNote} canEdit />);
        fireEvent.click(screen.getByLabelText('Retry saving the setlist note'));
        expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('latest unsaved draft');
        expect(updateItemNotes).toHaveBeenLastCalledWith('sl-1', 'item-1', 'latest unsaved draft');
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('withholds retry when a closed editor write rejects after ownership loss', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let reject!: (error: Error) => void;
    const updateItemNotes = mockSetlists().mockImplementationOnce(
      () => new Promise<void>((_, no) => { reject = no; })
    );
    const { rerender } = render(<GigNote target={TARGET} note="stored note" canEdit />);
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'unsaved draft' } });
    fireEvent.blur(screen.getByRole('textbox'));
    rerender(<GigNote target={TARGET} note="stored note" canEdit={false} />);
    await act(async () => { reject(new Error('permission-denied')); });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('stored note')).toBeTruthy();
    expect(screen.getByText('Your unsaved edit was not saved — you no longer own this setlist.')).toBeTruthy();
    expect(resolveGigNoteFailure('sl-1/item-1', 'stored note')).toBe('unsaved draft');
    expect(updateItemNotes).toHaveBeenCalledTimes(1);
    rerender(<GigNote target={TARGET} note="stored note" canEdit />);
    fireEvent.click(screen.getByLabelText('Retry saving the setlist note'));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('unsaved draft');
  });
});

describe('GigNote — writes', () => {
  it('does not resurrect an older rejected draft after a newer write succeeds while unmounted', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let rejectFirst!: (error: Error) => void;
      let resolveSecond!: () => void;
      const updateItemNotes = mockSetlists()
        .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectFirst = reject; }))
        .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSecond = resolve; }));
      const { unmount } = render(
        <GigNote target={TARGET} note="stored note" canEdit variant="panel" startEditing />
      );
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'older draft A' } });
      act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'newer draft B' } });
      act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
      expect(updateItemNotes.mock.calls).toEqual([
        ['sl-1', 'item-1', 'older draft A'],
        ['sl-1', 'item-1', 'newer draft B'],
      ]);
      unmount();
      await act(async () => { rejectFirst(new Error('first write rejected')); });
      await act(async () => { resolveSecond(); });

      render(<GigNote target={TARGET} note="newer draft B" canEdit />);
      expect(screen.queryByLabelText('Retry saving the setlist note')).toBeNull();
      expect(resolveGigNoteFailure('sl-1/item-1', 'newer draft B')).toBeUndefined();
      fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
      expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('newer draft B');
      expect(updateItemNotes).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes to the setlist item it was typed under', () => {
    const updateItemNotes = mockSetlists();
    render(<GigNote target={TARGET} note="" canEdit />);
    fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist');
    fireEvent.change(box, { target: { value: 'Eric takes the bridge' } });
    fireEvent.blur(box);
    expect(updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', 'Eric takes the bridge');
  });

  it('an emptied box clears the note with null, not an empty string', () => {
    const updateItemNotes = mockSetlists();
    render(<GigNote target={TARGET} note="gone soon" canEdit />);
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist');
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', null);
  });

  it('a whitespace-only change is not a write at all', () => {
    // This write rewrites the setlist's ENTIRE items array, so a pointless one
    // is a pointless clobber of every other member's concurrent edit.
    const updateItemNotes = mockSetlists();
    render(<GigNote target={TARGET} note="watch the tag" canEdit />);
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist');
    fireEvent.change(box, { target: { value: '  watch the tag  ' } });
    fireEvent.blur(box);
    expect(updateItemNotes).not.toHaveBeenCalled();
  });

  it('Escape closes the editor and saves — it does not abandon', () => {
    const updateItemNotes = mockSetlists();
    render(<GigNote target={TARGET} note="" canEdit />);
    fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist');
    fireEvent.change(box, { target: { value: 'typed then escaped' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', 'typed then escaped');
    expect(screen.queryByLabelText('Setlist note for this song in this setlist')).toBeNull();
  });

  it('debounces rather than writing every keystroke', () => {
    vi.useFakeTimers();
    try {
      const updateItemNotes = mockSetlists();
      render(<GigNote target={TARGET} note="" canEdit variant="panel" startEditing />);
      const box = screen.getByLabelText('Setlist note for this song in this setlist');
      fireEvent.change(box, { target: { value: 'a' } });
      fireEvent.change(box, { target: { value: 'ab' } });
      fireEvent.change(box, { target: { value: 'abc' } });
      expect(updateItemNotes).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
      expect(updateItemNotes).toHaveBeenCalledTimes(1);
      expect(updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', 'abc');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Undo restores what the editor opened with, and writes the restore', async () => {
    // The load-bearing half: by the time Undo is pressed the edit is usually
    // ALREADY STORED (that is what autosave means), so restoring the snapshot
    // has to go out as a write of its own or the band keeps reading the text
    // the editor just took off the screen.
    vi.useFakeTimers();
    try {
      const updateItemNotes = mockSetlists();
      render(<GigNote target={TARGET} note="original" canEdit variant="panel" startEditing />);
      const box = screen.getByLabelText('Setlist note for this song in this setlist');
      fireEvent.change(box, { target: { value: 'original plus more' } });
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS); });
      expect(updateItemNotes).toHaveBeenLastCalledWith('sl-1', 'item-1', 'original plus more');

      fireEvent.click(screen.getByLabelText('Undo changes to the setlist note'));
      expect((screen.getByLabelText('Setlist note for this song in this setlist') as HTMLTextAreaElement).value)
        .toBe('original');
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS); });
      expect(updateItemNotes).toHaveBeenLastCalledWith('sl-1', 'item-1', 'original');
    } finally {
      vi.useRealTimers();
    }
  });

  it('an Undo with nothing yet saved writes nothing at all', () => {
    // The mirror case: the debounce never fired, so the store still holds the
    // snapshot and restoring it is not a change.
    const updateItemNotes = mockSetlists();
    render(<GigNote target={TARGET} note="original" canEdit />);
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist');
    fireEvent.change(box, { target: { value: 'original plus more' } });
    fireEvent.click(screen.getByLabelText('Undo changes to the setlist note'));
    fireEvent.blur(screen.getByLabelText('Setlist note for this song in this setlist'));
    expect(updateItemNotes).not.toHaveBeenCalled();
  });
});

describe('GigNote — the page-through hazard', () => {
  it('resets the editor when the setlist item changes underneath it', () => {
    // Both viewers reuse ONE note surface across a setlist page-through. Without
    // the render-phase reset an open editor holding song A's draft would write
    // it onto song B on the next keystroke.
    mockSetlists();
    const { rerender } = render(<GigNote target={TARGET} note="A's note" canEdit />);
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    fireEvent.change(screen.getByLabelText('Setlist note for this song in this setlist'), {
      target: { value: "A's note, edited" },
    });

    rerender(<GigNote target={OTHER_TARGET} note="B's note" canEdit />);

    // The editor is closed and what is on screen is B's stored note, not A's draft.
    expect(screen.queryByLabelText('Setlist note for this song in this setlist')).toBeNull();
    expect(screen.getByLabelText('Edit the setlist note for this song').textContent).toBe("B's note");
  });

  it("flushes the previous item's pending write to the PREVIOUS item", () => {
    vi.useFakeTimers();
    try {
      const updateItemNotes = mockSetlists();
      const { rerender } = render(
        <GigNote target={TARGET} note="" canEdit variant="panel" startEditing />
      );
      fireEvent.change(screen.getByLabelText('Setlist note for this song in this setlist'), {
        target: { value: 'typed on item 1' },
      });
      // Page through before the debounce fires.
      rerender(<GigNote target={OTHER_TARGET} note="" canEdit variant="panel" startEditing />);
      expect(updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', 'typed on item 1');
      // And nothing at all landed on the item we paged to.
      expect(updateItemNotes).not.toHaveBeenCalledWith('sl-1', 'item-2', 'typed on item 1');
      act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
      expect(updateItemNotes).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a rejection that settles after the reader has paged away', async () => {
    // Otherwise the retry affordance appears on item 2 holding item 1's text,
    // and the retry writes item 1's text over item 2's.
    let reject: ((e: unknown) => void) | undefined;
    mockSetlists().mockImplementation(
      () => new Promise<void>((_, rej) => { reject = rej; })
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { rerender } = render(<GigNote target={TARGET} note="" canEdit />);
    fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
    const box = screen.getByLabelText('Setlist note for this song in this setlist');
    fireEvent.change(box, { target: { value: 'item 1 text' } });
    fireEvent.blur(box);

    rerender(<GigNote target={OTHER_TARGET} note="" canEdit />);
    await act(async () => { reject?.(new Error('permission-denied')); });

    expect(screen.queryByLabelText('Retry saving the setlist note')).toBeNull();
    // The diagnostic is unconditional even though the UI signal is dropped.
    expect(consoleError).toHaveBeenCalled();
  });
});

describe('GigNote — loading', () => {
  it('withholds every affordance until the setlist has answered', () => {
    // The setlist cannot tell "no note" from "not looked yet", and typing into
    // a box seeded from the wrong answer is the silent-overwrite class.
    mockSetlists();
    render(<GigNote target={TARGET} note="" canEdit loading variant="panel" startEditing />);
    expect(screen.queryByLabelText('Setlist note for this song in this setlist')).toBeNull();
    expect(screen.queryByLabelText('Add a setlist note for this song')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('re-seeds the editor from the real note once loading clears', () => {
    mockSetlists();
    const { rerender } = render(
      <GigNote target={TARGET} note="" canEdit loading variant="panel" startEditing />
    );
    rerender(<GigNote target={TARGET} note="the real note" canEdit variant="panel" startEditing />);
    expect((screen.getByLabelText('Setlist note for this song in this setlist') as HTMLTextAreaElement).value)
      .toBe('the real note');
  });
});
