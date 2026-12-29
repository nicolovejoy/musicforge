// @vitest-environment happy-dom
//
// #1073: a BarStock Groove Sync leader tells the context's writer what it
// shows from one function, and names the song each playhead is for; closing
// the chart clears the playhead. The first describe mocks useGrooveSync and
// reads the calls (the other mocks as in
// BarstockViewer.grooveSyncDriveHeld.test.tsx); the second puts the real
// GrooveSyncProvider over the in-memory Firestore and reads the session doc
// (as PDFViewer.grooveSyncLeader.test.tsx does).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';
import { BarstockViewer } from './BarstockViewer';
import { GrooveSyncProvider } from '@/contexts/GrooveSyncContext';
import type { MetronomeState } from './Metronome';
import type { SharedSong } from '@/services/grooveSyncService';
import { fakeFirestore } from '@/test/fakeSessionFirestore';

vi.mock('@/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule);
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

// One object, so the provider's callbacks keep their identity across renders.
const profileValue = vi.hoisted(() => ({
  profile: { displayName: 'Nico', instrument: 'piano', groups: ['g1'] },
  loading: false,
  metronomeAutoStart: false,
  // #197: default on; with no instrument prop the viewer still draws concert.
  barstockWrittenPitch: true,
  getBarstockDefaults: () => undefined,
  setBarstockDefaults: async () => {},
}));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => profileValue }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

const groupsValue = vi.hoisted(() => ({ groups: [{ id: 'g1', name: 'Test Band' }] }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => groupsValue }));

const authValue = vi.hoisted(() => ({ user: { uid: 'u1' }, loading: false }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => authValue }));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

// The mocked context, or the real one (the second describe).
const grooveSync = vi.hoisted(() => ({
  real: false,
  isLeading: true,
  shareSong: vi.fn(async () => {}),
  updatePlayhead: vi.fn(),
  stopSharing: vi.fn(),
  getSessionForGroup: () => null,
}));
vi.mock('@/contexts/GrooveSyncContext', async () => {
  const actual = await vi.importActual<typeof import('@/contexts/GrooveSyncContext')>('@/contexts/GrooveSyncContext');
  const mocked = () => ({
    isLeading: grooveSync.isLeading,
    leadingGroupId: grooveSync.isLeading ? 'g1' : null,
    shareSong: grooveSync.shareSong,
    stopSharing: grooveSync.stopSharing,
    getSessionForGroup: grooveSync.getSessionForGroup,
    updatePlayhead: grooveSync.updatePlayhead,
  });
  // A describe sets `real` before it renders; the real describe unmounts its
  // tree (cleanup) before it sets `real` back, so no mounted tree sees it flip.
  const fromProvider = actual.useGrooveSync;
  return { ...actual, useGrooveSync: () => (grooveSync.real ? fromProvider() : mocked()) };
});

// Fields a spec lays over the playing metronome (a realignment count).
const metronomeOver = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

// A metronome session that is live and playing.
function playingMetronome(): MetronomeState {
  return {
    isPlaying: true, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock', subdivisionFeel: 'straight',
    volume: 0.8, visualIntensity: 'moderate', beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null, catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: true, visualActive: true,
    setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(), setSoundType: vi.fn(), setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(), setVisualIntensity: vi.fn(), setCountInBars: vi.fn(), cycleBeatLevel: vi.fn(),
    toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(), resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(), startPreview: vi.fn(),
  };
}
vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => ({ ...playingMetronome(), ...metronomeOver.value }), MetronomeOverlay: () => null };
});

const CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

const viewer = ({ songTitle = 'All of Me', chartId, chartVersion, derived, chordsFormVersion }: {
  songTitle?: string; chartId?: string; chartVersion?: string; derived?: boolean; chordsFormVersion?: string;
} = {}) => (
  <BarstockViewer
    chartContent={CHART}
    songTitle={songTitle}
    chartId={chartId}
    chartVersion={chartVersion}
    derived={derived}
    chordsFormVersion={chordsFormVersion}
    defaultKey="C"
    tempoBpm={null}
    tempoStyle={null}
    timeSignature={null}
    composer={null}
    onClose={vi.fn()}
    songID="song-1"
  />
);

type ShareCall = [string, SharedSong, { startIfNotLeading?: boolean }?];
const shareCalls = () => grooveSync.shareSong.mock.calls as unknown as ShareCall[];
type PlayheadCall = [Record<string, unknown> | null, SharedSong];
const playheadCalls = () => grooveSync.updatePlayhead.mock.calls as unknown as PlayheadCall[];

afterEach(cleanup);

