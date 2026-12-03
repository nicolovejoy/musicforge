import { useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { useReaderPublisher } from '@/contexts/ReaderPublisherContext';
import type { Instrument, SongSummary } from '@/types/catalog';
import { pinnedVersionFor } from '@/services/perSongPrefsLogic';
import { preferredVersion, rankVersions, type SongGroup, type VersionContext } from '@/utils/songVersionsLogic';

/**
 * Chart import Phase 3: which version of a song a tap opens, and the pin that
 * overrides the ranking. A pin naming a chart no longer on the shelf is
 * ignored (rankVersions finds no such version), never deleted.
 */
export function usePreferredVersion(instrument: Instrument | null): {
  uid: string | null;
  /** The reader's publisher name, null when none or not known (isOwnVersion). */
  publisher: string | null;
  /** The version a tap on the song opens. Identity changes only with the profile's pins, the uid, the publisher name or the instrument. */
  pick: (group: SongGroup) => SongSummary;
  rank: (group: SongGroup) => SongSummary[];
  pinnedFor: (groupKey: string) => string | null;
  setPinned: (groupKey: string, songId: string | null) => Promise<void>;
} {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const publisher = useReaderPublisher();
  const { profile, setPreferredVersion } = useUserProfile();
  const pins = profile?.preferredVersions;

  const contextFor = useCallback(
    (groupKey: string): VersionContext => ({ instrument, uid, publisher, pinnedSongId: pinnedVersionFor(pins, groupKey) }),
    [instrument, uid, publisher, pins],
  );
  const pick = useCallback((group: SongGroup) => preferredVersion(group, contextFor(group.key)), [contextFor]);
  const rank = useCallback((group: SongGroup) => rankVersions(group, contextFor(group.key)), [contextFor]);
  const pinnedFor = useCallback((groupKey: string) => pinnedVersionFor(pins, groupKey), [pins]);

  return { uid, publisher, pick, rank, pinnedFor, setPinned: setPreferredVersion };
}
