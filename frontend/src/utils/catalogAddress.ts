/**
 * The catalog's address (#1019 Phase 4). `/browse` is not a page: it lands on Home (`/`) with the catalog in view
 * (`routes/HomeRoute.tsx`). Links, bookmarks, the viewer's catalog-origin close and a song link that failed to
 * open go here. Its own module so `hooks/` and `components/` import it without reaching into `routes/`.
 */
export const CATALOG_ADDRESS = '/browse';

/** The router state the nav's Home tab (and the logo) navigate with: the person tapped Home on purpose. Home
 *  scrolls to the top for it, so a tap while already on Home does not look like nothing. A chart closing back
 *  to `/` and the catalog's address carry no such state. Here, with `CATALOG_ADDRESS`, so `components/` need
 *  not import from `routes/`. */
export const HOME_TAB_STATE = { homeTab: true } as const;

/** True only for an object that says `homeTab: true`. */
export function homeTabFrom(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { homeTab?: unknown }).homeTab === true;
}
