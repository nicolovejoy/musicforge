// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react';
import { SongNote } from './SongNote';
import * as annotationsContext from '@/contexts/SongAnnotationsContext';
import { annotationDocId, type SongAnnotation } from '@/services/songAnnotationsLogic';
import { hasNoteFailure, resetNoteFailures } from '@/services/noteFailures';
import {
  holdSongNoteFailure,
  resolveSongNoteFailure,
  songNoteFailureKey,
} from '@/services/songNoteFailures';

/**
 * The private tier's half of decision N3, and the page-through hole underneath
 * it.
 *
 * Two things were true before this: a rejected write's text lived only in this
 * component's state — destroyed by the popover closing or a setlist
 * page-through, with no error and nothing to retry — and no surface outside the
 * editor could tell the note had not saved. The band tier closed the first in
 * #290 review 8; N3 needs both closed, because the warning mark on the badge and
 * the toolbar icon has to agree with what the editor shows when it is reopened.
 */

const song = { songID: 'sid', title: 'St. Thomas' };
const warningQueries = (stored: string) => [
  { key: songNoteFailureKey(annotationDocId(song)), stored },
];

function mockStore(note: string, setNote: (ref: unknown, text: string) => Promise<void>) {
  vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
    annotations: {} as Record<string, SongAnnotation>,
    loading: false,
    unavailable: false,
    stale: false,
    getNote: () => note,
    setNote: setNote as never,
  });
}

/** Type into the open panel editor and let the flush-on-blur write settle. */
async function typeAndFlush(text: string) {
  const box = screen.getByLabelText('My note about this song');
  fireEvent.change(box, { target: { value: text } });
  fireEvent.blur(box);
  await act(async () => {});
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetNoteFailures();
});

describe('SongNote held failures (N3)', () => {
  it('a rejected write raises the warning for chrome outside the editor', async () => {
    const setNote = vi.fn(() => Promise.reject(new Error('permission-denied')));
    mockStore('stored note', setNote);
    render(<SongNote song={song} variant="panel" startEditing />);

    expect(hasNoteFailure(warningQueries('stored note'))).toBe(false);
    await typeAndFlush('capo 3');

    expect(setNote).toHaveBeenCalled();
    expect(hasNoteFailure(warningQueries('stored note'))).toBe(true);
  });

  it('the refused text survives the panel closing, with its retry affordance', async () => {
    const setNote = vi.fn(() => Promise.reject(new Error('permission-denied')));
    mockStore('stored note', setNote);
    const first = render(<SongNote song={song} variant="panel" startEditing />);
    await typeAndFlush('capo 3');
    expect(screen.getByLabelText('Retry saving my note about this song')).toBeTruthy();

    // The PDF viewer's note popover unmounts this component every time it
    // closes. Before N3 that destroyed the only copy of the refused text.
    first.unmount();
    render(<SongNote song={song} variant="panel" startEditing />);

    expect((screen.getByLabelText('My note about this song') as HTMLTextAreaElement).value).toBe(
      'capo 3'
    );
    expect(screen.getByLabelText('Retry saving my note about this song')).toBeTruthy();
  });

  it('a successful retry clears the warning', async () => {
    let reject = true;
    const setNote = vi.fn(() =>
      reject ? Promise.reject(new Error('permission-denied')) : Promise.resolve()
    );
    mockStore('stored note', setNote);
    render(<SongNote song={song} variant="panel" startEditing />);
    await typeAndFlush('capo 3');
    expect(hasNoteFailure(warningQueries('stored note'))).toBe(true);

    reject = false;
    fireEvent.click(screen.getByLabelText('Retry saving my note about this song'));
    await act(async () => {});

    expect(hasNoteFailure(warningQueries('stored note'))).toBe(false);
  });

  it('newer typing supersedes the hold, so the warning goes out', async () => {
    const setNote = vi.fn(() => Promise.reject(new Error('permission-denied')));
    mockStore('stored note', setNote);
    render(<SongNote song={song} variant="panel" startEditing />);
    await typeAndFlush('capo 3');
    expect(hasNoteFailure(warningQueries('stored note'))).toBe(true);

    // A keystroke is newer than any rejection: retrying the old text over it
    // would be the loss, so the hold goes and the pending write owns the truth.
    fireEvent.change(screen.getByLabelText('My note about this song'), {
      target: { value: 'capo 3, watch the tag' },
    });
    expect(hasNoteFailure(warningQueries('stored note'))).toBe(false);
  });

  it('a cold start does not mistake "not looked yet" for "someone wrote since"', async () => {
    // The store reports '' for every song while it is loading, and '' compared
    // against a real baseline reads exactly like a bandmate's newer note — so an
    // ungated prune would delete a perfectly good hold on every cold start,
    // taking the refused text and the warning with it.
    holdSongNoteFailure(annotationDocId(song), 'capo 3', 'stored note');
    vi.spyOn(annotationsContext, 'useSongAnnotations').mockReturnValue({
      annotations: {} as Record<string, SongAnnotation>,
      loading: true,
      unavailable: false,
      stale: false,
      getNote: () => '',
      setNote: (async () => {}) as never,
    });

    render(<SongNote song={song} variant="panel" startEditing />);
    await act(async () => {});

    expect(resolveSongNoteFailure(annotationDocId(song), 'stored note')).toBe('capo 3');
  });

  it('a write from another device voids the hold and the warning', async () => {
    const setNote = vi.fn(() => Promise.reject(new Error('permission-denied')));
    mockStore('stored note', setNote);
    const view = render(<SongNote song={song} variant="panel" startEditing />);
    await typeAndFlush('capo 3');
    expect(hasNoteFailure(warningQueries('stored note'))).toBe(true);

    // The store now holds something our write never saw. Theirs is the newer
    // world: nothing is unsaved any more, so nothing may claim to be.
    mockStore('typed on the iPad instead', setNote);
    await act(async () => {
      view.rerender(<SongNote song={song} variant="panel" startEditing />);
    });

    expect(hasNoteFailure(warningQueries('typed on the iPad instead'))).toBe(false);
    expect(screen.queryByLabelText('Retry saving my note about this song')).toBeNull();
  });
});
