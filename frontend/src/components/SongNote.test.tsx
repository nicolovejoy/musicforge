// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react';
import { SongNote } from './SongNote';
import { AUTOSAVE_DELAY_MS } from './songNoteAutosaveLogic';
import * as annotationsContext from '@/contexts/SongAnnotationsContext';
import type { SongAnnotation, SongRef } from '@/services/songAnnotationsLogic';
import { resetNoteFailures } from '@/services/noteFailures';

// This spec spies on the real SongAnnotationsContext and needs no Firebase
// stubs: the context module carries no Firestore edge — the provider that does
// lives in SongAnnotationsProvider.tsx. songAnnotationsModuleGraph.test.ts
// holds that line, and this spec's mere existence without mocks is the second
// witness (there is no .env on CI, and one such edge would fail the file load).

function mockStore(note: string) {
  const setNote = vi.fn(async () => {});
  vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
    annotations: {} as Record<string, SongAnnotation>,
    loading: false,
    unavailable: false,
    stale: false,
    getNote: () => note,
    setNote,
  });
  return setNote;
}

const song = { songID: 'sid', title: 'St. Thomas' };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // Refused text is held at module scope so it survives the popover closing and
  // a page-through (N3, songNoteFailures.ts). A test that leaked it into the
  // next one would be asserting against another test's rejection — the band
  // tier's specs have needed this since #290.
  resetNoteFailures();
});

describe('SongNote', () => {
  it('offers an add affordance when the user has no note', () => {
    mockStore('');
    render(<SongNote song={song} />);
    expect(screen.getByLabelText('Add my note about this song')).toBeTruthy();
  });

  it('renders an existing note and opens the editor on click', () => {
    mockStore('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe('capo 3');
  });

  it('commits the edited text on blur', () => {
    const setNote = mockStore('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    const box = screen.getByLabelText('My note about this song');
    fireEvent.change(box, { target: { value: 'capo 3, watch the tag' } });
    fireEvent.blur(box);
    expect(setNote).toHaveBeenCalledWith(song, 'capo 3, watch the tag');
  });

  it('Escape closes the editor and saves — it no longer abandons', () => {
    // Deliberate change of meaning under autosave (#288): by the time Escape is
    // pressed most of what is on screen is already in the store, so discarding
    // only the unflushed tail would be incoherent. Undo is the way back.
    const setNote = mockStore('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    const box = screen.getByLabelText('My note about this song');
    fireEvent.change(box, { target: { value: 'typed then escaped' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(setNote).toHaveBeenCalledWith(song, 'typed then escaped');
    expect(screen.queryByLabelText('My note about this song')).toBeNull();
  });

  it('panel variant opens straight into the editor', () => {
    mockStore('');
    render(<SongNote song={song} variant="panel" startEditing />);
    expect(screen.getByLabelText('My note about this song')).toBeTruthy();
  });

  it('the panel closes on Escape', () => {
    mockStore('');
    const onDismiss = vi.fn();
    render(<SongNote song={song} variant="panel" startEditing onDismiss={onDismiss} />);
    fireEvent.keyDown(screen.getByLabelText('My note about this song'), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalled();
  });

  it('the panel does NOT close on blur — saving is not leaving', () => {
    mockStore('');
    const onDismiss = vi.fn();
    render(<SongNote song={song} variant="panel" startEditing onDismiss={onDismiss} />);
    fireEvent.blur(screen.getByLabelText('My note about this song'));
    // MUTATION GUARD: close the popover on blur (the pre-autosave behaviour)
    // and clicking anywhere inside it — the Undo button included — tears the
    // editor down mid-edit.
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByLabelText('My note about this song')).toBeTruthy();
  });

  it('renders with no provider mounted (default no-op store)', () => {
    vi.restoreAllMocks();
    render(<SongNote song={song} />);
    expect(screen.getByLabelText('Add my note about this song')).toBeTruthy();
  });
});

describe('SongNote — paging to another song (review finding)', () => {
  /**
   * Both viewers reuse ONE SongNote across a setlist page-through: the PDF
   * viewer is unkeyed and the reducer preserves `state.viewer` across a song
   * change. Before the guard, an editor left open kept the PREVIOUS song's
   * draft and committed it against the NEW song — silent corruption of a note
   * the user never opened.
   */
  function storeFor(notes: Record<string, string>) {
    // Typed via the generic rather than named params: the assertions below
    // read mock.calls, and declared-but-unused params trip no-unused-vars.
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: (ref) => notes[ref.songID || ref.title] ?? '',
      setNote,
    });
    return setNote;
  }

  it('closes the editor and re-seeds when the song changes underneath it', () => {
    storeFor({ a: 'note for A', b: 'note for B' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'half-typed thought about A' },
    });

    rerender(<SongNote song={{ songID: 'b', title: 'B' }} />);

    // Editor is closed and what is shown belongs to B, not the abandoned draft.
    expect(screen.queryByLabelText('My note about this song')).toBeNull();
    expect(screen.getByLabelText('Edit my note about this song').textContent).toBe('note for B');
  });

  it('never writes the previous song\'s draft onto the new song', () => {
    const setNote = storeFor({ a: 'note for A', b: 'note for B' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'half-typed thought about A' },
    });
    rerender(<SongNote song={{ songID: 'b', title: 'B' }} />);

    // The commit path is blur, so drive it: in the fixed build the editor is
    // already gone and nothing fires; without the guard the textarea survives
    // and its blur commits A's text against B.
    const stillOpen = screen.queryByLabelText('My note about this song');
    if (stillOpen) fireEvent.blur(stillOpen);

    // MUTATION GUARD: drop the songKey effect and this fires with song B and A's text.
    expect(setNote.mock.calls.filter(([ref]) => ref.songID === 'b')).toEqual([]);
  });

  it('keys the reset on the storage doc ID, not the title (a retitle is the same note)', () => {
    storeFor({ a: 'note for A' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'Old Title' }} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'still typing' } });

    // Same song, renamed in the catalog mid-session: the editor must survive.
    rerender(<SongNote song={{ songID: 'a', title: 'New Title' }} />);
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe('still typing');
  });
});

