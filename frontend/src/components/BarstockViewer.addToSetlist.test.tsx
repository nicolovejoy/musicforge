// @vitest-environment happy-dom
//
// #309: Add to Setlist used to be a hover-only dropdown — a 4px dead band
// between the trigger and the panel meant moving the pointer toward the panel
// dismissed it before you got there. It is now a click-to-open backdrop
// modal (AddToSetlistModal), matching Chart Options and the key pickers.
// These tests pin the trigger's behavior in the barstock viewer shell;
// AddToSetlistModal.test.tsx pins the modal's own contract. Mock setup
// follows barstockKeyPicker.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';
import type { Setlist } from '@/types/setlist';

afterEach(cleanup);

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

const setlistsState = vi.hoisted(() => ({
  setlists: [] as Setlist[],
  addItem: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: setlistsState.setlists,
    loading: false,
    addItem: setlistsState.addItem,
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false,
    leadingGroupId: null,
    leaderTakeoverName: null,
    shareSong: vi.fn(),
    stopSharing: vi.fn(),
    syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
    updatePlayhead: vi.fn(),
  }),
}));

const MAJOR_CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

function makeSetlist(overrides: Partial<Setlist> = {}): Setlist {
  return {
    id: 'sl-1',
    name: 'Friday Gig',
    ownerId: 'u1',
    shares: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [],
    ...overrides,
  };
}

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  return render(
    <BarstockViewer
      chartContent={MAJOR_CHART}
      songTitle="All of Me"
      defaultKey="C"
      tempoBpm={null}
      tempoStyle={null}
      timeSignature={null}
      composer={null}
      onClose={vi.fn()}
      {...props}
    />
  );
}

const trigger = () => screen.getByRole('button', { name: 'Add to Setlist' });

describe('BarstockViewer Add to Setlist trigger (#309)', () => {
  afterEach(() => {
    setlistsState.setlists = [];
    setlistsState.addItem.mockReset();
  });

  it('does NOT open on hover — clicking is the only way in', () => {
    renderChart();
    fireEvent.mouseEnter(trigger());
    fireEvent.mouseMove(trigger());
    expect(screen.queryByPlaceholderText('Create new setlist...')).toBeNull();
  });

  it('opens the modal on click', () => {
    setlistsState.setlists = [makeSetlist()];
    renderChart();
    fireEvent.click(trigger());
    expect(screen.getByText('Friday Gig')).toBeTruthy();
  });

  // #693: the paged toolbar has backdrop-blur, which makes it the containing
  // block for any `position: fixed` descendant — rendered inline, the modal's
  // inset-0 backdrop covered only the toolbar's band and the panel sat half
  // off-screen, in the toolbar's dark ink over a studio-dark surface. The
  // modal is portaled, so it must not be inside the toolbar's subtree.
  it('renders the modal outside the toolbar (portaled), so the toolbar blur and ink scope cannot reach it', () => {
    setlistsState.setlists = [makeSetlist()];
    renderChart();
    fireEvent.click(trigger());
    const dialog = screen.getByRole('dialog', { name: 'Add to Setlist' });
    const toolbar = screen.getByTestId('barstock-toolbar');
    expect(toolbar.contains(dialog)).toBe(false);
    expect(dialog.closest('.viewer-floating-ink')).toBeNull();
  });

  it('MUTATION GUARD — moving the mouse off the trigger after opening does not close it (this is the #309 bug)', () => {
    setlistsState.setlists = [makeSetlist()];
    renderChart();
    fireEvent.click(trigger());
    expect(screen.getByText('Friday Gig')).toBeTruthy();

    fireEvent.mouseLeave(trigger());
    fireEvent.mouseMove(document.body);

    expect(screen.getByText('Friday Gig')).toBeTruthy();
  });

  it('Escape closes the modal without closing the whole viewer', () => {
    setlistsState.setlists = [makeSetlist()];
    const onClose = vi.fn();
    renderChart({ onClose });
    fireEvent.click(trigger());
    expect(screen.getByText('Friday Gig')).toBeTruthy();

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(screen.queryByText('Friday Gig')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clicking a setlist row adds the chart at the currently viewed key, with its songID and chart id (chart library stage 1)', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderChart({ songID: 'drv:f1', chartId: 'nico/all-of-me' });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    // #240: AddToSetlistModal normalizes to API form ('C' -> 'c') at the write site.
    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'All of Me',
      songID: 'drv:f1',
      chartId: 'nico/all-of-me',
      rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 },
    });
  });

  it('a chart with no id of any kind (a songwriter preview) still adds by title', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderChart();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'All of Me',
      songID: null,
      rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 },
    });
  });

  it('does not store a rendition tempo equal to the CATALOG tempo as an override', () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderChart({
      tempoBpm: 120,
      timeSignature: '4/4',
      rendition: { title: 'All of Me', concertKey: 'C', octaveOffset: 0, tempoBpm: 120, timeSignature: '4/4' },
      catalogTempo: { tempoBpm: 120, timeSignature: '4/4' },
    });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'All of Me',
      songID: null,
      rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0 },
    });
  });

  it('keeps a tempo override the chart was opened at (the opened tempo carries it, the catalog does not)', () => {
    // Opened from a setlist item at 180: the opened tempo (defaultTempoBpm)
    // already holds the override, so only the catalog tempo decides.
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderChart({
      tempoBpm: 180,
      timeSignature: '4/4',
      defaultTempoBpm: 180,
      defaultTimeSignature: '4/4',
      rendition: { title: 'All of Me', concertKey: 'C', octaveOffset: 0, tempoBpm: 180, timeSignature: '4/4' },
      catalogTempo: { tempoBpm: 120, timeSignature: '4/4' },
    });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'All of Me',
      songID: null,
      rendition: { title: 'All of Me', concertKey: 'c', octaveOffset: 0, tempoBpm: 180 },
    });
  });
});
