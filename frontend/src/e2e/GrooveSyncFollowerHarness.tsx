import { useSearchParams } from 'react-router-dom';
import { GrooveSyncFollower } from '@/components/GrooveSyncFollower';
import { GrooveSyncContext } from '@/contexts/GrooveSyncContext';
import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';
import type { SongSummary } from '@/types/catalog';
import { E2E_UID } from './seam';

// #183 e2e harness, routed at /e2e/groove-sync-follower under the IS_E2E seam
// only. The e2e seam has no Firestore, so no live Groove Sync session can
// exist: this mounts the real follower view over a session handed to it
// through the real context object, with the follower's own shelf as App would
// pass it. `?case=` picks what the follower holds; `?leader=` the leader's name.

/** Where the harness "reads" the follower's uploaded PDF from; the spec serves a fixture PDF here. */
export const FOLLOWER_HARNESS_PDF_URL = '/e2e-follower-harness.pdf';

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const BARSTOCK_CHART = 'Title: Blue Bossa\nKey: C\n\n[Verse]\n| C | F | G | C |\nDrive lyrics here\n';

interface HarnessCase {
  song: SharedSong;
  catalog: SongSummary[];
}

const CASES: Record<string, HarnessCase> = {
  // The follower's own uploaded PDF of the leader's chart, at another version.
  'differs-pdf': {
    song: { title: 'Scan', concertKey: 'c', source: 'pdf', octaveOffset: 0, currentPage: 0, pageCount: 1, chartId: 'nico/scan', userHeld: true, version: 'v-older' },
    catalog: [row({ title: 'Scan', default_key: 'c', format: 'pdf-upload', song_id: 'drv:pdf1', pdf_file_id: 'pdf1', chart_id: 'nico/scan', chart_sha256: 'v-pdf' })],
  },
  // The follower's own Drive BarStock copy of the leader's chart, at another version.
  'differs-barstock': {
    song: { title: 'Blue Bossa', concertKey: 'c', source: 'barstock', octaveOffset: 0, currentPage: 0, chartId: 'nico/blue-bossa', userHeld: true, version: 'v-older' },
    catalog: [row({ title: 'Blue Bossa', default_key: 'c', format: 'barstock', song_id: 'drv:file-bb', chart_id: 'nico/blue-bossa', chart_sha256: 'v-bb', chart_content: BARSTOCK_CHART })],
  },
  // The leader on an uploaded PDF the follower does not hold; the follower's own PDF of the song, in another key, stands in.
  'stand-in-pdf': {
    song: { title: 'Autumn Leaves', concertKey: 'gm', source: 'pdf', userHeld: true, version: 'x', octaveOffset: 0, currentPage: 0, pageCount: 1 },
    catalog: [row({ title: 'Autumn Leaves', song_id: 'drv:al', format: 'pdf-upload', pdf_file_id: 'al', chart_sha256: 'y', default_key: 'am' })],
  },
  // The leader on a Drive BarStock chart the follower does not hold; the follower's own BarStock chart of the song stands in
  // (no chart id: never exported, so it reads as their own).
  'stand-in-barstock': {
    song: { title: 'Blue Bossa', concertKey: 'c', source: 'barstock', octaveOffset: 0, currentPage: 0, chartId: 'other/blue-bossa', userHeld: true, version: 'v-theirs' },
    catalog: [row({ title: 'Blue Bossa', default_key: 'c', format: 'barstock', song_id: 'drv:file-bb', chart_sha256: 'v-bb', chart_content: BARSTOCK_CHART })],
  },
};

const noop = () => {};
const resolved = async () => {};

export function GrooveSyncFollowerHarness() {
  const [search] = useSearchParams();
  const picked = CASES[search.get('case') ?? ''] ?? CASES['differs-pdf'];
  const leaderName = search.get('leader') ?? 'Nico';
  const now = new Date();
  const session: GrooveSyncSession = {
    groupId: 'band',
    leaderId: 'leader',
    leaderName,
    startedAt: now,
    lastActivityAt: now,
    currentSong: picked.song,
    participants: {
      leader: { name: leaderName, joinedAt: now, lastHeartbeatAt: now },
      [E2E_UID]: { name: 'Follower', joinedAt: now, lastHeartbeatAt: now },
    },
    songStartedAt: now,
    docId: 'leader',
  };
  return (
    <GrooveSyncContext.Provider
      value={{
        activeSessions: [session],
        isFollowing: true,
        followingSession: session,
        showFollowerView: true,
        hideFollowerView: noop,
        returnToFollowerView: noop,
        isLeading: false,
        leadingGroupId: null,
        participants: Object.values(session.participants),
        keyChangeNotification: null,
        octaveChangeNotification: null,
        songChangeBanner: null,
        startFollowing: noop,
        stopFollowing: noop,
        shareSong: resolved,
        stopSharing: resolved,
        endStaleSession: resolved,
        endForEveryone: resolved,
        sessionEndNotice: null,
        updatePlayhead: noop,
        dismissSongChangeBanner: noop,
        setSessionRowsOpen: noop,
        getSessionForGroup: () => null,
        hasJoinableSession: false,
      }}
    >
      <GrooveSyncFollower
        catalog={picked.catalog}
        shelfReady
        readUploadedPdf={async () => ({ pdfUrl: FOLLOWER_HARNESS_PDF_URL, metadata: {} as never })}
      />
    </GrooveSyncContext.Provider>
  );
}
