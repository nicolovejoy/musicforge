// When a new deploy's service worker takes over, the page on screen is still
// the old app: the worker served the saved shell and fetched the new one behind
// it. Reloading puts the new app on screen on the first load after a deploy
// instead of the second. It is only done to a page nobody is using yet.

/** A new worker that takes over later than this after the page loaded leaves the page alone. */
export const SHELL_RELOAD_WINDOW_MS = 60_000;
/** No second reload within this long of our own: a deploy that keeps "updating" cannot loop the page. */
export const SHELL_RELOAD_GAP_MS = 5 * 60_000;

export interface ShellReloadState {
  /** The person has tapped, clicked or typed since the page loaded. */
  interacted: boolean;
  msSinceLoad: number;
  pathname: string;
  /** Time since this tab last reloaded itself for a new shell; null when it never has. */
  msSinceLastReload: number | null;
}

/** Whether to reload for a new app shell: only a page that just loaded, that the person has not touched, that is
 *  not a chart's address (a reload mid-tune loses the page), and that did not just reload itself. */
export function shouldReloadForNewShell(s: ShellReloadState): boolean {
  if (s.interacted) return false;
  if (s.msSinceLoad > SHELL_RELOAD_WINDOW_MS) return false;
  if (s.pathname.startsWith('/song/')) return false;
  if (s.msSinceLastReload !== null && s.msSinceLastReload < SHELL_RELOAD_GAP_MS) return false;
  return true;
}
