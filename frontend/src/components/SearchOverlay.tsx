import { useState, useEffect, useRef, useMemo, useCallback, useDeferredValue } from 'react';
import { PiMagnifyingGlassBold, PiXBold, PiPlusBold } from 'react-icons/pi';
import { DiceIcon } from './DiceIcon';
import type { SongSummary } from '@/types/catalog';
import type { RowPointer } from '@/types/chartRef';
import { useAuth } from '@/contexts/AuthContext';
import { useReaderPublisher } from '@/contexts/ReaderPublisherContext';
import { useKeptPdfs } from '@/contexts/KeptPdfsContext';
import offlineCopy from '@/content/offlinePdfs.json';
import { pdfRowOfflineState } from '@/utils/offlinePdfLogic';
import { groupSongs, searchVersionText, songGroupKey } from '@/utils/songVersionsLogic';
import {
  compileSetlistMembership,
  filterSongs,
  getActions,
  getSpinPool,
  partitionSetlistResults,
  searchRowKeyText,
  type SearchContext,
  type SearchAction,
  type SearchResult,
} from './searchOverlayLogic';

interface SearchOverlayProps {
  catalog: SongSummary[];
  open: boolean;
  onClose: () => void;
  context: SearchContext;
  draftTitles: string[];
  onAction: (action: SearchAction, catalogIndex: number, songTitle: string) => void;
  onSpin?: (pool: SongSummary[]) => void;
  /** The setlist's items, by the chart each names; null outside a setlist. */
  setlistItems?: readonly RowPointer[] | null;
  canWriteSetlist?: boolean;
  /** #940: the text the box holds when the overlay opens. Read once per
   *  opening; absent or empty opens it empty. */
  initialQuery?: string;
}

