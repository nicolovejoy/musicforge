import { useState, useEffect, useCallback } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/firebase';
import { api } from '@/services/api';
import type { SongSummary, Instrument } from '@/types/catalog';
import { trailingDebounce } from '@/utils/debounce';
import type { ChartProviders } from '@/components/setlistPrefetch';
import { getCachedCatalog, putCachedCatalog } from '@/services/catalogCache';
import { nextCatalogStatus, type CatalogStatus } from './catalogStatusLogic';

// A catalog sync rewrites 800+ publishedSongs docs in batches; debounce so a
// burst of snapshot events triggers one refetch instead of one per batch.
const REFETCH_DEBOUNCE_MS = 2000;

/** What a catalog source hands useCatalog: the hosted rows, their providers, and the status. */
export interface CatalogSourceState {
  songs: SongSummary[];
  providers: ChartProviders | undefined;
  status: CatalogStatus;
  retry: () => Promise<void>;
  retrying: boolean;
}

/**
 * The catalog from the route, GET /api/v2/catalog (VITE_CATALOG_SOURCE `api`),
 * refetched when the publishedSongs listener reports a change. Does nothing
 * while `enabled` is false.
 */
export function useApiCatalogSource(
  instrument: Instrument | null | undefined,
  { enabled }: { enabled: boolean },
): CatalogSourceState {
  const [apiCatalog, setApiCatalog] = useState<SongSummary[]>([]);
  const [providers, setProviders] = useState<ChartProviders | undefined>(undefined);
  // What the app is currently showing, and why (#291). The catalog fetch is the
  // liveness signal — there is deliberately no separate health poll.
  const [status, setStatus] = useState<CatalogStatus>('loading');
  const [retrying, setRetrying] = useState(false);

  // Network-first, then persist for offline (#256). On failure — the camp-jam
  // no-internet case — fall back to the last cached snapshot so the catalog is
  // present offline: barstock charts can render and pre-cached PDFs still match
  // their catalog-derived signature. Persisting never runs on the offline path.
  const fetchCatalog = useCallback(async () => {
    try {
      const response = await api.getCatalog();
      setApiCatalog(response.songs);
      setProviders(response.providers);
      setStatus(nextCatalogStatus({ ok: true }));
      void putCachedCatalog({ songs: response.songs, providers: response.providers });
    } catch (err) {
      console.error('Failed to load catalog:', err);
      const cached = await getCachedCatalog();
      if (cached) {
        setApiCatalog(cached.songs);
        setProviders(cached.providers);
      }
      // `cached` distinguishes the two failures that used to look identical:
      // degraded-but-usable vs nothing-to-show. See catalogStatusLogic.ts.
      setStatus(nextCatalogStatus({ ok: false, cached: cached !== null }));
    }
  }, []);

  /**
   * Re-run the fetch on the user's say-so — the affordance an outage state has
   * to offer, since nothing else in the app will try again until the catalog
   * changes in Firestore (which a dead backend cannot report either).
   * `retrying` is separate from `status` so the visible state does not flicker
   * back through 'loading' on every attempt.
   */
  const retry = useCallback(async () => {
    setRetrying(true);
    try {
      await fetchCatalog();
    } finally {
      setRetrying(false);
    }
  }, [fetchCatalog]);

  // Fetch full catalog for navigation (Spin + alphabetical browsing)
  useEffect(() => {
    if (!enabled || !instrument) return;
    void fetchCatalog();
  }, [enabled, instrument, fetchCatalog]);

  // Live refresh: listen for publishedSongs changes in Firestore
  useEffect(() => {
    if (!enabled || !instrument) return;
    const q = query(
      collection(db, 'publishedSongs'),
      where('audiences', 'array-contains', 'public')
    );
    // Skip the initial snapshot (we already fetched), only re-fetch on changes
    let isFirst = true;
    const refetch = trailingDebounce(fetchCatalog, REFETCH_DEBOUNCE_MS);
    const unsub = onSnapshot(q, () => {
      if (isFirst) { isFirst = false; return; }
      refetch.call();
    });
    return () => {
      refetch.cancel();
      unsub();
    };
  }, [enabled, instrument, fetchCatalog]);

  return { songs: apiCatalog, providers, status, retry, retrying };
}
