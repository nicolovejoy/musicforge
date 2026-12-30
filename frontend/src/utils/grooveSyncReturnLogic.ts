/** Return to a minimized Groove Sync session (#825) — pure logic and copy.
 *
 *  A follower who Minimizes the follower view and opens their own chart used
 *  to lose the way back: Return lived only in TopNav, which a full-screen
 *  viewer covers. One control (`ReturnToSessionButton`) sits in both
 *  viewers' toolbars (on a page it is a row of TopNav's session control, #179), and every word it says comes from here.
 */

export const RETURN_TO_SESSION_COPY = {
  /** The viewer ⋯ menu row, where the control folds at narrow widths, and
   *  the row in TopNav's session control (#179). */
  menuText: 'Return to session',
} as const;

/** The control's full name (tooltip, accessible name in the viewers). */
export function returnButtonLabel(leaderName: string | undefined): string {
  return leaderName ? `Return to ${leaderName}'s session` : RETURN_TO_SESSION_COPY.menuText;
}

/** Shown only while following with the follower view minimized. */
export function showReturnToSession(isFollowing: boolean | undefined, showFollowerView: boolean | undefined): boolean {
  return Boolean(isFollowing && !showFollowerView);
}
