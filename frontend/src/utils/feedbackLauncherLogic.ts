import { isPublicPagePath } from './publicPageFrameLogic';

// #391: pure visibility rule for the fixed bottom-right feedback launcher
// (ruling 3 — navigation pages only, never inside a viewer or the Groove
// Sync full-screen follower view). App.tsx has no render-test precedent, so
// this is extracted and tested the same way joinBadgeLogic.ts's
// joinBadgeState already is for the join badge.

export type SongViewerKind = 'pdf' | 'barstock' | null;

// #391 finding 4: the printable setlist route (App.tsx's
// "/setlist/:id/print") renders the launcher into the print output — this
// is the predicate side of the fix; FeedbackLauncher.tsx's wrapper also gets
// a `print:hidden` class as a second, independent guard against a route
// added later that forgets to check this.
const PRINT_ROUTE_RE = /^\/setlist\/[^/]+\/print(?:\/|$)/;

export function feedbackLauncherVisible(opts: {
  viewerKind: SongViewerKind;
  isFollowing: boolean;
  showFollowerView: boolean;
  pathname: string;
}): boolean {
  if (opts.viewerKind !== null) return false;
  if (opts.isFollowing && opts.showFollowerView) return false;
  if (PRINT_ROUTE_RE.test(opts.pathname)) return false;
  // The four public pages (About, How it works, Privacy, Terms) open inside
  // the app for a signed-in person, and their footer already offers Send
  // feedback; a second, floating one would sit over that footer.
  if (isPublicPagePath(opts.pathname)) return false;
  return true;
}

// #391 finding 3: the Songwriter view's metronome floating control
// (SongwriterView.tsx) occupies the same fixed bottom-4/right-4 box the
// launcher does, both at z-40/z-50. Raise the launcher out of the way on
// /songforge routes rather than adding a route allowlist to the launcher's
// own visibility rule (ruling 3 wants it visible on every navigation page,
// including SongForge).
export function feedbackLauncherOffsetClass(pathname: string): string {
  return pathname.startsWith('/songforge') ? 'bottom-20' : 'bottom-4';
}
