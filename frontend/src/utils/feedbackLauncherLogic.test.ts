import { describe, it, expect } from 'vitest';
import { feedbackLauncherVisible, feedbackLauncherOffsetClass, type SongViewerKind } from './feedbackLauncherLogic';

const base: { viewerKind: SongViewerKind; isFollowing: boolean; showFollowerView: boolean; pathname: string } = {
  viewerKind: null,
  isFollowing: false,
  showFollowerView: false,
  pathname: '/browse',
};

describe('feedbackLauncherVisible (#391 ruling 3)', () => {
  it('shows on an ordinary navigation page', () => {
    expect(feedbackLauncherVisible(base)).toBe(true);
  });

  it('hides inside the PDF viewer', () => {
    expect(feedbackLauncherVisible({ ...base, viewerKind: 'pdf' })).toBe(false);
  });

  it('hides inside the barstock viewer', () => {
    expect(feedbackLauncherVisible({ ...base, viewerKind: 'barstock' })).toBe(false);
  });

  it('hides in the Groove Sync full-screen follower view', () => {
    expect(feedbackLauncherVisible({ ...base, isFollowing: true, showFollowerView: true })).toBe(false);
  });

  it('shows while following but browsing away (return-banner state), with no viewer open', () => {
    expect(feedbackLauncherVisible({ ...base, isFollowing: true, showFollowerView: false })).toBe(true);
  });

  it('hides on the printable setlist route (#391 finding 4) — it renders in the print output otherwise', () => {
    expect(feedbackLauncherVisible({ ...base, pathname: '/setlist/abc123/print' })).toBe(false);
  });

  it.each(['/about', '/how-it-works', '/privacy', '/terms', '/about/', '/how-it-works/', '/privacy/', '/terms/'])(
    'hides on %s, whose footer already carries Send feedback',
    (pathname) => {
      expect(feedbackLauncherVisible({ ...base, pathname })).toBe(false);
    },
  );

  it('shows on the setlist detail route (not the print sub-route)', () => {
    expect(feedbackLauncherVisible({ ...base, pathname: '/setlist/abc123' })).toBe(true);
  });
});

describe('feedbackLauncherOffsetClass (#391 finding 3)', () => {
  it('uses the default bottom-4 offset on an ordinary page', () => {
    expect(feedbackLauncherOffsetClass('/browse')).toBe('bottom-4');
  });

  it('raises to bottom-20 on /songforge routes to clear the Songwriter metronome FAB', () => {
    expect(feedbackLauncherOffsetClass('/songforge')).toBe('bottom-20');
  });

  it('raises to bottom-20 on a nested /songforge path too', () => {
    expect(feedbackLauncherOffsetClass('/songforge/anything')).toBe('bottom-20');
  });

  it('does not match a route that merely contains "songforge" mid-path', () => {
    expect(feedbackLauncherOffsetClass('/browse/songforge-tag')).toBe('bottom-4');
  });
});
