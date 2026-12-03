// @vitest-environment happy-dom
// The route bridge must forward App's stable registration callback into the
// mounted setlist viewer; otherwise toolbar, shortcut, and search Spin callers
// silently fall back to catalog songs.

import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { Setlist } from '@/types/setlist';
import type { SetlistNavigation } from '@/types/app';

const received = vi.hoisted(() => ({ register: undefined as unknown, openUploadedPdf: undefined as unknown, routeState: null as unknown }));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ id: 'setlist-spin' }),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/setlist/setlist-spin', state: received.routeState }),
}));

vi.mock('@/firebase', () => ({ auth: {}, db: {} }));

vi.mock('./components/SetlistViewer', () => ({
  SetlistViewer: (props: { onRegisterSpinHandler?: unknown; onOpenUploadedPdf?: unknown }) => {
    received.register = props.onRegisterSpinHandler;
    received.openUploadedPdf = props.onOpenUploadedPdf;
    return <div data-testid="setlist-viewer" />;
  },
}));

import { SetlistDetail } from './App';

const instrument: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const catalog: SongSummary[] = [{ title: 'Spin Arrangement', default_key: 'c', format: 'standard' }];
const setlist: Setlist = {
  id: 'setlist-spin', name: 'Spin', ownerId: 'nico', shares: [], createdAt: new Date(), updatedAt: new Date(), items: [],
};

describe('SetlistDetail Spin registration bridge', () => {
  it('passes App registration to the mounted setlist viewer', async () => {
    const onRegisterSpinHandler = vi.fn();
    // Route state is checked by SetlistDetail before a direct-load fetch.
    received.routeState = { setlist };
    render(
      <SetlistDetail
        instrument={instrument}
        catalog={catalog}
        onOpenPdfUrl={vi.fn()}
        onSetlistNav={vi.fn<(nav: SetlistNavigation | null) => void>()}
        onRegisterSpinHandler={onRegisterSpinHandler}
      />,
    );
    await waitFor(() => expect(received.register).toBe(onRegisterSpinHandler));
  });

  // #708: without this an uploaded PDF row refuses, as if nothing could open it.
  it('passes the uploaded-PDF opener to the mounted setlist viewer', async () => {
    const onOpenUploadedPdf = vi.fn();
    received.routeState = { setlist };
    render(
      <SetlistDetail
        instrument={instrument}
        catalog={catalog}
        onOpenPdfUrl={vi.fn()}
        onSetlistNav={vi.fn<(nav: SetlistNavigation | null) => void>()}
        onOpenUploadedPdf={onOpenUploadedPdf}
      />,
    );
    await waitFor(() => expect(received.openUploadedPdf).toBe(onOpenUploadedPdf));
  });

  it('reports the loaded setlist identity and owner with its search facts', async () => {
    const onSetlistLoaded = vi.fn();
    received.routeState = { setlist };
    render(
      <SetlistDetail
        instrument={instrument}
        catalog={catalog}
        onOpenPdfUrl={vi.fn()}
        onSetlistNav={vi.fn<(nav: SetlistNavigation | null) => void>()}
        onSetlistLoaded={onSetlistLoaded}
      />,
    );

    await waitFor(() => expect(onSetlistLoaded).toHaveBeenCalledWith({
      setlistId: 'setlist-spin',
      ownerId: 'nico',
      items: [],
      groupId: null,
    }));
  });
});
