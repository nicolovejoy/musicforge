import type { CropBounds } from './pdf';
import type { AvailableOptions, SongSummary, WrapperPreset } from './catalog';
import type { PageRange } from './chartRef';

export interface PdfMetadata {
  songTitle: string;
  /** Stable catalog song id (#88). Pulled from the catalog row when available. */
  songID?: string | null;
  key: string;
  defaultKey: string;
  clef: string;
  cached: boolean;
  generationTimeMs: number;
  crop?: CropBounds;
  songRange?: { low: number; high: number } | null;
  availableParams?: string[];
  availableOptions?: AvailableOptions | null;
  presets?: WrapperPreset[];
  hasLyrics?: boolean;
  format?: string;
  tempoBpm?: number | null;
  tempoStyle?: string | null;
  /** Eric's bracketed reference recording from the tempo mark, e.g. "Frank Sinatra 1956" (#328). */
  tempoSource?: string | null;
  timeSignature?: string | null;
  /** Hydrate ChartOptionsModal toggles from a setlist item's saved params. */
  initialEnabledToggles?: Set<string>;
  /** Hydrate ChartOptionsModal choices from a setlist item's saved params. */
  initialChoiceValues?: Record<string, string>;
  /** Hydrate ChartOptionsModal explicit offs: option names stored as `false` (#987). */
  initialExplicitOff?: Set<string>;
  /** True for a PDF the user uploaded to their storage: no key, no transposition, no Chart Options. */
  uploaded?: boolean;
  /**
   * True for a Drive-held LilyPond chart (format 'lilypond', bundle redesign
   * Task 10): user-held like `uploaded`, but rendered by the backend render
   * route, so it keeps the key chip and Chart Options (key/clef/octave, no
   * song params). The viewer owns its blob: URL.
   */
  driveLilypond?: boolean;
  /**
   * True when the PDF was engraved on this device (renderChart's mirror path):
   * its `blob:` URL belongs to nobody else, so the viewer owns and revokes it
   * as it does a user-held chart's. Never set on a server-rendered PDF.
   */
  engravedHere?: boolean;
  /**
   * True when a setlist opened this chart offline from the copy saved under
   * another Layout or Hide lyrics preference (#1012): the viewer says so. Set
   * only by SetlistViewer's fallback, never stored, and cleared when a render
   * replaces the PDF.
   */
  shownAsLastSaved?: boolean;
  /** One song of a PDF with many songs: its pages in the whole PDF. The viewer shows only these, as pages 1 to n;
   *  a Groove Sync share carries the range so a follower with the same bytes opens this song. */
  pageRange?: PageRange;
  /** One song of a PDF with many songs: that PDF's Drive file id and the song's entry id in its contents file. Edit
   *  details and Delete act on the shelf row with these ids only. */
  collectionId?: string;
  collectionEntryId?: string;
}

export interface SongNavOptions {
  /** A page-back (key, pedal, swipe) crossed to the previous song: that chart opens on its last page. Set by a viewer. */
  arriveAtEnd?: boolean;
  /** The song change came from a key, pedal or swipe: if the chart opens in the other viewer, its toolbar starts hidden. Set by a viewer. */
  quietToolbar?: boolean;
  /** The ticket useSongViewer issued for this song change. Set by useSongViewer only; SetlistViewer hands it back. */
  arrivalTicket?: number;
}

export interface SetlistNavigation {
  setlistId?: string;
  itemId?: string;
  currentIndex: number;
  totalSongs: number;
  /**
   * This setlist is projected from a book (#207). The viewer needs it because
   * a key change on a book-bound setlist becomes the reader's own preference
   * rather than a write to the shared item (#300).
   */
  bookBound?: boolean;
  /** The setlist's name, for copy that names it (#886). */
  setlistName?: string;
  /** Owner's display name for a non-owner; null for the owner's own setlist; undefined while the lookup is pending. */
  ownerName?: string | null;
  /** Whether this viewer may persist changes to the owner's setlist item. */
  canWriteItem?: boolean;
  onPrevSong: (opts?: SongNavOptions) => void;
  onNextSong: (opts?: SongNavOptions) => void;
  /** The reader turned a page. Set by useSongViewer only. */
  onPageTurn?: () => void;
}

export interface CatalogNavigation {
  currentIndex: number;
  totalSongs: number;
  catalog: SongSummary[];
}
