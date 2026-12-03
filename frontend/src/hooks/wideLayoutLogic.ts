// #1019: the one width read behind wide Home (two panes at 1024 px and up).
// A MediaQueryList `change` subscription, not a resize listener: it fires only
// when the width crosses the breakpoint, so a window drag or an iPad rotation
// re-renders once, not on every pixel (decision 4 of the Phase 2 plan).

/** Tailwind's `lg` (default screens; tailwind.config.js overrides none): the two-pane Home (#1019). */
export const WIDE_LAYOUT_QUERY = '(min-width: 1024px)';

export type MatchMediaLike = (
  query: string,
) => Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>;

// Resolved when called, not when the module loads, so a stub set later is seen
// (as utils/displayMode.ts does). No window or no matchMedia throws, and the
// callers below turn that into false.
const browserMatchMedia: MatchMediaLike = (query) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    throw new Error('no matchMedia');
  }
  return window.matchMedia(query);
};

/** True at 1024 px and up. No matchMedia (SSR, an old test env) or a throw: false. */
export function readWideLayout(matchMedia: MatchMediaLike = browserMatchMedia): boolean {
  try {
    return matchMedia(WIDE_LAYOUT_QUERY).matches;
  } catch {
    return false;
  }
}

/** Calls `onChange` when the answer flips (MediaQueryList `change`, not resize). Returns the unsubscribe. */
export function subscribeWideLayout(
  onChange: () => void,
  matchMedia: MatchMediaLike = browserMatchMedia,
): () => void {
  try {
    const mql = matchMedia(WIDE_LAYOUT_QUERY);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  } catch {
    return () => {};
  }
}