describe('SongNote — the cold-start loading window (#288 follow-up)', () => {
  /**
   * Until the annotations subscription's first snapshot lands, `getNote`
   * returns '' for every song — indistinguishable from "no note". Offering the
   * "Add my note" affordance there is how a real note gets silently
   * overwritten: the editor opens seeded with '', and the blur commits it.
   */
  function loadingStore(note: string, loading: boolean) {
    const setNote = vi.fn(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  it('shows a neutral placeholder instead of the add affordance while loading', () => {
    loadingStore('', true);
    render(<SongNote song={song} />);
    // MUTATION GUARD: drop the loading branch and "Add my note" is back.
    expect(screen.queryByLabelText('Add my note about this song')).toBeNull();
    expect(screen.getByText('Loading your note…')).toBeTruthy();
  });

  it('the placeholder is not interactive — there is no button and no editor to type into', () => {
    loadingStore('', true);
    const { container } = render(<SongNote song={song} />);
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('the panel variant cannot open an editor while loading, startEditing or not', () => {
    loadingStore('', true);
    render(<SongNote song={song} variant="panel" startEditing />);
    expect(screen.queryByLabelText('My note about this song')).toBeNull();
    expect(screen.getByText('Loading your note…')).toBeTruthy();
  });

  it('keeps the placeholder out of print output', () => {
    loadingStore('', true);
    render(<SongNote song={song} />);
    expect(screen.getByText('Loading your note…').className).toContain('print:hidden');
  });

  it('seeds the editor from the real note once the snapshot lands', () => {
    loadingStore('', true);
    const { rerender } = render(<SongNote song={song} variant="panel" startEditing />);
    expect(screen.queryByLabelText('My note about this song')).toBeNull();

    // First snapshot: the note existed all along.
    loadingStore('capo 3', false);
    rerender(<SongNote song={song} variant="panel" startEditing />);

    // MUTATION GUARD: without the loading-transition re-seed the textarea opens
    // holding the '' captured while the store was still empty, and its blur
    // writes that over 'capo 3'.
    const box = screen.getByLabelText('My note about this song') as HTMLTextAreaElement;
    expect(box.value).toBe('capo 3');
  });

  it('shows the stored note, not the add affordance, once loading clears', () => {
    loadingStore('capo 3', true);
    const { rerender } = render(<SongNote song={song} />);
    loadingStore('capo 3', false);
    rerender(<SongNote song={song} />);
    expect(screen.getByLabelText('Edit my note about this song').textContent).toBe('capo 3');
  });

  it('offers the add affordance once loading clears with no stored note', () => {
    loadingStore('', true);
    const { rerender } = render(<SongNote song={song} />);
    loadingStore('', false);
    rerender(<SongNote song={song} />);
    expect(screen.getByLabelText('Add my note about this song')).toBeTruthy();
  });
});

describe('SongNote — the subscription-failed state (#288 review finding)', () => {
  /**
   * An onSnapshot error terminates the listener, so no snapshot is coming.
   * Staying in "Loading your note…" forever is inert with nothing said;
   * treating it as loaded re-opens the overwrite hole. Third state, still
   * non-interactive.
   */
  function unavailableStore(note: string) {
    const setNote = vi.fn(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: true,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  it('says the notes could not be loaded rather than spinning forever', () => {
    unavailableStore('');
    render(<SongNote song={song} />);
    // MUTATION GUARD: drop the error branch and "Add my note" is offered over
    // a note we simply failed to read.
    expect(screen.queryByLabelText('Add my note about this song')).toBeNull();
    expect(screen.queryByText('Loading your note…')).toBeNull();
    expect(screen.getByText("Couldn't load your notes")).toBeTruthy();
  });

  it('is as inert as the loading state — no button, no editor, even with startEditing', () => {
    const setNote = unavailableStore('');
    const { container } = render(<SongNote song={song} variant="panel" startEditing />);
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect(setNote).not.toHaveBeenCalled();
  });

  it('keeps the error placeholder out of print output', () => {
    unavailableStore('');
    render(<SongNote song={song} />);
    expect(screen.getByText("Couldn't load your notes").className).toContain('print:hidden');
  });

  it('recovers when a later snapshot arrives — the note comes back, editable', () => {
    unavailableStore('');
    const { rerender } = render(<SongNote song={song} />);
    expect(screen.getByText("Couldn't load your notes")).toBeTruthy();

    // The provider clears its failed flag on any snapshot (a resubscribe after
    // the next auth change re-establishes the listener).
    loadingStoreFor('capo 3');
    rerender(<SongNote song={song} />);

    expect(screen.queryByText("Couldn't load your notes")).toBeNull();
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe('capo 3');
  });

  function loadingStoreFor(note: string) {
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote: vi.fn(async () => {}),
    });
  }
});

describe('SongNote — the default store when no provider is mounted (#288 review finding)', () => {
  /**
   * Four viewer specs render their viewer with no SongAnnotationsProvider and
   * rely on this default being a working no-op store rather than null. Nothing
   * else enforces it, and a `createContext<T>(null!)` "cleanup" would take all
   * of them down at once with a null-deref rather than an honest failure.
   */
  it('is a working no-op store, not null', () => {
    let seen: ReturnType<typeof annotationsContext.useSongAnnotations> | null = null;
    function Probe() {
      seen = annotationsContext.useSongAnnotations();
      return null;
    }
    render(<Probe />);

    const store = seen as unknown as ReturnType<typeof annotationsContext.useSongAnnotations>;
    expect(store).toBeTruthy();
    expect(store.loading).toBe(false);
    expect(store.unavailable).toBe(false);
    expect(store.stale).toBe(false);
    expect(store.annotations).toEqual({});
    expect(store.getNote(song)).toBe('');
    expect(store.setNote(song, 'anything')).toBeInstanceOf(Promise);
  });
});

describe('SongNote — a write settlement must prove it still belongs (#288 review round 2)', () => {
  /**
   * A write is async and ONE SongNote instance spans a whole setlist
   * page-through. Without an identity guard on the settlement, a rejection for
   * song A landing after the user has paged to song B raised B's retry
   * affordance holding A's text, hid B's real note, and wrote A's text over B's
   * on the retry. The same root also let a stale rejection clobber a newer
   * successful write.
   */
  function deferredStore(notes: Record<string, string>) {
    const settlers: Array<{ resolve: () => void; reject: () => void; text: string }> = [];
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(
      (_ref, text) =>
        new Promise<void>((resolve, reject) => {
          settlers.push({ resolve, reject: () => reject(new Error('permission-denied')), text });
        })
    );
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: (ref) => notes[ref.songID || ref.title] ?? '',
      setNote,
    });
    return { setNote, settlers };
  }

  it('drops a rejection for a song the user has already paged past', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { setNote, settlers } = deferredStore({ a: 'note for A', b: 'note for B' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    // Edit A and blur — the write is in flight, unsettled.
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'A: watch the tag' },
    });
    fireEvent.blur(screen.getByLabelText('My note about this song'));

    // Page to B, THEN let A's write fail.
    rerender(<SongNote song={{ songID: 'b', title: 'B' }} />);
    await act(async () => {
      settlers[0].reject();
      await Promise.resolve();
    });

    // MUTATION GUARD: without the song check, B shows "Note not saved" holding
    // A's text and B's real note is hidden.
    expect(screen.queryByLabelText('Retry saving my note about this song')).toBeNull();
    expect(screen.getByLabelText('Edit my note about this song').textContent).toBe('note for B');

    // And the retry path cannot write A's text onto B, because there is no
    // retry affordance to press.
    expect(setNote.mock.calls.filter(([ref]) => ref.songID === 'b')).toEqual([]);
  });

  it('drops a stale rejection that lands after a newer write succeeded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { settlers } = deferredStore({ a: 'note for A' });
    render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    // First commit, left in flight.
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'first' } });
    fireEvent.blur(screen.getByLabelText('My note about this song'));

    // Second commit on the same song, which succeeds.
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'second' } });
    fireEvent.blur(screen.getByLabelText('My note about this song'));
    await act(async () => {
      settlers[1].resolve();
      await Promise.resolve();
    });

    // Now the OLD write fails.
    await act(async () => {
      settlers[0].reject();
      await Promise.resolve();
    });

    // MUTATION GUARD: without the commit-id check, the older draft is restored
    // over text that saved fine and the retry would write it back.
    expect(screen.queryByLabelText('Retry saving my note about this song')).toBeNull();
  });

  it('a stale SUCCESS does not clear the failed state of a newer write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { settlers } = deferredStore({ a: 'note for A' });
    render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'first' } });
    fireEvent.blur(screen.getByLabelText('My note about this song'));

    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'second' } });
    fireEvent.blur(screen.getByLabelText('My note about this song'));

    await act(async () => {
      settlers[1].reject();
      await Promise.resolve();
    });
    expect(screen.getByLabelText('Retry saving my note about this song')).toBeTruthy();

    await act(async () => {
      settlers[0].resolve();
      await Promise.resolve();
    });

    // MUTATION GUARD: unguarded, the older success clears `failed` and the
    // unsaved text loses its only affordance.
    expect(screen.getByLabelText('Retry saving my note about this song')).toBeTruthy();
  });
});

