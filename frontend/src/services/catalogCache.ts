// Persistent catalog snapshot via the browser Cache API (#256 camp offline).
//
// The catalog comes from one of two sources, chosen by VITE_CATALOG_SOURCE
// (services/catalogSourceSetting.ts): the route (`api.getCatalog` →
// GET /api/v2/catalog, hooks/useApiCatalogSource.ts) or the Firestore
// listeners on `publishedSongs` and `catalogMeta/current`
// (hooks/useFirestoreCatalogSource.ts). Offline, the route fails, and the
// Firestore listener may hold nothing on a device that never synced, so the
// catalog could be empty, which breaks two things the camp-offline goal needs:
//
//   1. Barstock charts render client-side from their catalog entry — no entry,
//      no render.
//   2. A pre-cached PDF is keyed by `itemFetchSignature`, whose `chartVersion`
//      comes from the song's catalog entry (core_modified + provider include
//      version). If the catalog is absent offline the signature changes and the
//      cached PDF is never found.
//
// So we persist the last good catalog and hydrate from it when neither source
// answers. The copy is written from a successful route response, or from a
// Firestore server snapshot together with the meta doc's providers (never
// without them: rows with no Include version would break point 2). Both
// sources write and read the same single JSON snapshot, so a copy one wrote is
// read by the other.
//
// Fail-soft: when the Cache API is unavailable (private mode, insecure context)
// or throws (quota), every function no-ops and callers keep the network path.

import type { SongSummary } from '@/types/catalog';
import type { ChartProviders } from '@/components/setlistPrefetch';

const CACHE_NAME = 'musicforge-catalog-v1';
const CACHE_KEY = '/__catalog-cache/v1';

export interface CachedCatalog {
  songs: SongSummary[];
  providers?: ChartProviders;
}

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined';
}

export async function putCachedCatalog(snapshot: CachedCatalog): Promise<void> {
  if (!cacheAvailable()) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const body = JSON.stringify(snapshot);
    await cache.put(
      CACHE_KEY,
      new Response(body, { headers: { 'content-type': 'application/json' } }),
    );
  } catch {
    // Quota exceeded or private mode — offline catalog is best-effort.
  }
}

export async function getCachedCatalog(): Promise<CachedCatalog | null> {
  if (!cacheAvailable()) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const response = await cache.match(CACHE_KEY);
    if (!response) return null;
    const parsed = (await response.json()) as CachedCatalog;
    if (!parsed || !Array.isArray(parsed.songs)) return null;
    return parsed;
  } catch {
    return null;
  }
}
