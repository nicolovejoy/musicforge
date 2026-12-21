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

// The room <main> keeps under its content, as a bottom-padding class, so a page scrolled to its end has no
// control under the launcher (56 px tall, at `feedbackLauncherOffsetClass`): the button's top edge is 72 px
// above the window's bottom edge (136 px on /songforge), and the padding is 8 px more than that. Mid-scroll
// a row can pass under the button, as under any floating button.
//   - No launcher on the page (a viewer, the follower view, print, the public pages): the plain 16 px.
//   - Home reserves its own room at both widths (homeFrameLogic.ts: the narrow frame's `pb-16`, the wide
//     catalog pane's), and wide Home's <main> is exactly one screen tall: the plain 16 px there too.
export const MAIN_BOTTOM_PAD_CLASS = 'pb-4';
export function feedbackLauncherClearanceClass(opts: { visible: boolean; pathname: string }): string {
  if (!opts.visible || opts.pathname === '/') return MAIN_BOTTOM_PAD_CLASS;
  return feedbackLauncherOffsetClass(opts.pathname) === 'bottom-20' ? 'pb-36' : 'pb-20';
}
