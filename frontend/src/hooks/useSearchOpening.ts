import { useCallback, useState } from 'react';
import { SEARCH_CLOSED, searchOpening, type SearchOpening } from '@/components/searchOverlayLogic';

/** The catalog search's open state and the text it opens with (#940), kept as
 *  one value so an opening can never pick up the text of the one before it.
 *  `openSearch()` opens it empty; `openSearch('spring')` opens it holding that. */
export function useSearchOpening() {
  const [opening, setOpening] = useState<SearchOpening>(SEARCH_CLOSED);
  const openSearch = useCallback((query?: string) => setOpening(searchOpening(query)), []);
  const closeSearch = useCallback(() => setOpening(SEARCH_CLOSED), []);
  return { open: opening.open, initialQuery: opening.initialQuery, openSearch, closeSearch };
}
