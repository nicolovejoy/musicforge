import { useCallback, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { SEARCH_CLOSED, searchOpening, type SearchOpening } from '@/components/searchOverlayLogic';

/** The catalog search's open state and the text it opens with (#940), kept as
 *  one value so an opening can never pick up the text of the one before it.
 *  `openSearch()` opens it empty; `openSearch('spring')` opens it holding that.
 *
 *  An opening belongs to the page it was made on (ruled 2026-12-26): when the
 *  path changes, by a link or the browser's Back or Forward, it closes, and
 *  coming back does not reopen it. A change of the query string alone is the
 *  same page. */
export function useSearchOpening() {
  const { pathname } = useLocation();
  const [opening, setOpening] = useState<SearchOpening>(SEARCH_CLOSED);
  // Closed while rendering, not in an effect, so the page arrived at never
  // paints with the search of the page before over it.
  const [openedOn, setOpenedOn] = useState(pathname);
  if (openedOn !== pathname) {
    setOpenedOn(pathname);
    setOpening(SEARCH_CLOSED);
  }
  const openSearch = useCallback((query?: string) => setOpening(searchOpening(query)), []);
  const closeSearch = useCallback(() => setOpening(SEARCH_CLOSED), []);
  return { open: opening.open, initialQuery: opening.initialQuery, openSearch, closeSearch };
}
