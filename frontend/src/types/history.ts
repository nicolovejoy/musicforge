import type { ChartRendition } from './chartRendition';

export interface HistoryEntry {
  /** Stable per-entry UUID. Two entries created in the same millisecond can
   *  share `songTitle` + `timestamp`; React keying needs something unique. */
  id: string;
  songTitle: string;
  /** Stable opaque song id (#88), captured from the catalog at view time.
   *  Lets a history row survive a catalog title rename — resolution prefers it
   *  over `songTitle`. Optional: entries logged before the songID rollout (or
   *  for un-stamped songs — compositions, customs) carry only `songTitle` and
   *  resolve through the title fallback. */
  songID?: string | null;
  concertKey: string;
  instrumentId: string;
  octaveOffset: number;
  timestamp: number;
  lyricsLanguage?: string;
  tempoBpm?: number | null;
  timeSignature?: string | null;
  /** Canonical rendition recipe captured at view time. R-4 (2026-05-24) made
   *  this required: pre-R-4 entries lacking it are wiped on first load of this
   *  build via the localStorage version-bump in useHistory.ts. */
  chartRendition: ChartRendition;
}
