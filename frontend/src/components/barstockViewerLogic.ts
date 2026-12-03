// Pure logic extracted from BarstockViewer.tsx (#100 follow-on / Phase 1 test
// coverage). Keeps the branchy bits — lyric detection, follower derivation —
// out of the JSX shell so they can be unit-tested directly and de-duplicated.
// Mirrors the existing pdfViewerLogic.ts split. The scroll viewer's prefs
// resolution went with it (#728), and `resolveSingleColumn` with the Groove
// Sync follower's scrolling chart (#824).

import type { GrooveSyncSession } from '@/services/grooveSyncService';
import type { ParsedChart } from '@/types/songwriter';
import type { ChordNames } from '@/lib/chordNumerals';

export function chartHasLyrics(chart: ParsedChart): boolean {
  return chart.sections.some(section =>
    section.lines.some(line => line.type === 'lyrics' && line.content.replace(/\^/g, '').trim().length > 0)
  );
}

/**
 * Names of the followers in a leader's Groove Sync session — every participant
 * except the leader. Empty array when there is no session.
 */
export function deriveFollowerNames(leaderSession: GrooveSyncSession | null): string[] {
  if (!leaderSession) return [];
  return Object.entries(leaderSession.participants)
    .filter(([uid]) => uid !== leaderSession.leaderId)
    .map(([, p]) => p.name);
}

/** #1074: a Chords tap in Your view, held for the song it was made on. */
export interface ChordNamesTap {
  songKey: string;
  choice: ChordNames;
}

/**
 * #1074: what the viewer draws the chords as. The stored per-song choice,
 * unless the reader just tapped a choice on this song (shown at once, ahead of
 * the profile write coming back, and kept if the write fails); a tap on
 * another song never carries over. A chart with no usable key is letters.
 */
export function chordNamesShown(
  stored: ChordNames,
  tap: ChordNamesTap | null,
  songKey: string,
  available: boolean,
): ChordNames {
  if (!available) return 'letters';
  return tap && tap.songKey === songKey ? tap.choice : stored;
}