export function SearchOverlay({
  catalog, open, onClose, context, draftTitles, onAction, onSpin, setlistItems,
  canWriteSetlist = false, initialQuery = '',
}: SearchOverlayProps) {
  const uid = useAuth().user?.uid ?? null;
  const publisher = useReaderPublisher();
  // Listed from the device because Drive could not list: a PDF with no kept copy cannot open, so no row action takes it.
  const { kept, source } = useKeptPdfs();
  const notSaved = useCallback(
    (song: SongSummary) => pdfRowOfflineState(song, kept, source) === 'notSaved',
    [kept, source],
  );
  const [query, setQuery] = useState('');
  // #940: each opening starts from the text it was opened with, set while
  // rendering so the first frame already lists the matches. Tracking `open`
  // here, not in an effect, also means text can never outlive a close the
  // parent made by itself.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setQuery(open ? initialQuery : '');
  }
  const inputRef = useRef<HTMLInputElement>(null);

  const handleClose = useCallback(() => {
    setQuery('');
    onClose();
  }, [onClose]);

  // Focus input when overlay opens. Text it opened with is not selected: the
  // caret goes after it, so typing appends.
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
    }
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, handleClose]);

  // Defer the filter input so keystrokes never wait on the 800-song scan
  const deferredQuery = useDeferredValue(query);
  const results: SearchResult[] = useMemo(
    () => filterSongs(catalog, deferredQuery),
    [catalog, deferredQuery],
  );

  // Chart import Phase 3: a song with two or more versions says which each row is. The overlay does not group
  // (Decision 9): it is where one exact chart is picked. Grouped once per catalog, not per row.
  const multi = useMemo(
    () => new Set(groupSongs(catalog).filter((g) => g.versions.length > 1).map((g) => g.key)),
    [catalog],
  );

  // #42: inside a setlist, split the matches into "already on this setlist" and
  // the catalog fall-through. Outside a setlist there is nothing to fall
  // through from, so everything stays in one group.
  // Rendered in this order, so Enter always takes the top row on screen — a
  // setlist match outranks a catalog one even when the catalog listed it first.
  // The membership scans the catalog, so it is compiled when the setlist or the catalog changes, not per keystroke;
  // the partition and Spin share it.
  const membership = useMemo(
    () => (open && setlistItems ? compileSetlistMembership(setlistItems, catalog) : null),
    [open, setlistItems, catalog],
  );
  const rows = useMemo(() => {
    const { inSetlist, fromCatalog } = partitionSetlistResults(
      results,
      context === 'setlist' ? membership : null,
    );
    return [
      ...inSetlist.map((result) => ({ result, inSetlist: true })),
      ...fromCatalog.map((result) => ({ result, inSetlist: false })),
    ];
  }, [results, context, membership]);
  // The divider goes above the first catalog row, and only when the setlist
  // actually produced matches — a search with no setlist hits is a plain
  // catalog search, not a fall-through worth labelling.
  const fallthroughIndex = useMemo(() => {
    const first = rows.findIndex((r) => !r.inSetlist);
    return first > 0 ? first : -1;
  }, [rows]);

  const handlePrimaryClick = useCallback((result: SearchResult, inSetlist: boolean) => {
    if (notSaved(result.song)) return;
    const actions = getActions(context, result.song.title, draftTitles, inSetlist, canWriteSetlist);
    const primary = actions.find((a) => a.primary) || actions[0];
    onAction(primary, result.catalogIndex, result.song.title);
    handleClose();
  }, [context, draftTitles, canWriteSetlist, onAction, handleClose, notSaved]);

  const handleActionClick = useCallback((action: SearchAction, result: SearchResult) => {
    if (notSaved(result.song)) return;
    onAction(action, result.catalogIndex, result.song.title);
    handleClose();
  }, [onAction, handleClose, notSaved]);

  const handleEnter = useCallback(() => {
    const top = rows[0];
    if (top) handlePrimaryClick(top.result, top.inSetlist);
  }, [rows, handlePrimaryClick]);

  const handleSpin = useCallback(() => {
    if (!onSpin) return;
    const pool = getSpinPool(results, membership, catalog);
    onSpin(pool);
    handleClose();
  }, [onSpin, results, membership, catalog, handleClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh]"
      onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}
    >
      <div className="w-full max-w-lg mx-4 bg-panel border-2 border-line-strong shadow-2xl">
        {/* Search input */}
        <div className="relative border-b border-line">
          <PiMagnifyingGlassBold className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-dim" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && rows.length > 0) {
                e.preventDefault();
                handleEnter();
              }
            }}
            placeholder="Search songs..."
            className="w-full pl-11 pr-20 py-4 bg-transparent text-ink-strong text-lg placeholder-ink-dim focus:outline-none"
          />
          <div className="absolute right-4 top-1/2 -translate-y-1/2 flex items-center gap-2">
            {onSpin && (
              <button
                onClick={handleSpin}
                className="text-ink-dim hover:text-accent transition-colors"
                title="Spin (random pick)"
              >
                <DiceIcon className="w-4 h-4" />
              </button>
            )}
            {query && (
              <button
                onClick={() => setQuery('')}
                className="text-ink-dim hover:text-ink-strong"
              >
                <PiXBold />
              </button>
            )}
          </div>
        </div>

        {/* Results */}
        {query && (
          <div className="max-h-[40vh] overflow-y-auto">
            {rows.length === 0 ? (
              <div className="px-4 py-6 text-center text-ink-dim text-sm">
                No songs found
              </div>
            ) : (
              rows.map(({ result, inSetlist }, index) => {
                const actions = getActions(context, result.song.title, draftTitles, inSetlist, canWriteSetlist);
                const secondary = actions.filter((a) => !a.primary);
                // #42: catalog matches sit below the setlist's own, dimmed, so
                // the two are never mistaken for each other.
                const dimmed = context === 'setlist' && !inSetlist;
                const cannotOpen = notSaved(result.song);
                const keyText = cannotOpen
                  ? offlineCopy.row.notSaved
                  : multi.has(songGroupKey(result.song.title)) ? searchVersionText(result.song, { uid, publisher }) : searchRowKeyText(result.song);
                return (
                  <div key={result.catalogIndex}>
                    {index === fallthroughIndex && (
                      <div className="px-4 py-1.5 bg-surface border-y border-line text-[10px] text-ink-faint uppercase tracking-wide">
                        Elsewhere in the catalog
                      </div>
                    )}
                  <div
                    aria-disabled={cannotOpen || undefined}
                    className={`w-full px-4 py-3 flex items-center justify-between text-left hover:bg-surface transition-colors border-b border-white/5 last:border-0 ${cannotOpen ? 'cursor-default' : 'cursor-pointer'}`}
                    onClick={() => handlePrimaryClick(result, inSetlist)}
                  >
                    <div className="min-w-0">
                      <div className={`text-sm ${dimmed ? 'text-ink-muted' : 'text-ink-strong'}`}>
                        {result.song.title}
                      </div>
                      {result.song.composer && (
                        <div className={`text-xs mt-0.5 ${dimmed ? 'text-ink-faint' : 'text-ink-dim'}`}>
                          {result.song.composer}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-xs text-ink-dim shrink-0 ml-4">
                      {keyText && <span>{keyText}</span>}
                      {result.song.tempo_bpm && (
                        <span>{result.song.tempo_bpm} bpm</span>
                      )}
                      {secondary.map((action) => (
                        <button
                          key={action.type}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleActionClick(action, result);
                          }}
                          className="px-2 py-0.5 text-xs text-ink-muted hover:text-ink-strong border border-line hover:border-line-hover transition-colors"
                        >
                          {action.label}
                        </button>
                      ))}
                      {/* #42's "add to setlist icon" — the row's own tap adds,
                          so this marks what the tap will do rather than being a
                          second control competing with it. */}
                      {dimmed && canWriteSetlist && (
                        <PiPlusBold className="text-accent" aria-label="Add to setlist" />
                      )}
                    </div>
                  </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Hint */}
        {!query && (
          <div className="px-4 py-3 text-xs text-ink-faint">
            Type to search by title or composer
          </div>
        )}
      </div>
    </div>
  );
}
