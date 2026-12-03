// @vitest-environment happy-dom
//
// #718: the BarStock viewer's Delete is App's decision. The viewer shows it
// when it is handed `onDelete` (a Drive chart has no ownerId check: the file
// is the holder's own) and confirms with the words App hands it, so a Drive
// chart asks about Drive Trash and a catalog chart asks about the catalog.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';

// happy-dom ships no window.confirm, so spyOn needs something to wrap.
beforeEach(() => {
  vi.stubGlobal('confirm', () => true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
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

const CHART = 'Title: Smoke 717\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  return render(
    <BarstockViewer
      chartContent={CHART}
      songTitle="Smoke 717"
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

describe('BarstockViewer Delete (#718)', () => {
  it('shows Delete for a Drive chart with no ownerId at all, because App decided', () => {
    renderChart({ songID: 'drv:f1', onDelete: vi.fn(), deleteConfirmText: 'Move "Smoke 717" to Drive Trash?' });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByLabelText('Delete song')).toBeTruthy();
  });

  it('shows no Delete when App hands no onDelete, even for the owner', () => {
    renderChart({ ownerId: 'u1' });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Delete song')).toBeNull();
  });

  it('a derived chart hides Delete even with onDelete', () => {
    renderChart({ derived: true, onBackToSheet: vi.fn(), ownerId: 'u1', onDelete: vi.fn(), deleteConfirmText: 'x' });
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Delete song')).toBeNull();
  });

  it('confirms with the text App handed it, then calls onDelete', () => {
    const onDelete = vi.fn();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderChart({ songID: 'drv:f1', onDelete, deleteConfirmText: 'Move "Smoke 717" to Drive Trash?' });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Delete song'));
    expect(confirmSpy).toHaveBeenCalledWith('Move "Smoke 717" to Drive Trash?');
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('a declined confirm calls nothing', () => {
    const onDelete = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderChart({ songID: 'drv:f1', onDelete, deleteConfirmText: 'Move "Smoke 717" to Drive Trash?' });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Delete song'));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('without deleteConfirmText it still asks the catalog question (old callers)', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderChart({ ownerId: 'u1', onDelete: vi.fn() });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Delete song'));
    expect(confirmSpy).toHaveBeenCalledWith('Delete "Smoke 717" from the catalog?');
  });
});