describe('a BarStock Groove Sync leader names the song each playhead is for (#1073)', () => {
  beforeEach(() => {
    metronomeOver.value = {};
    grooveSync.isLeading = true;
    grooveSync.shareSong.mockClear();
    grooveSync.updatePlayhead.mockClear();
  });

  it('a realignment after an interruption sends the playing playhead again; a plain rerender does not', async () => {
    const view = render(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalledTimes(1));
    grooveSync.updatePlayhead.mockClear();

    view.rerender(viewer());
    expect(grooveSync.updatePlayhead).not.toHaveBeenCalled();

    metronomeOver.value = { realignments: 1 };
    view.rerender(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalledTimes(1));
    expect(playheadCalls()[0][0]).toMatchObject({ playing: true, bpm: 120, beatsPerMeasure: 4 });
  });

  it("a playing metronome sends a playhead with the viewer's song", async () => {
    render(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalled());
    const [playhead, forSong] = playheadCalls()[0];
    expect(playhead).toMatchObject({ playing: true, bpm: 120, beatsPerMeasure: 4 });
    expect(forSong).toMatchObject({ title: 'All of Me', source: 'barstock' });
    // The song the playhead names is the one shared.
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    expect(forSong).toEqual(shareCalls()[0][1]);
  });

  it('unmounting (the chart closed) clears the playhead for that song', async () => {
    const view = render(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalled());
    const song = playheadCalls()[0][1];
    view.unmount();
    expect(grooveSync.updatePlayhead).toHaveBeenLastCalledWith(null, song);
  });

  it('the automatic share carries no pageCount and never starts a session', async () => {
    render(viewer());
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    const [groupId, song, options] = shareCalls()[0];
    expect(groupId).toBe('g1');
    expect(song).toMatchObject({ title: 'All of Me', source: 'barstock', currentPage: 0 });
    expect(song).not.toHaveProperty('pageCount');
    expect(options).toEqual({ startIfNotLeading: false });
  });

  it("the automatic share of the chords view carries view 'chords'; of the chart itself, no view (#1087)", async () => {
    render(viewer({ derived: true }));
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(shareCalls()[0][1]).toMatchObject({ source: 'barstock', view: 'chords' });
    cleanup();
    grooveSync.shareSong.mockClear();
    render(viewer());
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(shareCalls()[0][1]).not.toHaveProperty('view');
  });

  it('the stand-in form version goes out on the chords view only, beside the copy\'s own version', async () => {
    const own = 'a'.repeat(64);
    const form = 'b'.repeat(64);
    render(viewer({ chartId: 'neonscribe/all-of-me', chartVersion: own, derived: true, chordsFormVersion: form }));
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(shareCalls()[0][1]).toMatchObject({ view: 'chords', version: own, formVersion: form });
    cleanup();
    grooveSync.shareSong.mockClear();
    render(viewer({ chartId: 'neonscribe/all-of-me', chartVersion: own, chordsFormVersion: form }));
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(shareCalls()[0][1]).toMatchObject({ version: own });
    expect(shareCalls()[0][1]).not.toHaveProperty('formVersion');
  });

  it("a person's Share passes no option, so it may start a session", async () => {
    grooveSync.isLeading = false;
    render(viewer());
    expect(grooveSync.shareSong).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Share with band' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Test Band' }));
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(shareCalls()[0]).toHaveLength(2);
    expect(shareCalls()[0][1]).toMatchObject({ title: 'All of Me', source: 'barstock' });
  });

  it('a chart id that lands while playing, same title: a playing playhead goes out again for the song with the id', async () => {
    const view = render(viewer());
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalledTimes(1));
    grooveSync.updatePlayhead.mockClear();

    view.rerender(viewer({ chartId: 'pub/x' }));
    await waitFor(() => expect(grooveSync.updatePlayhead).toHaveBeenCalledTimes(1));
    const [playhead, forSong] = playheadCalls()[0];
    expect(playhead).toMatchObject({ playing: true, bpm: 120, beatsPerMeasure: 4 });
    expect(forSong).toMatchObject({ title: 'All of Me', chartId: 'pub/x' });
  });
});

describe('a BarStock leader over the real provider (#1073)', () => {
  const DOC = 'groups/g1/session/u1';
  beforeEach(() => {
    grooveSync.real = true;
    fakeFirestore.reset();
  });
  afterEach(() => {
    // This hook runs before the file's afterEach(cleanup): unmount first.
    cleanup();
    grooveSync.real = false;
  });

  it('BarStock A playing, then close the chart: the doc has no playhead, and the session goes on', async () => {
    const view = render(<GrooveSyncProvider>{viewer()}</GrooveSyncProvider>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Share with band' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Test Band' }));
    await waitFor(() => expect(fakeFirestore.docs.get(DOC)?.playhead).toMatchObject({ playing: true, songSeq: 1 }));

    view.rerender(<GrooveSyncProvider>{null}</GrooveSyncProvider>);
    await waitFor(() => expect(fakeFirestore.docs.get(DOC)).not.toHaveProperty('playhead'));
    expect(fakeFirestore.docs.get(DOC)?.currentSong).toMatchObject({ title: 'All of Me', songSeq: 1 });
  });

  /** Rendered over the real provider, shared through the menu, with A's playhead on the doc. */
  async function leadPlaying() {
    const view = render(<GrooveSyncProvider>{viewer()}</GrooveSyncProvider>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Share with band' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Test Band' }));
    await waitFor(() => expect(fakeFirestore.docs.get(DOC)?.playhead).toMatchObject({ playing: true, songSeq: 1 }));
    return view;
  }

  it('BarStock A playing, then its chart id lands under the same title: the doc keeps a playing playhead, with the new songSeq', async () => {
    const view = await leadPlaying();

    view.rerender(<GrooveSyncProvider>{viewer({ chartId: 'pub/x' })}</GrooveSyncProvider>);
    await waitFor(() => expect(fakeFirestore.docs.get(DOC)?.currentSong).toMatchObject({ chartId: 'pub/x', songSeq: 2 }));
    expect(fakeFirestore.docs.get(DOC)?.currentSong).toMatchObject({ title: 'All of Me', chartId: 'pub/x', songSeq: 2 });
    expect(fakeFirestore.docs.get(DOC)?.playhead).toMatchObject({ playing: true, songSeq: 2 });
  });

  it('BarStock A playing, then another title: the doc ends with no playhead', async () => {
    const view = await leadPlaying();

    view.rerender(<GrooveSyncProvider>{viewer({ songTitle: 'Autumn Leaves' })}</GrooveSyncProvider>);
    await waitFor(() => expect(fakeFirestore.docs.get(DOC)?.currentSong).toMatchObject({ title: 'Autumn Leaves', songSeq: 2 }));
    // Past the writer's window and a microtask or two.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(fakeFirestore.docs.get(DOC)).not.toHaveProperty('playhead');
  });
});
