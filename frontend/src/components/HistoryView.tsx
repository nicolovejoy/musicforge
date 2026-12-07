import { PiTrashFill, PiClockFill } from 'react-icons/pi';
import type { HistoryEntry } from '@/types/history';
import type { SongSummary } from '@/types/catalog';
import { getInstrumentById, normalizeAvailableOptions } from '@/types/catalog';
import { viewedKeyText } from '@/utils/pdfKeyLogic';
import { visibleHistory } from '@/hooks/historyLogic';
import { collapseConsecutiveHistory, collapsedCountDescription, collapsedCountLabel } from '@/hooks/historyCollapseLogic';
import { resolveCatalogEntry } from '@/utils/catalogResolve';
import { useChartOptionsRegistry } from '@/services/chartOptionsRegistry';
import { RenditionChips } from './RenditionChips';

interface HistoryViewProps {
  history: HistoryEntry[];
  onSelectEntry: (entry: HistoryEntry) => void;
  onClearHistory: () => void;
  /** Live catalog. Provides song-defaults (availableOptions, tempo, time-sig)
   *  for chip default-detection, AND the renderable-titles filter that hides
   *  entries whose song is no longer in the catalog. Pass `undefined` while
   *  the catalog is still loading to avoid flicker. */
  catalog?: SongSummary[];
}

function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diffMs = now - timestamp;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;

  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function HistoryView({ history, onSelectEntry, onClearHistory, catalog }: HistoryViewProps) {
  const registry = useChartOptionsRegistry();
  const visible = visibleHistory(history, catalog);
  // #536: consecutive repeats draw as one row; the stored log is untouched.
  const rows = collapseConsecutiveHistory(visible);

  if (visible.length === 0) {
    return (
      <div className="text-center py-20 text-ink-muted">
        <PiClockFill className="mx-auto text-4xl mb-4 opacity-50" />
        <p className="text-xl">No history yet</p>
        <p className="text-sm mt-2">Songs you open will appear here</p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold text-ink-hover">History</h2>
        <button
          onClick={() => {
            if (window.confirm('Erase all history? This cannot be undone.')) {
              onClearHistory();
            }
          }}
          className="flex items-center gap-2 px-3 py-1.5 text-sm text-danger hover:text-red-300 hover:bg-danger-tint rounded-none border border-danger-line transition-colors"
        >
          <PiTrashFill className="text-sm" />
          Clear
        </button>
      </div>

      <div className="space-y-1">
        {rows.map(({ entry, count }) => {
          const instrument = getInstrumentById(entry.instrumentId);
          const song = catalog ? resolveCatalogEntry(catalog, entry) : undefined;
          const availableOptions = song ? normalizeAvailableOptions(song.available_options) : null;
          const catalogTempoBpm = song?.tempo_bpm ?? null;
          const catalogTimeSignature = song?.time_signature ?? null;
          const countLabel = collapsedCountLabel(count);
          return (
            <button
              key={entry.id}
              onClick={() => onSelectEntry(entry)}
              className="w-full flex items-center justify-between p-3 bg-surface hover:bg-surface-raised border-2 border-line hover:border-forge-500/30 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="text-ink-strong font-medium truncate">{song?.title ?? entry.songTitle}</p>
                  {countLabel && (
                    <span
                      className="flex-shrink-0 px-1.5 text-xs text-ink-dim border border-line tabular-nums"
                      aria-label={collapsedCountDescription(count)}
                    >
                      {countLabel}
                    </span>
                  )}
                </div>
                <div className="text-sm text-ink-dim flex items-center flex-wrap gap-x-2 gap-y-1">
                  <span>{viewedKeyText(entry.concertKey, song)}</span>
                  {entry.octaveOffset !== 0 && (
                    <span className="text-accent">
                      {entry.octaveOffset > 0 ? '+' : ''}{entry.octaveOffset} oct
                    </span>
                  )}
                  <RenditionChips
                    rendition={entry.chartRendition}
                    registry={registry}
                    availableOptions={availableOptions}
                    catalogTempoBpm={catalogTempoBpm}
                    catalogTimeSignature={catalogTimeSignature}
                    fallbackLang={entry.lyricsLanguage}
                    fallbackTempo={entry.tempoBpm}
                    fallbackTimeSig={entry.timeSignature}
                    defaultsKnown={!!catalog}
                  />
                  {instrument && <span>{instrument.label}</span>}
                </div>
              </div>
              <span className="text-xs text-ink-faint ml-3 flex-shrink-0">
                {formatRelativeTime(entry.timestamp)}
              </span>
            </button>
          );
        })}
      </div>

      <div className="text-center py-4 text-xs text-ink-faint">
        {rows.length} item{rows.length !== 1 ? 's' : ''}
        {catalog && history.length > visible.length && (
          <span className="ml-2">({history.length - visible.length} hidden)</span>
        )}
      </div>
    </div>
  );
}
