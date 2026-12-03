import type { GrooveSyncSession } from '@/services/grooveSyncService';

/** #382: the join BADGE replaces the blocking join modal. It is a pure view
 *  of the joinable-session list — no dismissed state anywhere. It clears
 *  when the user follows, starts leading, or the list empties (session
 *  ended / leader stale — `joinableSessions` already applies the 2-minute
 *  liveness rule). Home lists live sessions itself, so it is suppressed
 *  there. */
export type JoinBadgeState =
  | { kind: 'single'; session: GrooveSyncSession }
  | { kind: 'multi'; count: number }
  | null;

export function joinBadgeState(
  joinable: readonly GrooveSyncSession[],
  opts: {
    isLeading: boolean;
    isFollowing: boolean;
    onHome: boolean;
    /** #418: the badge is `fixed z-50` and mounted after `<Routes>`, so DOM
     *  order painted it over every modal that shares that layer. It hides
     *  while any dialog is on the modal stack rather than moving layers: a
     *  lower z would fight the viewers' own z-[60..100] chrome, and a badge
     *  you cannot tap under a backdrop is noise anyway. */
    dialogOpen: boolean;
  },
): JoinBadgeState {
  if (opts.isLeading || opts.isFollowing || opts.onHome || opts.dialogOpen) return null;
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

/** Vertical slot: under the fixed TopNav on ordinary pages; hugging the top
 *  edge inside the chart viewer, where the toolbar row starts at 4.5rem and
 *  the badge must end above it (#382 follow-up). */
export function joinBadgeTopClass(inViewer: boolean): string {
  return inViewer ? 'top-2' : 'top-14';
}

/** #554: the badge's button is the only tap target it has, so it carries
 *  its own minimum hit size (44x44 CSS px, matching iOS/Android touch
 *  guidance) and a bump in type size over the old `text-sm`. Applies at
 *  every width — there's no reason a mouse user gets smaller type. */
export const JOIN_BADGE_TAP_CLASS = 'min-h-[44px] min-w-[44px] text-base';
