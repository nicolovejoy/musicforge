/**
 * Which source the browser reads the catalog from: the catalog rows, the
 * Include versions and the chart-options registry come either from Firestore
 * (`publishedSongs` and `catalogMeta/current`) or from the Fly routes
 * (`/api/v2/catalog`, `/api/v2/chart-options-registry`).
 *
 * Vercel sets VITE_CATALOG_SOURCE per environment at build time. e2e is always
 * `api`, because its specs mock the route. Lane 5 of the Fly retirement
 * (docs/superpowers/specs/2026-11-10-retire-fly-design.md, section 5) deletes
 * this setting together with the `api` branch.
 */

export type CatalogSource = 'api' | 'firestore';

/** Flipped to Firestore 2026-11-13 (Task 11); reverting this line is the way back until lane 5. */
export const DEFAULT_CATALOG_SOURCE: CatalogSource = 'firestore';

/**
 * e2e always reads the route (its specs mock /api/v2/catalog). Then a known
 * value, trimmed and case-folded. Anything else, unset included, is the default.
 */
export function parseCatalogSource(raw: unknown, mode: string | undefined): CatalogSource {
  if (mode === 'e2e') return 'api';
  if (typeof raw !== 'string') return DEFAULT_CATALOG_SOURCE;
  const value = raw.trim().toLowerCase();
  if (value === 'api' || value === 'firestore') return value;
  return DEFAULT_CATALOG_SOURCE;
}

/** Read once at module load: a build-time constant, like IS_E2E. */
export const CATALOG_SOURCE: CatalogSource = parseCatalogSource(
  import.meta.env.VITE_CATALOG_SOURCE,
  import.meta.env.MODE,
);