describe('SongNote — a listener that dies after loading (#288 review round 2)', () => {
  function store(note: string, over: { stale?: boolean; unavailable?: boolean } = {}) {
    const setNote = vi.fn(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: over.unavailable ?? false,
      stale: over.stale ?? false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  it('keeps a loaded note readable and says only that refresh failed', () => {
    store('capo 3', { stale: true });
    render(<SongNote song={song} />);
    // MUTATION GUARD: route stale through the inert `unavailable` branch and a
    // real, held note is replaced by "Couldn't load your notes".
    expect(screen.getByText('capo 3')).toBeTruthy();
    expect(screen.queryByText("Couldn't load your notes")).toBeNull();
    expect(screen.getByText("Couldn't refresh your notes")).toBeTruthy();
  });

  it('shows the last-known-good note read-only — a stale copy cannot be committed over', () => {
    store('capo 3', { stale: true });
    const { container } = render(<SongNote song={song} />);
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
  });

  it('does not unmount an editor that was already open', () => {
    store('capo 3');
    const { rerender } = render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'capo 3, watch the' },
    });

    store('capo 3', { stale: true });
    rerender(<SongNote song={song} />);

    // MUTATION GUARD: put `stale` into `blocked` and the editor is torn down
    // mid-sentence with no commit and nothing said.
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe(
      'capo 3, watch the'
    );
  });

  it('keeps the stale surface out of print output', () => {
    store('capo 3', { stale: true });
    const { container } = render(<SongNote song={song} />);
    expect((container.firstElementChild as HTMLElement).className).toContain('print:hidden');
  });
});

