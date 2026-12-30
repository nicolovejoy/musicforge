import { describe, it, expect } from 'vitest';
import { isNavDrawn, isEditorInView, joinBadgeState, joinBadgeLabel, joinBadgeAriaLabel, joinBadgeTopClass, VIEWER_BELOW_PILL_TOP_CLASS } from './joinBadgeLogic';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import { undismissedOffers, withDismissed } from '@/utils/grooveSyncSessionControlLogic';

const session = (leaderId: string, leaderName: string): GrooveSyncSession => ({
  groupId: `g-${leaderId}`,
  sessionId: leaderId,
  leaderId,
  leaderName,
  startedAt: new Date(0),
  lastActivityAt: new Date(0),
  currentSong: null,
  participants: {},
} as unknown as GrooveSyncSession);

const idle = { isLeading: false, isFollowing: false, navDrawn: false, editorInView: false, dialogOpen: false };

describe('joinBadgeState', () => {
  it('is null with nothing joinable', () => {
    expect(joinBadgeState([], idle)).toBeNull();
  });

  it('offers the single joinable session', () => {
    const eric = session('eric', 'Eric');
    expect(joinBadgeState([eric], idle)).toEqual({ kind: 'single', session: eric });
  });

  it('counts two or more as multi', () => {
    const state = joinBadgeState([session('eric', 'Eric'), session('chris', 'Chris')], idle);
    expect(state).toEqual({ kind: 'multi', count: 2 });
  });

  it('hides while following, while leading, and on every page that draws the nav, whose pill carries the offer', () => {
    const eric = session('eric', 'Eric');
    expect(joinBadgeState([eric], { ...idle, isFollowing: true })).toBeNull();
    expect(joinBadgeState([eric], { ...idle, isLeading: true })).toBeNull();
    expect(joinBadgeState([eric], { ...idle, navDrawn: true })).toBeNull();
    expect(joinBadgeState([eric, session('chris', 'Chris')], { ...idle, navDrawn: true })).toBeNull();
  });

  it('the nav is drawn on a page, and not over an open chart or the open SongForge editor', () => {
    expect(isNavDrawn({ viewerOpen: false, songwriterEditing: false })).toBe(true);
    expect(isNavDrawn({ viewerOpen: true, songwriterEditing: false })).toBe(false);
    expect(isNavDrawn({ viewerOpen: false, songwriterEditing: true })).toBe(false);
  });

  // #185: the capsule sat over the editor's own header. No offer while editing.
  it('the SongForge editor is in view while it is open with no chart over it', () => {
    expect(isEditorInView({ viewerOpen: false, songwriterEditing: true })).toBe(true);
    expect(isEditorInView({ viewerOpen: false, songwriterEditing: false })).toBe(false);
    // A chart opened from the editor covers it: that is "over a chart".
    expect(isEditorInView({ viewerOpen: true, songwriterEditing: true })).toBe(false);
    expect(isEditorInView({ viewerOpen: true, songwriterEditing: false })).toBe(false);
  });

  it('draws no offer while the SongForge editor is in view, single or multi', () => {
    const eric = session('eric', 'Eric');
    const chris = session('chris', 'Chris');
    expect(joinBadgeState([eric], { ...idle, editorInView: true })).toBeNull();
    expect(joinBadgeState([eric, chris], { ...idle, editorInView: true })).toBeNull();
  });

  it('comes back when the editor closes, as whatever it would have been', () => {
    const eric = session('eric', 'Eric');
    const chris = session('chris', 'Chris');
    // Closing the editor returns to the drafts list, which draws the nav: the nav pill is the offer there.
    const drafts = { viewerOpen: false, songwriterEditing: false };
    expect(joinBadgeState([eric], { ...idle, navDrawn: isNavDrawn(drafts), editorInView: isEditorInView(drafts) })).toBeNull();
    // Over a chart, with the editor closed or under the chart, the capsule is the offer.
    for (const songwriterEditing of [false, true]) {
      const chart = { viewerOpen: true, songwriterEditing };
      const opts = { ...idle, navDrawn: isNavDrawn(chart), editorInView: isEditorInView(chart) };
      expect(joinBadgeState([eric], opts)).toEqual({ kind: 'single', session: eric });
      expect(joinBadgeState([eric, chris], opts)).toEqual({ kind: 'multi', count: 2 });
    }
  });

  it('the editor changes nothing for someone following or leading: no offer either way', () => {
    const eric = session('eric', 'Eric');
    for (const editorInView of [false, true]) {
      expect(joinBadgeState([eric], { ...idle, isFollowing: true, editorInView })).toBeNull();
      expect(joinBadgeState([eric], { ...idle, isLeading: true, editorInView })).toBeNull();
    }
  });

  it('an offer dismissed before the editor opened stays dismissed after it closes, and one not dismissed is still on offer', () => {
    // The badge is a pure view of the list it is given: the dismissed set is
    // App's, changed only by the X (`withDismissed`), and the editor neither adds to it nor clears it.
    const eric = session('eric', 'Eric');
    const chart = { ...idle, navDrawn: false, editorInView: false };
    const editor = { ...idle, navDrawn: false, editorInView: true };
    const dismissed = withDismissed(new Set(), [eric]);
    for (const opts of [chart, editor, chart]) {
      expect(joinBadgeState(undismissedOffers([eric], dismissed), opts)).toBeNull();
    }
    const none: ReadonlySet<string> = new Set();
    expect(joinBadgeState(undismissedOffers([eric], none), editor)).toBeNull();
    expect(joinBadgeState(undismissedOffers([eric], none), chart)).toEqual({ kind: 'single', session: eric });
  });

  // #418: it used to paint across the top of every sheet and modal.
  it('hides while a dialog is open, single or multi', () => {
    const eric = session('eric', 'Eric');
    const chris = session('chris', 'Chris');
    expect(joinBadgeState([eric], { ...idle, dialogOpen: true })).toBeNull();
    expect(joinBadgeState([eric, chris], { ...idle, dialogOpen: true })).toBeNull();
  });

  it('comes back when the last dialog closes', () => {
    const eric = session('eric', 'Eric');
    expect(joinBadgeState([eric], { ...idle, dialogOpen: false })).toEqual({ kind: 'single', session: eric });
  });
});

