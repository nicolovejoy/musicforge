import type { GrooveSyncSession } from '@/services/grooveSyncService';

/** #382: the join BADGE replaces the blocking join modal. It is a pure view
 *  of the list it is given: the joinable sessions less the dismissed offers
 *  (#178, `undismissedOffers`). It clears
 *  when the user follows, starts leading, or the list empties (session
 *  ended / leader stale — `joinableSessions` already applies the 2-minute
 *  liveness rule). It shows only over a chart: on a page with the nav, the
 *  nav's session pill is the offer, and a capsule there covered the page's
 *  own buttons; in the open SongForge editor, which draws no nav, no offer is
 *  drawn at all (#185, `isEditorInView`). */

/** Whether TopNav is drawn: on every page, and not over an open chart or the
 *  open SongForge editor. App mounts TopNav by this, and the badge yields by it. */
export function isNavDrawn(at: { viewerOpen: boolean; songwriterEditing: boolean }): boolean {
  return !at.viewerOpen && !at.songwriterEditing;
}

/** #185: whether the SongForge editor is what the user is looking at: open,
 *  with no chart over it. The capsule sat on the editor's own header there,
 *  so no offer is drawn while editing; it is back when the editor closes (the
 *  nav pill on the drafts list). A chart opened from the editor covers it,
 *  and is "over a chart" like any other. */
export function isEditorInView(at: { viewerOpen: boolean; songwriterEditing: boolean }): boolean {
  return at.songwriterEditing && !at.viewerOpen;
}

export type JoinBadgeState =
  | { kind: 'single'; session: GrooveSyncSession }
  | { kind: 'multi'; count: number }
  | null;

export function joinBadgeState(
  joinable: readonly GrooveSyncSession[],
  opts: {
    isLeading: boolean;
    isFollowing: boolean;
    /** `isNavDrawn`: the nav's session pill carries the offer there. */
    navDrawn: boolean;
    /** `isEditorInView`: no offer while editing in SongForge (#185). This only
     *  hides: a dismissal lives in the list the caller passes, untouched here. */
    editorInView: boolean;
    /** #418: the badge is `fixed z-50` and mounted after `<Routes>`, so DOM
     *  order painted it over every modal that shares that layer. It hides
     *  while any dialog is on the modal stack rather than moving layers: a
     *  lower z would fight the viewers' own z-[60..100] chrome, and a badge
     *  you cannot tap under a backdrop is noise anyway. */
    dialogOpen: boolean;
  },
): JoinBadgeState {
  if (opts.isLeading || opts.isFollowing || opts.navDrawn || opts.editorInView || opts.dialogOpen) return null;
  if (joinable.length === 0) return null;
  if (joinable.length === 1) return { kind: 'single', session: joinable[0] };
  return { kind: 'multi', count: joinable.length };
}

export function joinBadgeLabel(state: Exclude<JoinBadgeState, null>): string {
  if (state.kind === 'single') {
    return `${state.session.leaderName || 'Someone'} is leading · Follow`;
  }
  return `${state.count} leading · Choose`;
}

export function joinBadgeAriaLabel(state: Exclude<JoinBadgeState, null>): string {
  if (state.kind === 'single') return `Follow ${state.session.leaderName || 'Someone'}`;
  return 'Choose a leader';
}

/** Vertical slot: under the fixed TopNav on ordinary pages; below the
 *  toolbar pill inside the chart viewer (#382 follow-up). Since 2026-12-08
 *  (round 2) the pill starts 24px (1.5rem) below the safe area and is 68px
 *  tall (a 56px button, 4px padding and a 2px border each side), so it
 *  covers 24 to 92px, in the PDF viewer and, since PR 2, in BarStock (the
 *  shared ViewerToolbar); the badge starts 8px under it, at 100px (6.25rem).
 *  The old `top-2` ended above a pill at 4.5rem, which no longer exists. The PDF viewer's
 *  key capsule (KeyChangeCapsule) takes the same slot,
 *  VIEWER_BELOW_PILL_TOP_CLASS, so the two still share one place. */
export const VIEWER_BELOW_PILL_TOP_CLASS = 'top-[6.25rem]';

export function joinBadgeTopClass(inViewer: boolean): string {
  return inViewer ? VIEWER_BELOW_PILL_TOP_CLASS : 'top-14';
}

/** #554: the badge's button is the only tap target it has, so it carries
 *  its own minimum hit size (44x44 CSS px, matching iOS/Android touch
 *  guidance) and a bump in type size over the old `text-sm`. Applies at
 *  every width — there's no reason a mouse user gets smaller type. */
export const JOIN_BADGE_TAP_CLASS = 'min-h-[44px] min-w-[44px] text-base';