describe('SongNote — in-progress typing survives the store going unknown (#288 review round 2)', () => {
  function store(note: string, blocked: boolean) {
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: blocked,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote: vi.fn(async () => {}),
    });
  }

  it('a resubscribe mid-sentence does not discard the draft', () => {
    store('capo 3', false);
    const { rerender } = render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'capo 3, watch the' },
    });

    // The subscription restarts: blocked true, then false again.
    store('', true);
    rerender(<SongNote song={song} />);
    expect(screen.getByText('Loading your note…')).toBeTruthy();

    store('capo 3', false);
    rerender(<SongNote song={song} />);

    // MUTATION GUARD: without the `dirty` exemption the re-seed replaces the
    // half-typed sentence with the stored note, with no commit and nothing said.
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe(
      'capo 3, watch the'
    );
  });

  it('an UNTOUCHED editor still re-seeds — the startEditing popover stays safe', () => {
    store('', true);
    const { rerender } = render(<SongNote song={song} variant="panel" startEditing />);
    store('capo 3', false);
    rerender(<SongNote song={song} variant="panel" startEditing />);
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe('capo 3');
  });
});

describe('SongNote — a failed write is not silent (review finding)', () => {
  it('surfaces a retry affordance instead of losing the note to the console', async () => {
    const setNote = vi.fn(async () => {
      throw new Error('permission-denied');
    });
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => '',
      setNote,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Add my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 3' } });
    fireEvent.blur(screen.getByLabelText('My note about this song'));

    await vi.waitFor(() => {
      expect(screen.getByLabelText('Retry saving my note about this song')).toBeTruthy();
    });
  });

  /**
   * When a write has failed, the draft holds text the store REFUSED — the only
   * copy that exists. Two paths used to discard it.
   */
  function failingStore(note: string, loading = false) {
    const setNote = vi.fn(async () => {
      throw new Error('permission-denied');
    });
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  async function typeAndFail(note: string, typed: string) {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failingStore(note);
    const view = render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText(note ? 'Edit my note about this song' : 'Add my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: typed } });
    fireEvent.blur(screen.getByLabelText('My note about this song'));
    await vi.waitFor(() => screen.getByLabelText('Retry saving my note about this song'));
    return view;
  }

  it('a resubscribe does not silently discard the unsaved text behind the retry affordance', async () => {
    const { rerender } = await typeAndFail('capo 3', 'capo 3, watch the tag');

    // A resubscribe flips loading true and back — the store is briefly unknown.
    failingStore('capo 3', true);
    rerender(<SongNote song={song} />);
    failingStore('capo 3', false);
    rerender(<SongNote song={song} />);

    // MUTATION GUARD: without the `failed` exemption in the blocked-transition
    // adjustment, the draft is re-seeded from the store and the typed text —
    // which exists nowhere else — is gone.
    expect(screen.getByLabelText('Retry saving my note about this song')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Retry saving my note about this song'));
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe(
      'capo 3, watch the tag'
    );
  });

  it('retrying reopens what was typed, not the value the failed write tried to replace', async () => {
    await typeAndFail('capo 3', 'capo 3, watch the tag');

    fireEvent.click(screen.getByLabelText('Retry saving my note about this song'));

    // MUTATION GUARD: wiring this button to `open` re-seeds from the store and
    // shows 'capo 3'.
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe(
      'capo 3, watch the tag'
    );
  });
});

describe('SongNote — autosave replaces commit-on-blur (#288)', () => {
  /**
   * Nico, 2026-08-09: "auto save is kind of everywhere now; having to manually
   * save seems a little bit unusual." Typing IS saving on both platforms now.
   * These specs use fake timers because the debounce is the feature.
   */
  function store(note: string) {
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  afterEach(() => vi.useRealTimers());

  it('writes a beat after typing stops, with no Save action anywhere', () => {
    vi.useFakeTimers();
    const setNote = store('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    const box = screen.getByLabelText('My note about this song');

    fireEvent.change(box, { target: { value: 'capo 3, watch the' } });
    fireEvent.change(box, { target: { value: 'capo 3, watch the tag' } });
    expect(setNote).not.toHaveBeenCalled();

    tick(AUTOSAVE_DELAY_MS);
    // One write, the last value — not one per keystroke.
    expect(setNote.mock.calls).toEqual([[song, 'capo 3, watch the tag']]);
    // The editor is still open: saving is not leaving.
    expect(screen.getByLabelText('My note about this song')).toBeTruthy();
  });

  it('flushes immediately when the editor closes rather than waiting out the debounce', () => {
    vi.useFakeTimers();
    const setNote = store('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    const box = screen.getByLabelText('My note about this song');
    fireEvent.change(box, { target: { value: 'capo 3, watch the tag' } });
    fireEvent.blur(box);

    // MUTATION GUARD: drop the flush on blur and this is still empty — the text
    // sits in a timer belonging to an editor the user has left.
    expect(setNote.mock.calls).toEqual([[song, 'capo 3, watch the tag']]);
    tick(AUTOSAVE_DELAY_MS * 2);
    expect(setNote).toHaveBeenCalledTimes(1);
  });

  it('flushes when the page is hidden — the web analog of backgrounding', () => {
    vi.useFakeTimers();
    const setNote = store('');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Add my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'typed then tabbed away from' },
    });

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    // MUTATION GUARD: drop the visibilitychange listener and a phone locked
    // mid-sentence loses the sentence.
    expect(setNote.mock.calls).toEqual([[song, 'typed then tabbed away from']]);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('flushes on pagehide — a closing tab is not a visibilitychange', () => {
    vi.useFakeTimers();
    const setNote = store('');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Add my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'typed then the tab closed' },
    });

    act(() => { window.dispatchEvent(new Event('pagehide')); });

    // MUTATION GUARD: listen for visibilitychange only and a close (or a
    // bfcache eviction, where visibilitychange is not guaranteed to arrive
    // first) loses the tail of the sentence.
    expect(setNote.mock.calls).toEqual([[song, 'typed then the tab closed']]);
  });

  it('emptying the note clears it through the same debounce', () => {
    vi.useFakeTimers();
    const setNote = store('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: '' } });
    tick(AUTOSAVE_DELAY_MS);
    expect(setNote.mock.calls).toEqual([[song, '']]);
  });
});

describe('SongNote — an ack landing between keystrokes (#288 review round 2, Critical)', () => {
  /**
   * Reproduced by the reviewer, end to end through the component: a write acks
   * while a newer one is queued, which moves the suppression baseline BACKWARDS
   * (`persisted` → `scheduler.seed`). Deleting the character you just typed
   * then matched that baseline and was suppressed — leaving the older queued
   * write armed, so the store ended up holding the deleted character while the
   * editor showed it gone. It did not self-correct: the draft is protected
   * while dirty, and the re-seed after close brought the character back.
   */
  it('deleting a character cannot leave the earlier, longer write armed', async () => {
    vi.useFakeTimers();
    const settlers: Array<() => void> = [];
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(
      () => new Promise<void>((resolve) => { settlers.push(resolve); })
    );
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => '',
      setNote,
    });

    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Add my note about this song'));
    const box = screen.getByLabelText('My note about this song');

    fireEvent.change(box, { target: { value: 'a' } });
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); }); // write("a") in flight
    fireEvent.change(box, { target: { value: 'ab' } }); // typed while it flies

    // The first write acks — `persisted` moves back to "a".
    await act(async () => { settlers[0](); await Promise.resolve(); });

    // The user deletes the "b".
    fireEvent.change(box, { target: { value: 'a' } });
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2); });

    // MUTATION GUARD: suppress against the last value handed over instead of
    // the pending one, and the final call here is [song, 'ab'] — the store
    // keeps a character the editor says was deleted.
    expect(setNote.mock.calls.map(([, text]) => text)).toEqual(['a', 'a']);
    expect((box as HTMLTextAreaElement).value).toBe('a');
  });
});

