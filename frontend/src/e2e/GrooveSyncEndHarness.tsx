import { useState } from 'react';
import { EndForEveryoneControl } from '@/components/EndForEveryoneControl';
import { endConfirmNames } from '@/utils/grooveSyncSessionEndLogic';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

// #55 e2e harness, routed at /e2e/groove-sync-end under the IS_E2E seam only.
// The e2e seam has no Firestore, so no live Groove Sync session can exist:
// this mounts the follower's real End for everyone control, over a stand-in
// chart, with the names a real session would give it (endConfirmNames).
const now = new Date();
const SESSION: GrooveSyncSession = {
  groupId: 'nico-solo',
  leaderId: 'leader',
  leaderName: 'Nico',
  startedAt: now,
  lastActivityAt: now,
  currentSong: { title: 'All of Me', concertKey: 'c', source: 'standard' },
  participants: {
    leader: { name: 'Nico', joinedAt: now, lastHeartbeatAt: now },
    follower: { name: 'Pseudo Nico', joinedAt: now, lastHeartbeatAt: now },
  },
  songStartedAt: now,
  docId: 'leader',
};

export function GrooveSyncEndHarness() {
  const [ended, setEnded] = useState(0);
  return (
    <div data-ground="studio" className="fixed inset-0 bg-white z-50">
      <p className="p-24 text-black text-2xl">All of Me (stand-in chart)</p>
      <div className="absolute top-4 right-4 flex items-center gap-2">
        <EndForEveryoneControl
          names={endConfirmNames(SESSION)}
          onConfirm={async () => setEnded((n) => n + 1)}
        />
        <button className="px-4 py-2 rounded-full">Leave</button>
      </div>
      <output data-testid="ended-count" className="absolute bottom-4 left-4 text-black">{ended}</output>
    </div>
  );
}
