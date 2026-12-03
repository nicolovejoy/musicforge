import type { OpenSource } from '@/hooks/songViewerReducer';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';

export { HOME_TAB_STATE, homeTabFrom } from '@/utils/catalogAddress';

/**
 * #1019 Phase 4 (decisions 1, 2 and 7): the catalog's address. `/browse` is not a page any more: it lands on
 * Home (`/`) with the catalog in view, carrying that in router state. Each arrival by the address mounts a
 * fresh Home, so the Home tab (a plain `/`) after it gives a plain Home. These are the pure rules; the route
 * is `HomeRoute.tsx`.
 */

/** The router state Home reads: the person arrived by the catalog's address. */
export interface CatalogInViewState {
  catalogInView: true;
}

/** True only for an object that says `catalogInView: true`. */
export function catalogInViewFrom(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { catalogInView?: unknown }).catalogInView === true;
}

/** The state `/browse` lands on `/` with: what the location carried (an object, else nothing), plus catalogInView. */
export function withCatalogInView(state: unknown): Record<string, unknown> & CatalogInViewState {
  const carried = typeof state === 'object' && state !== null ? (state as Record<string, unknown>) : {};
  return { ...carried, catalogInView: true };
}

/** HomePage's key: `catalog:<locationKey>` for an arrival by the address (each one mounts a fresh Home), else 'home'. */
export function homeMountKey(catalogInView: boolean, locationKey: string): string {
  return catalogInView ? `catalog:${locationKey}` : 'home';
}

/** Closing a chart opened by Enter in Home's box: back to `/`, the typed text and its list under the box. */
export const HOME_RETURN: OpenSource = { from: 'search', returnPath: '/' };

/** Closing a chart opened by a tap on a row of Home's list: with something typed, HOME_RETURN; with nothing
 *  typed, back to the catalog in view. */
export function catalogListReturn(query: string): OpenSource {
  return query.trim() === '' ? { from: 'search', returnPath: CATALOG_ADDRESS } : HOME_RETURN;
}
