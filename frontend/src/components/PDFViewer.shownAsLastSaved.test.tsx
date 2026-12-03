// @vitest-environment happy-dom
//
// #1012: a setlist chart opened offline from the copy saved under another
// Layout or Hide lyrics preference says so, in one line over the chart. The
// line is chart chrome: the translucent wash, never an opaque surface
// (docs/decisions.md 2026-09-18). Mock scaffold follows
// PDFViewer.covered.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import type { Setlist } from '@/types/setlist';
import { SHOWN_AS_LAST_SAVED } from './offlineLastSavedCopy';
import { VIEWER_CHROME_BACKDROP } from '@/utils/viewerToolbarLogic';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setlistState.value = { setlist: null, loading: false };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
}));

const FRIDAY: Setlist = {
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'u1',
  shares: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [{ id: 'item-1', songTitle: 'Test Song', position: 0, notes: 'skip the second chorus' }],
} as unknown as Setlist;

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [FRIDAY],
    loading: false,
    addItem: vi.fn(),
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => setlistState.value,
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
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
  }),
}));

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false,
    currentBeat: 0,
    totalBeatsPlayed: 0,
    songBeatsPlayed: 0,
    songMeasure: 0,
    isCountingIn: false,
    countInBeatsRemaining: 0,
    currentCountInBeat: -1,
    countInBars: 0,
    bpm: 120,
    timeSignature: '4/4',
    beatsPerMeasure: 4,
    soundType: 'woodBlock',
    subdivisionFeel: 'straight',
    volume: 0.8,
    visualIntensity: 'moderate',
    beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null,
    catalogBpm: 120,
    catalogTimeSig: '4/4',
    hasUserOverride: false,
    tempoLoaded: true,
    sessionActive: false,
    setBpm: vi.fn(),
    adjustBpm: vi.fn(),
    setTimeSignature: vi.fn(),
    setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(),
    setVisualIntensity: vi.fn(),
    setCountInBars: vi.fn(),
    cycleBeatLevel: vi.fn(),
    toggle: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    tap: vi.fn(),
    endSession: vi.fn(),
    resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(),
    songChanged: vi.fn(),
    syncFromRendition: vi.fn(), visualActive: false, startPreview: vi.fn(),
  };
}

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return {
    ...actual,
    useMetronome: () => baseMetronome(),
    MetronomeOverlay: () => null,
  };
});


const METADATA: PdfMetadata = {
  songTitle: 'Test Song',
  songID: 'song-1',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

function viewer(metadata: PdfMetadata) {
  return <PDFViewer pdfUrl="blob:saved-chart" metadata={metadata} onClose={vi.fn()} />;
}

describe('the "shown as last saved" line (#1012)', () => {
  it('shows the line, from the copy module, over a chart marked shownAsLastSaved', () => {
    render(viewer({ ...METADATA, shownAsLastSaved: true }));
    const line = screen.getByTestId('shown-as-last-saved');
    expect(line.textContent).toBe(SHOWN_AS_LAST_SAVED);
    expect(SHOWN_AS_LAST_SAVED).toBe('Shown as last saved. Open it again when you are online to update it.');
    expect(line.getAttribute('role')).toBe('status');
  });

  it('is translucent chart chrome and takes no input', () => {
    render(viewer({ ...METADATA, shownAsLastSaved: true }));
    const line = screen.getByTestId('shown-as-last-saved');
    for (const name of VIEWER_CHROME_BACKDROP.split(' ')) expect(line.classList.contains(name)).toBe(true);
    expect(line.className).not.toMatch(/bg-(white|chrome|surface)/);
    expect(line.parentElement!.classList.contains('pointer-events-none')).toBe(true);
  });

  it('shows nothing over any other chart', () => {
    render(viewer(METADATA));
    expect(screen.queryByTestId('shown-as-last-saved')).toBeNull();
  });
});