describe('SongNote — a debounced write belongs to the song it was typed under (#288 hazard 1)', () => {
  function storeFor(notes: Record<string, string>) {
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: (ref) => notes[ref.songID || ref.title] ?? '',
      setNote,
    });
    return setNote;
  }

  afterEach(() => vi.useRealTimers());

  it('flushes the pending write to the OLD song when the viewer pages on', () => {
    vi.useFakeTimers();
    const setNote = storeFor({ a: 'note for A', b: 'note for B' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'A: watch the tag' },
    });
    // The debounce is still ticking when the setlist pages to the next song.
    rerender(<SongNote song={{ songID: 'b', title: 'B' }} />);

    // MUTATION GUARD: cancel instead of flushing on song change and this array
    // is empty — a second of typing dropped with nothing said, which is what
    // the pre-autosave abandon-on-swap rule would now amount to.
    expect(setNote.mock.calls).toEqual([[{ songID: 'a', title: 'A' }, 'A: watch the tag']]);
  });

  it('addresses the write to the song it was typed under, whatever is on screen when it fires', () => {
    vi.useFakeTimers();
    const setNote = storeFor({ a: 'note for A', b: 'note for B' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'A' }} />);

    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'A: watch the tag' },
    });
    rerender(<SongNote song={{ songID: 'b', title: 'B' }} />);
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2); });

    // The swap-flush above normally makes this moot — belt and braces on
    // purpose, because the two guards fail in different ways.
    // MUTATION GUARD: drop the swap-flush AND resolve the ref at fire time
    // (i.e. `setNote(song, …)` from the current render) and the queued write
    // lands on B, silently overwriting a note the user never opened.
    expect(setNote.mock.calls.filter(([ref]) => ref.songID === 'b')).toEqual([]);
    expect(setNote.mock.calls.map(([ref]) => ref.songID)).toEqual(['a']);
  });

  it('leaves the new song showing its own note, editor closed', () => {
    vi.useFakeTimers();
    storeFor({ a: 'note for A', b: 'note for B' });
    const { rerender } = render(<SongNote song={{ songID: 'a', title: 'A' }} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'A: half a thought' } });
    rerender(<SongNote song={{ songID: 'b', title: 'B' }} />);

    expect(screen.queryByLabelText('My note about this song')).toBeNull();
    expect(screen.getByLabelText('Edit my note about this song').textContent).toBe('note for B');
  });
});

