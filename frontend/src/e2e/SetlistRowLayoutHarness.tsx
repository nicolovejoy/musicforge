import { SetlistViewer } from '@/components/SetlistViewer';
import { e2eLongCatalog, e2eLongSetlist, E2E_SETLIST_ROW_CATALOG, E2E_SETLIST_ROW_LAYOUT } from './setlistRowLayoutFixture';

/**
 * Browser-only fixture for the setlist-row layout regression. It mounts the
 * real SetlistViewer and real RenditionChips with the same long title and
 * rendition labels that exposed the live bug; there is no copied row markup.
 */
export function SetlistRowLayoutHarness({ variant }: { variant?: 'long' } = {}) {
  // /e2e/setlist-row-layout-long (#754): 40 rows and a Spin handler, to pin Spin in the sticky bar.
  const long = variant === 'long';
  return (
    <SetlistViewer
      setlist={long ? e2eLongSetlist() : E2E_SETLIST_ROW_LAYOUT}
      instrument={{ id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' }}
      catalog={long ? e2eLongCatalog() : E2E_SETLIST_ROW_CATALOG}
      // A fixed fixture shelf with nothing loading: ready for stand-ins from the first render.
      standInReady
      onOpenPdfUrl={() => {}}
      onOpenBarstock={() => {}}
      onSetlistNav={() => {}}
      onBack={() => {}}
      songViewerOpen={false}
      onSpin={long ? () => { (window as unknown as { __spun?: number }).__spun = ((window as unknown as { __spun?: number }).__spun ?? 0) + 1; } : undefined}
    />
  );
}
