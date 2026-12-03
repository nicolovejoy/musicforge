// Which frame the four public pages (/about, /how-it-works, /privacy, /terms)
// are drawn in. Pure and Firebase-free, so PublicPageShell, the feedback
// launcher rule, the top nav and App.tsx can all import it.
//
//   'app'   a signed-in person with a profile and instrument: the page renders
//           inside the normal app (TopNav, the app's <main>).
//   'light' everyone else: the standalone light shell, returned before the
//           auth spinner and the sign-in wall, so it needs no Firebase round
//           trip. That covers signed out, sign-in not yet known, a known user
//           whose profile is still loading, and a known user with no profile
//           yet (onboarding), who must still be able to read the pages.

export type PublicPageId = 'about' | 'how-it-works' | 'privacy' | 'terms';

export type PublicPageFrame = 'app' | 'light';

const PATH_TO_PAGE: Record<string, PublicPageId> = {
  '/about': 'about',
  '/how-it-works': 'how-it-works',
  '/privacy': 'privacy',
  '/terms': 'terms',
};

/** The public page a pathname names, or null for any other route. One trailing
 *  slash is tolerated, as the router tolerates it: `/about/` is the About page. */
export function publicPageForPath(pathname: string): PublicPageId | null {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return PATH_TO_PAGE[path] ?? null;
}

export function isPublicPagePath(pathname: string): boolean {
  return publicPageForPath(pathname) !== null;
}

/** 'app' only once the user, profile and instrument are all present: the same
 *  three things the app shell's own guards wait for in App.tsx. */
export function publicPageFrame(state: { user: unknown; profile: unknown; instrument: unknown }): PublicPageFrame {
  return state.user && state.profile && state.instrument ? 'app' : 'light';
}
