// @vitest-environment happy-dom
//
// #683: a Drive-held BarStock chart (`songID` starting `drv:`) is shared like
// any other. The session names it by reference (`chartId` + `version`, which
// App hands the viewer as props) and marks it `userHeld`, so each follower
// opens their own copy or is told they do not hold it. Until #683 this file
// pinned the opposite (Drive storage slice 1, #475 review finding 8: Share
// hidden, never broadcast). Mirrors PDFViewer.grooveSyncUploaded.test.tsx and
// BarstockViewer.addToSetlist.test.tsx's mock setup.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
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
  useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

// Mutable + a spy the tests read directly, rather than only inferring
// broadcast behavior from toolbar clicks (memory: PDFViewer.grooveSyncUploaded).
const grooveSync = vi.hoisted(() => ({
  shareSong: vi.fn(async () => {}),
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: true,
    leadingGroupId: 'g1',
    leaderTakeoverName: null,
    shareSong: grooveSync.shareSong,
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
    />
  );
}

beforeEach(() => {
  grooveSync.shareSong.mockClear();
});

const lastShare = () =>
  (grooveSync.shareSong.mock.calls as unknown as [string, Record<string, unknown>][]).at(-1)?.[1];

describe('BarstockViewer Groove Sync shares every chart, with its reference (#683)', () => {
  it('a hosted chart shows the Share control and broadcasts while leading, its chart id and version on the wire, no userHeld', async () => {
    renderChart({ songID: 'song-1', chartId: 'neonscribe/all-of-me', chartVersion: 'sha-aom' });
    expect(screen.getByLabelText(/Sharing|Share with band/)).toBeTruthy();
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({ title: 'All of Me', source: 'barstock', chartId: 'neonscribe/all-of-me', version: 'sha-aom' });
    expect(lastShare()).not.toHaveProperty('userHeld');
  });

  it('a Drive-held (#drv) chart shows the Share control', () => {
    renderChart({ songID: 'drv:file123' });
    expect(screen.getByLabelText(/Sharing|Share with band/)).toBeTruthy();
  });

  it('a Drive-held (#drv) chart is broadcast as source "barstock", userHeld, with its chart id and version', async () => {
    renderChart({ songID: 'drv:file123', chartId: 'nico/all-of-me', chartVersion: 'sha-drv' });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(grooveSync.shareSong).toHaveBeenCalledWith('g1', {
      title: 'All of Me',
      concertKey: 'C',
      source: 'barstock',
      octaveOffset: 0,
      currentPage: 0,
      chartId: 'nico/all-of-me',
      version: 'sha-drv',
      userHeld: true,
    }, { startIfNotLeading: false });
  });

  it('a Drive-held chart with no id is still broadcast: userHeld, no chartId (ruling 2)', async () => {
    renderChart({ songID: 'drv:file123' });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({ title: 'All of Me', source: 'barstock', userHeld: true });
    expect(lastShare()).not.toHaveProperty('chartId');
    expect(lastShare()).not.toHaveProperty('version');
  });

  it('a chart id that arrives after the first broadcast (the shelf landed late) re-broadcasts with it', async () => {
    const { rerender } = renderChart({ songID: 'drv:file123' });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).not.toHaveProperty('chartId');
    rerender(
      <BarstockViewer
        chartContent={MAJOR_CHART}
        songTitle="All of Me"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        songID="drv:file123"
        chartId="nico/all-of-me"
        chartVersion="sha-drv"
      />
    );
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(2));
    expect(lastShare()).toMatchObject({ userHeld: true, chartId: 'nico/all-of-me', version: 'sha-drv' });
  });

  it('broadcasts the whole rendition it is handed (leak 10: no longer title + key only), with no page count', async () => {
    renderChart({
      songID: 'song-1',
      rendition: {
        title: 'All of Me',
        concertKey: 'c',
        octaveOffset: 1,
        lyricsLanguage: 'french',
        options: { hideLyrics: true },
        tempoBpm: 100,
        timeSignature: '3/4',
      },
    });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(grooveSync.shareSong).toHaveBeenCalledWith('g1', {
      title: 'All of Me',
      concertKey: 'c',
      source: 'barstock',
      octaveOffset: 1,
      currentPage: 0,
      lyricsLanguage: 'french',
      params: { hideLyrics: true },
      tempoBpm: 100,
      timeSignature: '3/4',
    }, { startIfNotLeading: false });
  });
});

describe('BarstockViewer under the follower view (#830)', () => {
  it('covered, Escape does not close the viewer; uncovered it does', () => {
    const onClose = vi.fn();
    const { unmount } = renderChart({ onClose, covered: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    const onClose2 = vi.fn();
    renderChart({ onClose: onClose2, covered: false });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose2).toHaveBeenCalledTimes(1);
  });

  it('when it becomes covered, focus leaves the viewer and the root is inert', () => {
    // A narrow window moves tools into the ⋯ menu.
    Object.defineProperty(window, 'innerWidth', { value: 320, configurable: true, writable: true });
    const { container, rerender } = renderChart({ covered: false });
    const trigger = screen.getByLabelText('More options') as HTMLButtonElement;
    fireEvent.click(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    rerender(
      <BarstockViewer
        chartContent={MAJOR_CHART}
        songTitle="All of Me"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        covered
      />
    );
    const root = container.querySelector('[data-ground="studio"]') as HTMLElement;
    expect(root.contains(document.activeElement)).toBe(false);
    expect(root.hasAttribute('inert')).toBe(true);
  });
});
