import { describe, it, expect } from 'vitest';
import { catalogScrollRootKind, letterJumpIndex, letterJumpPlan } from './catalogScrollLogic';
import type { SongSummary } from '@/types/catalog';

describe('catalogScrollRootKind', () => {
  it('is the window with no element', () => {
    expect(catalogScrollRootKind(null)).toBe('window');
    expect(catalogScrollRootKind(undefined)).toBe('window');
  });
  it('is the element when one is given', () => {
    expect(catalogScrollRootKind({} as HTMLElement)).toBe('element');
  });
});

describe('letterJumpIndex', () => {
  const row = (r: Record<string, unknown>) => r as unknown as SongSummary;
  const songs = [row({ title: '500 Miles High' }), row({ title: 'The Sun Rises' }), row({ title: 'Água' }), row({ title: 'Autumn Leaves' }), row({ title: '(Je Suis) Seul ce Soir' })];
  it('finds the first row under the letter, by the rail’s rules', () => {
    expect(letterJumpIndex(songs, 'S')).toBe(1);
    expect(letterJumpIndex(songs, 'A')).toBe(2);
  });
  it('is -1 for a letter with no row (the rail is the whole catalog; the list may be Public domain only)', () => {
    expect(letterJumpIndex(songs, 'Z')).toBe(-1);
    expect(letterJumpIndex([], 'A')).toBe(-1);
  });
  // Chart import Phase 3: SongList draws one card per song, whatever its versions.
  const alpha = row({ title: 'Alpha' });
  const hostedWave = row({ title: 'Wave', song_id: 'w1', format: 'standard' });
  const hostedWave2 = row({ title: 'Wave', song_id: 'w2', format: 'standard' });
  const pdfWave = row({ title: 'Wave', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a' });
  const xylo = row({ title: 'Xylo' });
  it('counts a song with a score and an uploaded PDF as one card', () => {
    expect(letterJumpIndex([alpha, hostedWave, pdfWave, xylo], 'X')).toBe(2);
  });
  it('counts two hosted versions of one title as one card', () => {
    expect(letterJumpIndex([alpha, hostedWave, hostedWave2, xylo], 'X')).toBe(2);
  });
});

describe('letterJumpPlan', () => {
  it('does nothing without a row, on either root', () => {
    expect(letterJumpPlan({ root: 'window', rowTop: null, rootTop: 0, rootScrollTop: 0 })).toEqual({ kind: 'none' });
    expect(letterJumpPlan({ root: 'element', rowTop: null, rootTop: 120, rootScrollTop: 300 })).toEqual({ kind: 'none' });
  });
  it('keeps today’s scrollIntoView on the window', () => {
    expect(letterJumpPlan({ root: 'window', rowTop: 640, rootTop: 0, rootScrollTop: 0 })).toEqual({ kind: 'intoView' });
  });
  it('scrolls an element root to the row, from its own scroll position', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 640, rootTop: 120, rootScrollTop: 300 })).toEqual({ kind: 'scrollRoot', top: 820 });
  });
  it('scrolls an element root back up to a row above its visible top', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 50, rootTop: 120, rootScrollTop: 300 })).toEqual({ kind: 'scrollRoot', top: 230 });
  });
  it('never asks for a negative top', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 0, rootTop: 120, rootScrollTop: 50 })).toEqual({ kind: 'scrollRoot', top: 0 });
  });
  it('#1019: lands the row under a pinned header, not beneath it', () => {
    expect(letterJumpPlan({ root: 'element', rowTop: 900, rootTop: 0, rootScrollTop: 300, pinnedOffset: 200 }))
      .toEqual({ kind: 'scrollRoot', top: 1000 });
    expect(letterJumpPlan({ root: 'element', rowTop: 100, rootTop: 0, rootScrollTop: 50, pinnedOffset: 200 }))
      .toEqual({ kind: 'scrollRoot', top: 0 });
  });
});
