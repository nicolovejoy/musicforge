import { useState, useMemo, useCallback, useDeferredValue } from 'react';
import type { SongSummary } from '@/types/catalog';
import { filterCatalogRows, publicDomainFilterAvailable } from '@/components/browseFilterLogic';
import { readBrowseSortMode, writeBrowseSortMode, type BrowseSortMode } from '@/components/browseSortLogic';

/**
 * Client-side song browser with instant filtering.
 * Uses the in-memory catalog instead of server-side search.
 */
export function useSongBrowser(catalog: SongSummary[]) {
  const [searchQuery, setSearchQuery] = useState('');
  // #591: show only the public-domain set. Session-only, like the search query.
  const [publicDomainOnly, setPublicDomainOnly] = useState(false);
  const publicDomainAvailable = useMemo(() => publicDomainFilterAvailable(catalog), [catalog]);
  // #882: Title or Recently added, kept per device.
  const [sortMode, setSortModeState] = useState<BrowseSortMode>(() => readBrowseSortMode());
  const setSortMode = useCallback((mode: BrowseSortMode) => {
    setSortModeState(mode);
    writeBrowseSortMode(mode);
  }, []);

  // #1019: the list follows a deferred query so keystrokes never wait on hundreds of cards.
  const shownQuery = useDeferredValue(searchQuery);

  const allSongs = useMemo(
    () => filterCatalogRows(catalog, { query: shownQuery, publicDomainOnly, sortMode }),
    [catalog, shownQuery, publicDomainOnly, sortMode],
  );

  // The rows the live (typed) query shows, through the same filter. Enter reads this, so it can
  // never open a row from before the last keystroke while `allSongs` still lags.
  const rowsForTypedQuery = useCallback(
    () => filterCatalogRows(catalog, { query: searchQuery, publicDomainOnly, sortMode }),
    [catalog, searchQuery, publicDomainOnly, sortMode],
  );

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  return {
    searchQuery,
    setSearchQuery: handleSearch,
    publicDomainAvailable,
    publicDomainOnly: publicDomainOnly && publicDomainAvailable,
    setPublicDomainOnly,
    sortMode,
    setSortMode,
    /** The query `allSongs` is filtered by: `useDeferredValue(searchQuery)` (#1019: keystrokes never wait on the list). */
    shownQuery,
    allSongs,
    rowsForTypedQuery,
    isLoading: catalog.length === 0,
    page: 0,
  };
}