describe('SongNote — opening an editor never queues a write (#288 hazard 2)', () => {
  function loadingStore(note: string, loading: boolean) {
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  afterEach(() => vi.useRealTimers());

  it('an untouched editor writes nothing, however long it sits open', () => {
    vi.useFakeTimers();
    const setNote = loadingStore('capo 3', false);
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 5); });
    expect(setNote).not.toHaveBeenCalled();
  });

  it('a snapshot landing under an untouched popover re-seeds without writing the empty draft', () => {
    vi.useFakeTimers();
    // The popover opens before the first snapshot: the draft is '' and that ''
    // is NOT the truth about this song.
    let setNote = loadingStore('', true);
    const { rerender } = render(<SongNote song={song} variant="panel" startEditing />);
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2); });
    expect(setNote).not.toHaveBeenCalled();

    // The snapshot lands, holding a real note.
    setNote = loadingStore('capo 3', false);
    rerender(<SongNote song={song} variant="panel" startEditing />);
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2); });

    // MUTATION GUARD: route the re-seed through `schedule` instead of `seed`
    // (or drop the scheduler's equality check) and the seeded text is written
    // back — the iOS-found clobber of a newer remote note.
    expect(setNote).not.toHaveBeenCalled();
    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe('capo 3');
  });
});

describe('SongNote — Undo restores the value the editor opened with (#288)', () => {
  function store(note: string) {
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  afterEach(() => vi.useRealTimers());

  it('is offered only once the text differs from the open-snapshot', () => {
    vi.useFakeTimers();
    store('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    expect(screen.queryByLabelText('Undo changes to my note')).toBeNull();

    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 5' } });
    expect(screen.getByLabelText('Undo changes to my note')).toBeTruthy();
  });

  it('puts the snapshot back, keeps the editor open, and writes it through the same debounce', () => {
    vi.useFakeTimers();
    const setNote = store('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 5' } });
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });
    expect(setNote.mock.calls).toEqual([[song, 'capo 5']]);

    fireEvent.click(screen.getByLabelText('Undo changes to my note'));
    const box = screen.getByLabelText('My note about this song') as HTMLTextAreaElement;
    expect(box.value).toBe('capo 3');
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS); });

    // MUTATION GUARD: suppress a schedule equal to the OPEN snapshot ("nothing
    // to save") and Undo becomes a lie — the screen says 'capo 3', the store
    // keeps 'capo 5'.
    expect(setNote.mock.calls).toEqual([[song, 'capo 5'], [song, 'capo 3']]);
    // Single-level: nothing left to undo back to.
    expect(screen.queryByLabelText('Undo changes to my note')).toBeNull();
  });

  it('does not close the editor by stealing focus from the textarea', () => {
    vi.useFakeTimers();
    store('capo 3');
    render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 5' } });

    // A real mousedown on a button blurs the textarea before the click lands,
    // and blur closes the inline editor — so the click would arrive at a button
    // that no longer exists. MUTATION GUARD: drop the mousedown preventDefault
    // and defaultPrevented is false.
    const undo = screen.getByLabelText('Undo changes to my note');
    const evt = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    undo.dispatchEvent(evt);
    expect(evt.defaultPrevented).toBe(true);
  });
});