describe('joinBadgeLabel', () => {
  it('names the single leader', () => {
    expect(joinBadgeLabel({ kind: 'single', session: session('eric', 'Eric') })).toBe('Eric is leading · Follow');
  });

  it('falls back to Someone when the leader has no name', () => {
    expect(joinBadgeLabel({ kind: 'single', session: session('x', '') })).toBe('Someone is leading · Follow');
  });

  it('counts multiple leaders', () => {
    expect(joinBadgeLabel({ kind: 'multi', count: 3 })).toBe('3 leading · Choose');
  });
});

describe('joinBadgeAriaLabel', () => {
  it('describes the action', () => {
    expect(joinBadgeAriaLabel({ kind: 'single', session: session('eric', 'Eric') })).toBe('Follow Eric');
    expect(joinBadgeAriaLabel({ kind: 'multi', count: 2 })).toBe('Choose a leader');
  });
});

describe('joinBadgeTopClass', () => {
  it('sits below the toolbar pill inside the chart viewer', () => {
    // The pill: 1.5rem from the safe area, then 3.5rem (h-14) + 0.5rem (p-1
    // twice) + 4px of border. The badge must start below its bottom edge.
    // At a 16px root and at the 20px root a large text setting gives.
    const pillBottomPx = (root: number) => (1.5 + 3.5 + 0.5) * root + 4;
    expect(pillBottomPx(16)).toBe(92);
    expect(pillBottomPx(20)).toBe(114);
    expect(joinBadgeTopClass(true)).toBe('top-[6.25rem]');
    expect(joinBadgeTopClass(true)).toBe(VIEWER_BELOW_PILL_TOP_CLASS);
    for (const root of [16, 20]) expect(6.25 * root).toBeGreaterThan(pillBottomPx(root));
  });

  it('sits under the TopNav elsewhere', () => {
    expect(joinBadgeTopClass(false)).toBe('top-14');
  });
});
