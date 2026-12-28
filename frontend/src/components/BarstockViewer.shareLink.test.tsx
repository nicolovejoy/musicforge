// @vitest-environment happy-dom
//
// Share link in the BarStock viewer's ⋯ menu: a hosted chart has an address a
// band mate can open; a chart held in the person's Drive does not.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false, leadingGroupId: null, leaderTakeoverName: null,
    shareSong: vi.fn(), stopSharing: vi.fn(), syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(), getSessionForGroup: vi.fn(() => null), updatePlayhead: vi.fn(),
  }),
}));

const CHART = 'Title: Share Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |';

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  return render(
    <BarstockViewer
      chartContent={CHART}
      songTitle="Share Me"
      defaultKey="C"
      tempoBpm={null}
      tempoStyle={null}
      timeSignature={null}
      composer={null}
      onClose={vi.fn()}
      {...props}
    />,
  );
}

describe('BarstockViewer Share link', () => {
  it('a hosted chart has the row in ⋯', () => {
    renderChart({ songID: 'nico/share-me' });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByRole('button', { name: 'Share link' })).toBeTruthy();
  });

  it('a chart held in Drive has no row', () => {
    renderChart({ songID: 'drv:f1' });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByRole('button', { name: 'Share link' })).toBeNull();
  });

  it('tapping it copies the chart address with the key on view, and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    renderChart({ songID: 'nico/share-me' });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/song/share-me?key=c`));
    await waitFor(() => expect(screen.getByTestId('share-link-notice').textContent).toBe('Link copied'));
    // The menu closed on tap.
    expect(screen.queryByRole('button', { name: 'Share link' })).toBeNull();
  });

  it('on the chords view, copies the sheet link with its octave and view=chords', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    renderChart({
      songID: 'nico/share-me', derived: true, onBackToSheet: vi.fn(),
      rendition: { title: 'Share Me', concertKey: 'c', octaveOffset: -1 } as React.ComponentProps<typeof BarstockViewer>['rendition'],
    });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/song/share-me?key=c&octave=-1&view=chords`));
  });

  it('the row takes neither protected accessible name', () => {
    renderChart({ songID: 'nico/share-me' });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByRole('button', { name: 'Chart Viewing Options' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Chart Options' })).toHaveLength(1);
  });
});
