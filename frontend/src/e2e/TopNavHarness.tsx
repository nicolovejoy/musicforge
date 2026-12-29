import { MemoryRouter } from 'react-router-dom';
import { TopNav } from '@/components/TopNav';
import { GrooveSyncJoinBadge } from '@/components/GrooveSyncJoinBadge';

// Imported only by the standalone Vite E2E HTML fixture
// (e2e/fixtures/top-nav.html), never by App. The two optional TopNav
// controls need a band setlist (Band QR) or a live follow session (the session
// control, #179; the states keep the name `return`),
// neither of which the e2e seam can produce, so the harness sets the props
// directly: ?state=plain | bandQr | return | bandQrReturn (#635: a follower
// who stepped out of the viewer onto a band setlist gets both). `badge` is
// the plain bar plus the Groove Sync join badge, which needs a live leader.
export function TopNavHarness() {
  const state = new URLSearchParams(window.location.search).get('state') ?? 'plain';
  const bandQr = state === 'bandQr' || state === 'bandQrReturn';
  const following = state === 'return' || state === 'bandQrReturn';
  return (
    <MemoryRouter initialEntries={[bandQr ? '/setlist/abc' : '/']}>
      <TopNav
        session={following ? {
          state: 'following',
          rows: [{ kind: 'return', label: 'Return to session' }, { kind: 'leave', label: 'Leave session' }],
          onRow: () => {},
        } : null}
        onShowBandQR={bandQr ? () => {} : undefined}
        // Upload a PDF is in the bar on every page of a configured build (#1019), so every state is measured with it.
        onUploadPdf={() => {}}
      />
      {state === 'badge' && (
        <GrooveSyncJoinBadge state={{ kind: 'multi', count: 2 }} onFollow={() => {}} onChoose={() => {}} inViewer={false} onDismiss={() => {}} dismissLabel="Dismiss the offers to follow" />
      )}
    </MemoryRouter>
  );
}
