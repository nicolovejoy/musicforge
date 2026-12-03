// @vitest-environment happy-dom
// An offline reload on /setlist/:id with no route state: the read rejects with
// `unavailable` when the device's Firestore cache does not hold the setlist.
// The route used to treat that like "no such setlist" and replace itself with
// /setlists. It now stays, says the device is offline, and opens the setlist
// on Try again once the read succeeds. A setlist that does not exist, or a
// refusal while online, still leaves for /setlists.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { Setlist } from '@/types/setlist';
import type { SetlistNavigation } from '@/types/app';
import { SETLIST_OFFLINE_RETRY, SETLIST_OFFLINE_TITLE } from './components/setlistOfflineCopy';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  getSetlist: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ id: 'setlist-offline' }),
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/setlist/setlist-offline', state: null }),
}));

vi.mock('@/firebase', () => ({ auth: {}, db: {} }));

vi.mock('./services/setlistFirestoreService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/setlistFirestoreService')>()),
  getSetlist: mocks.getSetlist,
}));

vi.mock('./components/SetlistViewer', () => ({
  SetlistViewer: (props: { setlist: Setlist }) => <div data-testid="setlist-viewer">{props.setlist.name}</div>,
}));

import { SetlistDetail } from './App';

const instrument: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const catalog: SongSummary[] = [];
const setlist: Setlist = {
  id: 'setlist-offline', name: 'Friday gig', ownerId: 'nico', shares: [], createdAt: new Date(), updatedAt: new Date(), items: [],
};

function renderDetail() {
  return render(
    <SetlistDetail
      instrument={instrument}
      catalog={catalog}
      onOpenPdfUrl={vi.fn()}
      onSetlistNav={vi.fn<(nav: SetlistNavigation | null) => void>()}
    />,
  );
}

const offlineError = () => Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });

afterEach(() => {
  mocks.navigate.mockReset();
  mocks.getSetlist.mockReset();
});

describe('SetlistDetail offline', () => {
  it('stays on the route and says so when the read fails offline', async () => {
    mocks.getSetlist.mockRejectedValueOnce(offlineError());
    renderDetail();

    expect(await screen.findByText(SETLIST_OFFLINE_TITLE)).toBeTruthy();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('setlist-viewer')).toBeNull();
  });

  it('opens the setlist on Try again once the read succeeds', async () => {
    mocks.getSetlist.mockRejectedValueOnce(offlineError()).mockResolvedValueOnce(setlist);
    renderDetail();

    fireEvent.click(await screen.findByRole('button', { name: SETLIST_OFFLINE_RETRY }));

    expect(await screen.findByTestId('setlist-viewer')).toBeTruthy();
    expect(mocks.getSetlist).toHaveBeenCalledTimes(2);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('still leaves for /setlists when the setlist does not exist', async () => {
    mocks.getSetlist.mockResolvedValueOnce(null);
    renderDetail();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/setlists', { replace: true }));
  });

  it('still leaves for /setlists on a refusal while online', async () => {
    mocks.getSetlist.mockRejectedValueOnce(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
    renderDetail();

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/setlists', { replace: true }));
    expect(screen.queryByText(SETLIST_OFFLINE_TITLE)).toBeNull();
  });
});