describe('SongNote — the closed editor is never dirty (#288 hazard 3)', () => {
  /**
   * The reviewer asked for a pinning test on the hand-maintained `!editing ⇒
   * !dirty` invariant. `isEditorDirty` makes it structural (see its own spec);
   * this is the observable consequence: with the editor closed, the surface
   * tracks the store rather than a stale draft.
   */
  /** Writes that never settle, so `persisted` cannot catch up to the draft. */
  function store(note: string, loading = false) {
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote: vi.fn(() => new Promise<void>(() => {})),
    });
  }

  afterEach(() => vi.useRealTimers());

  it('re-seeds a CLOSED surface across a resubscribe, even with a write still in flight', () => {
    vi.useFakeTimers();
    store('capo 3');
    const { rerender } = render(<SongNote song={song} />);
    fireEvent.click(screen.getByLabelText('Edit my note about this song'));
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 5' } });
    // Closing flushes: 'capo 5' is written but the promise never settles, so
    // the draft is still ahead of what we know is stored.
    fireEvent.blur(screen.getByLabelText('My note about this song'));

    // A resubscribe: blocked true, then false with another device's value.
    store('', true);
    rerender(<SongNote song={song} />);
    store('capo 7');
    rerender(<SongNote song={song} />);

    // The mutation proof for the invariant itself lives in the
    // `isEditorDirty` spec, where dropping the `editing &&` term goes red;
    // here it is masked, because the passive re-seed effect (gated on
    // `!editing`) reaches the same end state a tick later. Two paths, one
    // rule — this pins the rule's observable half: a closed surface tracks the
    // store, never a stale draft.
    expect(screen.getByLabelText('Edit my note about this song').textContent).toBe('capo 7');
  });
});

