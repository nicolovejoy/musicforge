import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { SongSummary, Instrument } from '@/types/catalog';
import { SongListItem } from './SongListItem';
import { SongVersionsDialog } from './SongVersionsDialog';
import { getBrowseNavAction } from './browseNavigationLogic';
import { hasCommandModifier } from '@/utils/keyModifiers';
import { usePreferredVersion } from '@/hooks/usePreferredVersion';
import { groupSongs, type SongGroup } from '@/utils/songVersionsLogic';

interface SongListProps {
  songs: SongSummary[];
  searchQuery: string;
  instrument: Instrument;
  /** #404 code review: the one "open this song" entry point (useSongViewer's
   *  openBrowseSong) — resolves the preferred key itself; pass an explicit
   *  key for a key-chip tap. Replaces the old onOpenPdfUrl/onOpenBarstock
   *  pair so Browse can't grow a second copy of that resolution. */
  onOpenSong: (song: SongSummary, explicitKey?: string) => Promise<unknown>;
  /** A chart or the Groove Sync follower view is up over the list: the arrow
   *  keys, Enter and Escape are its viewer's, so the list's stand down. */
  chartOpen?: boolean;
}

// memo: Home hosts this list, and App re-renders on every tick of unrelated state; the list
// draws hundreds of rows and should draw again only when its own props change.
export const SongList = memo(function SongList({ songs, searchQuery, instrument, onOpenSong, chartOpen = false }: SongListProps) {
  // One card per song (chart import Phase 3): a tap opens the preferred version (`pick`, the one ranking
  // rule, which Home's Enter and New setlist share), and "N versions" opens the chooser for the rest.
  const groups = useMemo(() => groupSongs(songs), [songs]);
  const { pick } = usePreferredVersion(instrument);
  const [versionsOf, setVersionsOf] = useState<SongGroup | null>(null);

  // Roving keyboard-nav highlight (#269): Up/Down move it, Enter opens the
  // highlighted card, Esc clears it. Reset whenever the search narrows/widens
  // the list — a stale highlight pointing at a now-different row is worse
  // than none.
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const listRootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHighlightedIndex(null); // eslint-disable-line react-hooks/set-state-in-effect
  }, [searchQuery]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // While the chooser is open, the arrow keys and Enter are its own.
      if (versionsOf !== null) return;
      const action = getBrowseNavAction(e.key, document.activeElement, highlightedIndex, groups.length, hasCommandModifier(e), listRootRef.current, chartOpen);
      if (!action) return;

      e.preventDefault();
      if (action.type === 'move') {
        // An arrow leaves a button or link inside the list (a key chip, "N versions", focus returned by the chooser):
        // Enter then opens the highlighted card, not that control again.
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && listRootRef.current?.contains(focused)) focused.blur();
        setHighlightedIndex(action.index);
        itemRefs.current[action.index]?.scrollIntoView({ block: 'nearest' });
      } else if (action.type === 'open') {
        itemRefs.current[highlightedIndex as number]?.click();
      } else {
        setHighlightedIndex(null);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [highlightedIndex, groups.length, versionsOf, chartOpen]);

  if (songs.length === 0) {
    return (
      <div className="text-center py-20 text-ink-muted">
        <p className="text-xl">No songs found</p>
        {searchQuery && (
          <p className="text-sm mt-2">
            No results for <span className="text-accent font-semibold">"{searchQuery}"</span>
          </p>
        )}
        <p className="text-sm mt-2">Try different filters or search terms</p>
      </div>
    );
  }

  return (
    <div ref={listRootRef}>

      {/* Songs Grid */}
      {/* As many 16rem columns as the list's own width holds (Home's pane and section, #1019). */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2">
        {groups.map((group, index) => (
          <div key={group.key} data-song-index={index}>
            <SongListItem
              song={pick(group)}
              instrument={instrument}
              onOpenSong={onOpenSong}
              isHighlighted={index === highlightedIndex}
              cardRef={(el) => { itemRefs.current[index] = el; }}
              versionCount={group.versions.length > 1 ? group.versions.length : undefined}
              onShowVersions={() => setVersionsOf(group)}
            />
          </div>
        ))}
      </div>
      {versionsOf && (
        <SongVersionsDialog
          group={versionsOf}
          instrument={instrument}
          onOpen={(v) => { setVersionsOf(null); void onOpenSong(v); }}
          onClose={() => setVersionsOf(null)}
        />
      )}
    </div>
  );
});
