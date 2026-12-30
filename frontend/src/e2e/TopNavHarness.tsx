import { MemoryRouter } from 'react-router-dom';
import { TopNav } from '@/components/TopNav';
import { GrooveSyncJoinBadge } from '@/components/GrooveSyncJoinBadge';
import type { GrooveSyncSessionMenuProps } from '@/components/GrooveSyncSessionMenu';
import type { GrooveSyncSession } from '@/services/grooveSyncService';

// Imported only by the standalone Vite E2E HTML fixture
// (e2e/fixtures/top-nav.html), never by App. The two optional TopNav
// controls need a band setlist (Band QR) or a live follow session (the session
// control, #179; the states keep the name `return`),
// neither of which the e2e seam can produce, so the harness sets the props
// directly: ?state=plain | bandQr | return | bandQrReturn (#635: a follower
// who stepped out of the viewer onto a band setlist gets both) | offer |
// bandQrOffer (the pill as the offer to follow, with a long leader name).
// `badge` is the Groove Sync join badge alone, which needs a live leader: it
// shows only where no nav is drawn, so that state draws no TopNav.
const LONG_LEADER = 'Bartholomew Fitzgerald-Montgomery the Third';

export function TopNavHarness() {
  const state = new URLSearchParams(window.location.search).get('state') ?? 'plain';
  const bandQr = state === 'bandQr' || state === 'bandQrReturn' || state === 'bandQrOffer';
  const following = state === 'return' || state === 'bandQrReturn';
  const offer = state === 'offer' || state === 'bandQrOffer';
  const session: GrooveSyncSessionMenuProps | null = following
    ? {
      state: 'following',
      rows: [{ kind: 'return', label: 'Return to session' }, { kind: 'leave', label: 'Leave session' }],
      onRow: () => {},
    }
    : offer
      ? {
        state: 'offer',
        rows: [{ kind: 'follow', label: `Follow ${LONG_LEADER}`, session: { leaderName: LONG_LEADER } as GrooveSyncSession }],
        onRow: () => {},
      }
      : null;
  return (
    <MemoryRouter initialEntries={[bandQr ? '/setlist/abc' : '/']}>
      {state !== 'badge' && (
        <TopNav
          session={session}
          onShowBandQR={bandQr ? () => {} : undefined}
          // Upload a PDF is in the bar on every page of a configured build (#1019), so every state is measured with it.
          onUploadPdf={() => {}}
        />
      )}
      {state === 'badge' && (
        <GrooveSyncJoinBadge state={{ kind: 'multi', count: 2 }} onFollow={() => {}} onChoose={() => {}} inViewer={false} onDismiss={() => {}} dismissLabel="Dismiss the offers to follow" />
      )}
    </MemoryRouter>
  );
}
