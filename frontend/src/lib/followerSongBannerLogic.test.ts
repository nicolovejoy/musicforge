import { describe, it, expect } from 'vitest';
import {
  isSongChangeBannerActive,
  shouldTriggerSongChangeBanner,
  SONG_CHANGE_BANNER_MS,
} from './followerSongBannerLogic';

describe('shouldTriggerSongChangeBanner', () => {
  it('does not fire on initial mount/join with no song (null -> null)', () => {
    expect(shouldTriggerSongChangeBanner(null, null)).toBe(false);
  });

  it('fires when joining a session that already has a song loaded (null -> song)', () => {
    expect(shouldTriggerSongChangeBanner(null, 'Blue Bossa\u0000c')).toBe(true);
  });

  it('fires on an ordinary song change (song -> different song)', () => {
    expect(
      shouldTriggerSongChangeBanner('Blue Bossa\u0000c', 'Autumn Leaves\u0000g')
    ).toBe(true);
  });

  it('does not fire when the identity is unchanged (same song re-broadcast)', () => {
    expect(shouldTriggerSongChangeBanner('Blue Bossa\u0000c', 'Blue Bossa\u0000c')).toBe(
      false
    );
  });

  it('fires on a key change to the same title (identity includes key)', () => {
    expect(
      shouldTriggerSongChangeBanner('Blue Bossa\u0000c', 'Blue Bossa\u0000ef')
    ).toBe(true);
  });

  it('does not fire when the song goes away (song -> null)', () => {
    expect(shouldTriggerSongChangeBanner('Blue Bossa\u0000c', null)).toBe(false);
  });
});

describe('isSongChangeBannerActive', () => {
  it('is active immediately after the trigger', () => {
    expect(isSongChangeBannerActive(1000, 1000)).toBe(true);
  });

  it('is active just before the window elapses', () => {
    expect(isSongChangeBannerActive(1000, 1000 + SONG_CHANGE_BANNER_MS - 1)).toBe(true);
  });

  it('expires exactly at the window boundary', () => {
    expect(isSongChangeBannerActive(1000, 1000 + SONG_CHANGE_BANNER_MS)).toBe(false);
  });

  it('is expired well past the window', () => {
    expect(isSongChangeBannerActive(1000, 1000 + SONG_CHANGE_BANNER_MS + 5000)).toBe(
      false
    );
  });

  it('is never active with no trigger recorded', () => {
    expect(isSongChangeBannerActive(null, 999999)).toBe(false);
  });

  it('rapid re-trigger resets the window to the LATEST trigger, not the first', () => {
    // First trigger at t=0 would expire at t=4000. A rapid second song change
    // re-arms at t=1000 — the window must now extend to t=5000, not stay
    // anchored to the original t=4000 deadline (that would be "stacked"
    // rather than "reset").
    const firstTrigger = 0;
    const secondTrigger = 1000;

    // Still active well past the FIRST trigger's would-be deadline, because
    // the second trigger reset the clock.
    expect(isSongChangeBannerActive(secondTrigger, 4500)).toBe(true);
    // But expired once the SECOND trigger's own window elapses.
    expect(isSongChangeBannerActive(secondTrigger, 5000)).toBe(false);

    // Sanity: the stacked (wrong) behavior would have already expired by
    // 4500 if still anchored to the first trigger.
    expect(isSongChangeBannerActive(firstTrigger, 4500)).toBe(false);
  });
});
