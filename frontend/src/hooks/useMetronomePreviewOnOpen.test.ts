// @vitest-environment happy-dom
//
// Features plan 2026-09-25: shared preview-on-open hook (Task 9). Rules are
// pinned in metronomeReducer.test.ts (previewStartForOpen); this file pins
// the "once per song open" / "wait for tempo" / "wait for profile" state
// machine the hook adds on top.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import {
  useMetronomePreviewOnOpen,
  type MetronomePreviewOnOpenInput,
} from './useMetronomePreviewOnOpen';

const startPreview = vi.fn();

beforeEach(() => {
  startPreview.mockClear();
});

function run(overrides: Partial<MetronomePreviewOnOpenInput> = {}) {
  const initialProps: MetronomePreviewOnOpenInput = {
    songKey: 'Lush Life',
    tempoBpm: 132,
    timeSignature: '3/4',
    isFollowing: false,
    metronomePreview: { audio: true, measures: 2 },
    profileLoading: false,
    startPreview,
    ...overrides,
  };
  return renderHook((p: MetronomePreviewOnOpenInput) => useMetronomePreviewOnOpen(p), {
    initialProps,
  });
}

describe('useMetronomePreviewOnOpen', () => {
  it('starts exactly once with the resolved request', () => {
    run();
    expect(startPreview).toHaveBeenCalledTimes(1);
    expect(startPreview).toHaveBeenCalledWith({
      measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '3/4',
    });
  });

  it('a tempo change on the same song does not start again', () => {
    const { rerender } = run();
    startPreview.mockClear();
    rerender({
      songKey: 'Lush Life',
      tempoBpm: 140,
      timeSignature: '3/4',
      isFollowing: false,
      metronomePreview: { audio: true, measures: 2 },
      profileLoading: false,
      startPreview,
    });
    expect(startPreview).not.toHaveBeenCalled();
  });

  it('a new songKey starts again, with the new song tempo', () => {
    const { rerender } = run();
    startPreview.mockClear();
    rerender({
      songKey: 'Autumn Leaves',
      tempoBpm: 100,
      timeSignature: '4/4',
      isFollowing: false,
      metronomePreview: { audio: true, measures: 2 },
      profileLoading: false,
      startPreview,
    });
    expect(startPreview).toHaveBeenCalledTimes(1);
    expect(startPreview).toHaveBeenCalledWith({
      measures: 2, audio: true, visual: false, bpm: 100, timeSignature: '4/4',
    });
  });

  it('no tempo at open: nothing; once the tempo arrives it starts once', () => {
    const { rerender } = run({ tempoBpm: null });
    expect(startPreview).not.toHaveBeenCalled();
    rerender({
      songKey: 'Lush Life',
      tempoBpm: 120,
      timeSignature: '3/4',
      isFollowing: false,
      metronomePreview: { audio: true, measures: 2 },
      profileLoading: false,
      startPreview,
    });
    expect(startPreview).toHaveBeenCalledTimes(1);
  });

  it('profileLoading true: nothing; rerender false starts once', () => {
    const { rerender } = run({ profileLoading: true });
    expect(startPreview).not.toHaveBeenCalled();
    rerender({
      songKey: 'Lush Life',
      tempoBpm: 132,
      timeSignature: '3/4',
      isFollowing: false,
      metronomePreview: { audio: true, measures: 2 },
      profileLoading: false,
      startPreview,
    });
    expect(startPreview).toHaveBeenCalledTimes(1);
  });

  it('prefs resolve to off: nothing, and the song counts as previewed', () => {
    const { rerender } = run({ metronomePreview: undefined });
    expect(startPreview).not.toHaveBeenCalled();
    rerender({
      songKey: 'Lush Life',
      tempoBpm: 132,
      timeSignature: '3/4',
      isFollowing: false,
      metronomePreview: { audio: true, measures: 2 },
      profileLoading: false,
      startPreview,
    });
    expect(startPreview).not.toHaveBeenCalled();
  });

  it('isFollowing true: nothing (and the song counts as previewed)', () => {
    const { rerender } = run({ isFollowing: true });
    expect(startPreview).not.toHaveBeenCalled();
    rerender({
      songKey: 'Lush Life',
      tempoBpm: 132,
      timeSignature: '3/4',
      isFollowing: false,
      metronomePreview: { audio: true, measures: 2 },
      profileLoading: false,
      startPreview,
    });
    expect(startPreview).not.toHaveBeenCalled();
  });
});
