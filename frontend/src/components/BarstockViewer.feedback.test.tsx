// @vitest-environment happy-dom
//
// #391: "Send feedback" inline icon button in the barstock viewer's toolbar
// (in the row whenever it fits; at narrow widths it folds into ⋯, #340),
// hidden while following a Groove Sync session (ruling 4). Mock scaffold
// follows BarstockViewer.addToSetlist.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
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
    />,
  );
}

// #638: at the default (unset) test width, the row's bigger 56px/28px
// buttons leave less room than before, so Send feedback now folds into ⋯
// here. These tests are about whether the control exists at all (row or
// menu) given `isFollowing`, not about where it lives — open ⋯ first when
// it's the only way to reach it.
function openOverflowIfPresent() {
  const trigger = screen.queryByLabelText('More options');
  if (trigger) fireEvent.click(trigger);
}

describe('BarstockViewer "Send feedback" (#391)', () => {
  it('is present in the toolbar when not following', () => {
    renderChart({ isFollowing: false });
    openOverflowIfPresent();
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
  });

  it('is present when isFollowing is undefined', () => {
    renderChart();
    openOverflowIfPresent();
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
  });

  it('is absent from the toolbar while following a Groove Sync session (ruling 4)', () => {
    renderChart({ isFollowing: true });
    openOverflowIfPresent();
    expect(screen.queryByLabelText('Send feedback')).toBeNull();
  });

  // Same menu shape as the PDF viewer (Nico, 2026-11-03): a divider sits
  // directly above Send feedback in the ⋯ menu.
  it('has a divider directly above it in the ⋯ menu', () => {
    renderChart({ isFollowing: false });
    openOverflowIfPresent();
    const prev = screen.getByLabelText('Send feedback').previousElementSibling;
    expect(prev?.className).toContain('border-t');
  });

  it('opens the feedback modal on click', () => {
    renderChart({ isFollowing: false });
    openOverflowIfPresent();
    fireEvent.click(screen.getByLabelText('Send feedback'));
    expect(screen.getByRole('form', { name: 'Send feedback' })).toBeTruthy();
  });
});
