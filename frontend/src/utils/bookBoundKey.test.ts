import { describe, it, expect } from 'vitest';
import { canPersistSetlistItem, keyWriteTargets, resolveEffectiveItemKey } from './bookBoundKey';

const SONG_ID = '2026-06-01T22:16:31.034642Z';
const TITLE = 'Amie';
const ref = { songID: SONG_ID, title: TITLE };

describe('keyWriteTargets', () => {
  it('non-book setlist writes both the shared item and the reader pref', () => {
    expect(keyWriteTargets(false)).toEqual({ setlistItem: true, userPreference: true });
  });

  it('book-bound setlist writes ONLY the reader pref — never the shared item (#300)', () => {
    expect(keyWriteTargets(true)).toEqual({ setlistItem: false, userPreference: true });
  });

  it('an absent flag is treated as not book-bound (today behaviour)', () => {
    expect(keyWriteTargets(undefined)).toEqual({ setlistItem: true, userPreference: true });
  });
});

describe('canPersistSetlistItem', () => {
  it('allows an owner to write an ordinary setlist item', () => {
    expect(canPersistSetlistItem(false, true)).toBe(true);
  });

  it('keeps book binding independent for key and non-key callers', () => {
    expect(canPersistSetlistItem(true, true)).toBe(false);
    expect(canPersistSetlistItem(false, true)).toBe(true);
  });

  it('withholds every item write from a reader', () => {
    expect(canPersistSetlistItem(false, false)).toBe(false);
    expect(canPersistSetlistItem(true, false)).toBe(false);
  });

  it('preserves historical behavior when ownership is unknown', () => {
    expect(canPersistSetlistItem(false, undefined)).toBe(true);
    expect(canPersistSetlistItem(true, undefined)).toBe(false);
  });
});

describe('resolveEffectiveItemKey', () => {
  // --- resolution order ----------------------------------------------------

  it('book-bound: the reader preference wins over the edition key', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: 'ef' },
      ref,
    })).toBe('ef');
  });

  it('book-bound: with no preference the edition key stands', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { 'Some Other Song': 'ef' },
      ref,
    })).toBe('c');
  });

  it('non-book: the item key wins even when a preference exists (band arrangement)', () => {
    expect(resolveEffectiveItemKey({
      bookBound: false,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: 'ef' },
      ref,
    })).toBe('c');
  });

  it('non-book resolution is untouched when the item has no key', () => {
    expect(resolveEffectiveItemKey({
      bookBound: false,
      itemKey: null,
      preferredKeys: { [SONG_ID]: 'ef' },
      ref,
    })).toBeNull();
  });

  it('book-bound: a preference applies even when the item carries no key', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: null,
      preferredKeys: { [SONG_ID]: 'ef' },
      ref,
    })).toBe('ef');
  });

  // --- pref keying (#223 songID-first with title fallback) -----------------

  it('falls back to the title entry when no songID entry exists', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [TITLE]: 'g' },
      ref,
    })).toBe('g');
  });

  it('songID entry beats the title entry when both exist', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: 'ef', [TITLE]: 'g' },
      ref,
    })).toBe('ef');
  });

  it('a songID-less song resolves by title', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { 'My Composition': 'd' },
      ref: { title: 'My Composition' },
    })).toBe('d');
  });

  // --- form + tolerance ----------------------------------------------------

  it('normalizes a chart-form preference to API form', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: 'Eb' },
      ref,
    })).toBe('ef');
  });

  it('keeps the mode marker on a minor preference', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: 'Ebm' },
      ref,
    })).toBe('efm');
  });

  it('an empty-string preference is ignored, not rendered as a keyless request', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: '   ' },
      ref,
    })).toBe('c');
  });

  it('a missing preference map leaves the edition key alone', () => {
    expect(resolveEffectiveItemKey({ bookBound: true, itemKey: 'c', ref })).toBe('c');
    expect(resolveEffectiveItemKey({ bookBound: true, itemKey: 'c', preferredKeys: null, ref })).toBe('c');
  });

  it('an unresolved song (no ref) falls back to the edition key rather than guessing', () => {
    expect(resolveEffectiveItemKey({
      bookBound: true,
      itemKey: 'c',
      preferredKeys: { [SONG_ID]: 'ef' },
      ref: null,
    })).toBe('c');
  });
});
