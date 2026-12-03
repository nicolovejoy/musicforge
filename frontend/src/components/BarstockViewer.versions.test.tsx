// @vitest-environment happy-dom
//
// Chart import Phase 3: Versions is a ⋯ row of the BarStock viewer, shown only
// when App hands `onShowVersions`. A swap to another BarStock version keeps this
// viewer mounted, so the old chart's key must not carry over.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';
import copy from '@/content/songVersions.json';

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

const WAVE = 'Title: Wave\nKey: D\n\n[A]\n| D | D | A7 | A7 |';
const WAVE_OWN = 'Title: Wave\nKey: F\n\n[A]\n| F | F | C7 | C7 |';

const props = (extra: Partial<React.ComponentProps<typeof BarstockViewer>> = {}): React.ComponentProps<typeof BarstockViewer> => ({
  chartContent: WAVE,
  songTitle: 'Wave',
  songID: 'wave-hosted',
  defaultKey: 'D',
  tempoBpm: null,
  tempoStyle: null,
  timeSignature: null,
  composer: null,
  onClose: vi.fn(),
  ...extra,
});

const openMore = () => fireEvent.click(screen.getByLabelText('More options'));

describe('BarstockViewer Versions (chart import Phase 3)', () => {
  it('⋯ holds Versions when App hands onShowVersions', () => {
    render(<BarstockViewer {...props({ onShowVersions: vi.fn() })} />);
    openMore();
    expect(screen.getByRole('button', { name: copy.menuRow }).textContent).toBe(copy.menuRow);
  });

  it('a tap calls onShowVersions once and closes the menu', () => {
    const onShowVersions = vi.fn();
    render(<BarstockViewer {...props({ onShowVersions })} />);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: copy.menuRow }));
    expect(onShowVersions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: copy.menuRow })).toBeNull();
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
  });

  it('⋯ holds no Versions without onShowVersions', () => {
    render(<BarstockViewer {...props()} />);
    openMore();
    expect(screen.queryByRole('button', { name: copy.menuRow })).toBeNull();
  });

  it('a version loading in this chart\'s place shows a spinner, is announced, and leaves Close in reach', () => {
    const view = render(<BarstockViewer {...props()} />);
    const status = screen.getByTestId('viewer-transition-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');
    expect(screen.queryByTestId('barstock-transition')).toBeNull();

    view.rerender(<BarstockViewer {...props({ isTransitioning: true, transitionLabel: copy.opening })} />);
    expect(screen.getByTestId('viewer-transition-status')).toBe(status);
    expect(status.textContent).toBe(copy.opening);
    expect(status.closest('[inert]')).toBeNull();
    expect(status.closest('[aria-hidden="true"]')).toBeNull();
    // The spinner sits under the toolbar (z-30), so Close is not behind it.
    expect(screen.getByTestId('barstock-transition').className).toContain('z-20');
    const close = document.querySelector('[data-viewer-close]');
    expect(close).not.toBeNull();
    expect(close!.closest('[inert]')).toBeNull();
  });

  it('another version opened in this viewer shows its own key, not the old chart\'s', () => {
    const view = render(<BarstockViewer {...props({ initialViewKey: 'E' })} />);
    const chip = () => screen.getByRole('button', { name: 'Chart Options' });
    expect(chip().textContent).toBe('E');
    view.rerender(<BarstockViewer {...props({ chartContent: WAVE_OWN, songID: 'drv:own', defaultKey: 'F', initialViewKey: 'F' })} />);
    expect(chip().textContent).toBe('F');
  });
});
