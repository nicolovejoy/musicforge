/**
 * Display mode (#372).
 *
 * "Standalone" is the installed app: the iOS home-screen app (`navigator.standalone`)
 * or any browser running the site as a PWA (`display-mode: standalone`). Two
 * callers read it: the print watch, which reports it, and the auth context,
 * which signs in through the redirect flow there because a popup inside the
 * installed app runs in an in-app sheet that can report a cancel the user
 * never made.
 */

type StandaloneNavigator = Navigator & { standalone?: boolean };

/** The globals are parameters so the check is a pure function to test. */
export function isStandaloneDisplayMode(
  nav: Navigator = navigator,
  matchMedia: ((query: string) => MediaQueryList) | undefined = typeof window === 'undefined'
    ? undefined
    : (query) => window.matchMedia(query),
): boolean {
  try {
    if ((nav as StandaloneNavigator).standalone === true) return true;
    if (!matchMedia) return false;
    return matchMedia('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

/**
 * A Mac desktop or laptop (#537): `Macintosh` in the user agent and no
 * multi-touch screen. iPadOS Safari also reports `Macintosh`, so the touch
 * points tell the two apart (the same split the print watch and the
 * dashboard's device classifier make). Pure: the caller passes
 * `navigator.userAgent` and `navigator.maxTouchPoints`.
 */
export function isMacDesktop(userAgent: string, maxTouchPoints: number): boolean {
  return userAgent.includes('Macintosh') && maxTouchPoints <= 1;
}
