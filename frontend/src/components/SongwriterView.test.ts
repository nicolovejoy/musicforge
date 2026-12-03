import { describe, it, expect, vi } from 'vitest';
import { toSongSlug } from '@/utils/songSlug';

/**
 * Unit tests for the dirty-check save pattern used in SongwriterView.
 *
 * The real component tracks `contentRef` and `initialContentRef` and skips
 * Firestore writes when the two are identical (by reference, then by value
 * after a successful save updates initialContentRef). This file validates
 * that logic in isolation, avoiding the heavy dependency tree of the full
 * component (Firebase, React contexts, metronome engine, etc.).
 */

// Mimics the flushSave dirty-check from SongwriterView lines 579-598.
// Returns { saved: boolean } so tests can assert whether a write would fire.
function makeDirtyChecker() {
  let initialContent = '';
  let currentContent = '';
  const saveFn = vi.fn();

  return {
    /** Set the initial (last-saved) content, as happens on mount. */
    setInitial(content: string) {
      initialContent = content;
      currentContent = content;
    },

    /** Simulate an edit (handleChange sets new content). */
    edit(content: string) {
      currentContent = content;
    },

    /** Simulate flushSave: only calls saveFn when content differs. */
    flush() {
      if (currentContent === initialContent) {
        return; // skip save — content unchanged
      }
      saveFn(currentContent);
      // After successful save, initialContent is updated to match
      initialContent = currentContent;
    },

    get saveFn() {
      return saveFn;
    },
  };
}

describe('SongwriterView dirty-check pattern', () => {
  it('skips save when content has not changed', () => {
    const checker = makeDirtyChecker();
    checker.setInitial('Title: Test\n\n[A]\n| C | G |');
    checker.flush();

    expect(checker.saveFn).not.toHaveBeenCalled();
  });

  it('triggers save when content differs from initial', () => {
    const checker = makeDirtyChecker();
    checker.setInitial('Title: Test\n\n[A]\n| C | G |');
    checker.edit('Title: Test\n\n[A]\n| C | Am |');
    checker.flush();

    expect(checker.saveFn).toHaveBeenCalledOnce();
    expect(checker.saveFn).toHaveBeenCalledWith('Title: Test\n\n[A]\n| C | Am |');
  });

  it('skips save when edit reverts to original content', () => {
    const original = 'Title: Test\n\n[A]\n| C | G |';
    const checker = makeDirtyChecker();
    checker.setInitial(original);

    // User edits...
    checker.edit('Title: Test\n\n[A]\n| C | Am |');
    // ...then reverts
    checker.edit(original);

    checker.flush();
    expect(checker.saveFn).not.toHaveBeenCalled();
  });

  it('allows a second save after content changes again post-flush', () => {
    const checker = makeDirtyChecker();
    checker.setInitial('v1');

    checker.edit('v2');
    checker.flush();
    expect(checker.saveFn).toHaveBeenCalledOnce();

    // After flush, initialContent === 'v2', so same-content flush is skipped
    checker.flush();
    expect(checker.saveFn).toHaveBeenCalledOnce(); // still 1

    // New edit triggers another save
    checker.edit('v3');
    checker.flush();
    expect(checker.saveFn).toHaveBeenCalledTimes(2);
    expect(checker.saveFn).toHaveBeenLastCalledWith('v3');
  });

  it('treats whitespace-only differences as real changes', () => {
    const checker = makeDirtyChecker();
    checker.setInitial('| C | G |');
    checker.edit('| C | G | '); // trailing space
    checker.flush();

    expect(checker.saveFn).toHaveBeenCalledOnce();
  });
});

/**
 * "View in Catalog" navigates to /song/:slug so the PDF viewer opens
 * on a proper song route (enabling browser back, deep linking, etc.).
 *
 * This validates the contract: onViewSong receives a title, and the
 * App handler must navigate to the correct slug URL.
 */
describe('View in Catalog navigation contract', () => {
  // Simulates the onViewSong callback pattern from App.tsx
  function makeViewSongHandler() {
    const navigate = vi.fn();
    const setPdfUrl = vi.fn();
    const setPdfMetadata = vi.fn();

    const onViewSong = async (title: string) => {
      const slug = toSongSlug(title);
      navigate(`/song/${slug}`);
      setPdfUrl('https://example.com/fake.pdf');
      setPdfMetadata({ songTitle: title, key: 'c' });
    };

    return { navigate, setPdfUrl, setPdfMetadata, onViewSong };
  }

  it('navigates to /song/:slug when viewing a catalog song', async () => {
    const { navigate, onViewSong } = makeViewSongHandler();
    await onViewSong('Morning Coffee Blues');

    expect(navigate).toHaveBeenCalledWith('/song/morning-coffee-blues');
  });

  it('sets PDF state after navigating', async () => {
    const { setPdfUrl, setPdfMetadata, onViewSong } = makeViewSongHandler();
    await onViewSong('Be Nice');

    expect(setPdfUrl).toHaveBeenCalledWith('https://example.com/fake.pdf');
    expect(setPdfMetadata).toHaveBeenCalledWith(
      expect.objectContaining({ songTitle: 'Be Nice' })
    );
  });

  it('generates correct slug for titles with special characters', async () => {
    const { navigate, onViewSong } = makeViewSongHandler();
    await onViewSong("I've Got Rhythm");

    expect(navigate).toHaveBeenCalledWith('/song/ive-got-rhythm');
  });
});
