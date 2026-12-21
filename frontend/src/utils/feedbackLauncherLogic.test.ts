import { describe, it, expect } from 'vitest';
import { feedbackLauncherVisible, feedbackLauncherOffsetClass,
  feedbackLauncherClearanceClass, type SongViewerKind } from './feedbackLauncherLogic';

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

describe('feedbackLauncherClearanceClass', () => {
  /** A Tailwind spacing class's pixels: `pb-20` and `bottom-20` are both 80. */
  const px = (cls: string) => Number(cls.split('-')[1]) * 4;
  const BUTTON = 56;

  it('keeps more room under the page than the button takes, on an ordinary page', () => {
    for (const pathname of ['/settings', '/history', '/setlists', '/setlist/abc', '/browse']) {
      const pad = feedbackLauncherClearanceClass({ visible: true, pathname });
      expect(pad).toBe('pb-20');
      expect(px(pad)).toBeGreaterThan(px(feedbackLauncherOffsetClass(pathname)) + BUTTON);
    }
  });

  it('keeps more on /songforge, where the button sits higher', () => {
    for (const pathname of ['/songforge', '/songforge/anything']) {
      const pad = feedbackLauncherClearanceClass({ visible: true, pathname });
      expect(pad).toBe('pb-36');
      expect(px(pad)).toBeGreaterThan(px(feedbackLauncherOffsetClass(pathname)) + BUTTON);
    }
  });

  it('leaves Home its plain padding: Home reserves its own room at both widths', () => {
    expect(feedbackLauncherClearanceClass({ visible: true, pathname: '/' })).toBe('pb-4');
  });

  it('leaves the plain padding where there is no button', () => {
    expect(feedbackLauncherClearanceClass({ visible: false, pathname: '/settings' })).toBe('pb-4');
    expect(feedbackLauncherClearanceClass({ visible: false, pathname: '/songforge' })).toBe('pb-4');
  });
});