describe('SongNote — the popover unmounting mid-debounce (#288 follow-up 5)', () => {
  function store(note: string) {
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(async () => {});
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => note,
      setNote,
    });
    return setNote;
  }

  afterEach(() => vi.useRealTimers());

  it('still writes what was typed, against the identity it was typed under', () => {
    vi.useFakeTimers();
    const setNote = store('');
    const { unmount } = render(<SongNote song={song} variant="panel" startEditing />);
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 3' } });

    unmount();

    // MUTATION GUARD: drop the unmount flush and closing the popover a beat
    // after typing discards the note with nothing said — the pre-autosave
    // behaviour this rework was meant to erase.
    expect(setNote.mock.calls).toEqual([[song, 'capo 3']]);
  });

  it('a write in flight when the popover closes cannot touch the unmounted tree', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let reject!: (e: Error) => void;
    const setNote = vi.fn<(ref: SongRef, text: string) => Promise<void>>(
      () => new Promise<void>((_res, rej) => { reject = rej; })
    );
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: false,
      unavailable: false,
      stale: false,
      getNote: () => '',
      setNote,
    });

    const { unmount } = render(<SongNote song={song} variant="panel" startEditing />);
    fireEvent.change(screen.getByLabelText('My note about this song'), { target: { value: 'capo 3' } });
    unmount();
    expect(setNote).toHaveBeenCalled();

    await act(async () => {
      reject(new Error('permission-denied'));
      await Promise.resolve();
    });
    // The point is that no state update is attempted on an unmounted tree. The
    // failure reaches the console; the surviving user-visible signal is the
    // toolbar's note icon, which reads the store and therefore does NOT fill
    // in. Documented in the component and in the design note.
    expect(screen.queryByLabelText('My note about this song')).toBeNull();
  });
});
