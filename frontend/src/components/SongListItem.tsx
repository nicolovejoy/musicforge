import { useMemo } from 'react';
import { isUploadedPdfSong, type SongSummary, type Instrument } from '@/types/catalog';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { displayKeyWithMode, pdfRowKeyLabel } from './songListItemLogic';
import copy from '@/content/songVersions.json';
import { versionsLabel } from '@/utils/songVersionsLogic';
import offlineCopy from '@/content/offlinePdfs.json';
import { useKeptPdfs } from '@/contexts/KeptPdfsContext';
import { pdfRowOfflineState } from '@/utils/offlinePdfLogic';

interface SongListItemProps {
  song: SongSummary;
  instrument: Instrument;
  /** #404 code review: the one "open this song" entry point (useSongViewer's
   *  openBrowseSong) — it resolves the preferred key itself, so a whole-card
   *  tap passes no key, and the standard-key chip passes an explicit
   *  override. Not a hand-rolled generate/setPreferredKey call here. */
  onOpenSong: (song: SongSummary, explicitKey?: string) => Promise<unknown>;
  /** Roving keyboard-nav highlight (#269) — set by the parent SongList. */
  isHighlighted?: boolean;
  /** Lets SongList reach this card's clickable root to fire Enter-to-open,
   *  reusing the exact same onOpenSong path as a mouse click. */
  cardRef?: (el: HTMLDivElement | null) => void;
  /** Two or more: the song's version count, drawn as a button under the title. */
  versionCount?: number;
  /** The versions button's tap: SongList opens the chooser for this song. */
  onShowVersions?: () => void;
}

export function SongListItem({ song, instrument, onOpenSong, isHighlighted, cardRef, versionCount, onShowVersions }: SongListItemProps) {
  // Only needed for the display badge below (the "(preferred key)" next to
  // the standard key) — the open path resolves this itself, in one place,
  // inside onOpenSong.
  const { getPreferredKey } = useUserProfile();

  const songRef = useMemo(() => ({ songID: song.song_id, title: song.title }), [song.song_id, song.title]);
  const standardKey = song.default_key || 'c';
  const preferredKey = getPreferredKey(songRef, standardKey);
  const hasPreference = preferredKey !== standardKey;

  const pdfKeyLabel = isUploadedPdfSong(song) ? pdfRowKeyLabel(song) : null;

  // Listed from the device because Drive could not list: a PDF with no kept copy cannot open.
  const { kept, source } = useKeptPdfs();
  const notSaved = pdfRowOfflineState(song, kept, source) === 'notSaved';

  const handleCardClick = () => {
    if (notSaved) return;
    onOpenSong(song);
  };

  const handleStandardKeyClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onOpenSong(song, standardKey);
  };

  // A second tap target in the card, like the key chip: it stops the card's own open.
  const handleVersionsClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onShowVersions?.();
  };

  return (
    <div
      ref={cardRef}
      onClick={handleCardClick}
      data-highlighted={isHighlighted || undefined}
      aria-disabled={notSaved || undefined}
      className={`w-full px-4 py-3 rounded-none border-2 ${notSaved ? 'cursor-default' : 'cursor-pointer'} transition-all ${
        isHighlighted ? 'bg-surface-raised border-forge-500/60' : 'bg-surface border-line hover:border-line-strong'
      }`}
    >
      <div className="flex items-center gap-3">
        {/* Title + Composer */}
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-medium truncate text-ink-strong">
            {song.title}
          </h3>
          {song.composer && (
            <p className="text-xs text-ink-muted truncate">{song.composer}</p>
          )}
          {versionCount !== undefined && (
            <button
              type="button"
              onClick={handleVersionsClick}
              aria-label={copy.rowButton.replace('{count}', String(versionCount)).replace('{title}', song.title)}
              className="text-xs text-accent hover:underline py-1 min-h-[1.75rem]"
            >
              {versionsLabel(versionCount)}
            </button>
          )}
        </div>

        {/* Key badges */}
        {isUploadedPdfSong(song) ? (
          (notSaved || pdfKeyLabel) && <span className="shrink-0 text-sm text-ink-muted">{notSaved ? offlineCopy.row.notSaved : pdfKeyLabel}</span>
        ) : (
          <div className="flex items-center gap-1.5 shrink-0 text-sm">
            <button
              onClick={handleStandardKeyClick}
              className="text-ink-muted hover:text-ink-strong transition-colors"
            >
              {displayKeyWithMode(standardKey, instrument)}
            </button>
            {hasPreference && (
              <span className="text-pref">
                ({displayKeyWithMode(preferredKey, instrument)})
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
