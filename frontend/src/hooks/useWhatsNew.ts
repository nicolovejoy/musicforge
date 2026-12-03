import { useState, useMemo, useCallback, useEffect } from 'react';
import type { SongSummary } from '@/types/catalog';
import { buildState, computeChanges } from './whatsNewLogic';
export type { CatalogChanges } from './whatsNewLogic';

const STORAGE_KEY = 'musicforge_known_catalog';

/**
 * Track new and modified songs since the user last checked.
 *
 * Stores a map of { songTitle: core_modified } in localStorage.
 * On each catalog load, diffs against the stored state to find
 * new and updated songs.
 */
export function useWhatsNew(catalog: SongSummary[]) {
  const [version, setVersion] = useState(0);

  // Seed localStorage on first visit (no side effects in useMemo)
  useEffect(() => {
    if (catalog.length === 0) return;
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored || stored === '{}') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(buildState(catalog)));
    }
  }, [catalog]);

  const changes = useMemo(() => {
    void version;
    if (catalog.length === 0) return { newSongs: [], updatedSongs: [] };

    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored || stored === '{}') return { newSongs: [], updatedSongs: [] };

    const knownState: Record<string, string> = JSON.parse(stored);
    return computeChanges(catalog, knownState);
  }, [catalog, version]);

  const markAsSeen = useCallback(() => {
    if (catalog.length === 0) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(buildState(catalog)));
    setVersion(v => v + 1);
  }, [catalog]);

  const hasUpdates = changes.newSongs.length > 0 || changes.updatedSongs.length > 0;

  return { changes, hasUpdates, markAsSeen };
}
