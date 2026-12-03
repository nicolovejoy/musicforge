// @vitest-environment happy-dom
//
// Rendition propagation review, leak 1: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
//
// The Groove Sync leader share must carry the octave the leader is looking at.
// PDFViewer itself is correct given its props; the stale value comes from
// above (App.tsx used to pass songViewer.viewer.octaveOffset, a twin the Chart
// Options path never moved; it now passes the one rendition). So this test wires the real
// useSongViewer into PDFViewer exactly the way App.tsx does and drives the
// octave through handleUpdateRendition, the path Chart Options uses.
//
// Mocks cloned from PDFViewer.grooveSyncUploaded.test.tsx (async react-pdf
// Document firing onLoadSuccess, hoisted shareSong spy with isLeading true),
// plus the api/StorageContext/usageBeacon mocks useSongViewer.integration
// .test.tsx uses for the hook.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React, { useEffect } from 'react';
import { render, cleanup, waitFor, act, screen, fireEvent } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { MetronomeState } from './Metronome';
import { useSongViewer, type UseSongViewerReturn } from '@/hooks/useSongViewer';
import { normalizeAvailableOptions } from '@/types/catalog';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { SharedSong } from '@/services/grooveSyncService';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  // Async onLoadSuccess: see PDFViewer.grooveSyncUploaded.test.tsx for why a
  // synchronous call would be clobbered by PDFViewer's pdfUrl reset effect.
  Document: ({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (info: { numPages: number }) => void }) => {
    const fired = React.useRef(false);
    React.useEffect(() => {
      if (!fired.current) {
        fired.current = true;
        setTimeout(() => onLoadSuccess?.({ numPages: 1 }), 0);
      }
    }, [onLoadSuccess]);
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

// #987: the leader's Layout preference, changed between renders by the tests.
const profile = vi.hoisted(() => ({ chartLayout: 'spacious' as 'spacious' | 'compact' | 'extraCompact' }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false, chartLayout: profile.chartLayout }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }),
}));

vi.mock('@/services/api', () => ({
  api: { generatePDF: vi.fn(), setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

const grooveSync = vi.hoisted(() => ({
  shareSong: vi.fn().mockResolvedValue(undefined),
  // #825: the follower cases below render a viewer that is not leading.
  isLeading: true,
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: grooveSync.isLeading,
    leadingGroupId: 'g1',
    leaderTakeoverName: null,
    shareSong: grooveSync.shareSong,
    stopSharing: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
  }),
}));

const metronomeSpies = vi.hoisted(() => ({ syncFromRendition: vi.fn() }));

// Leak 2 guard: capture what PDFViewer seeds Chart Options with.
const chartOptions = vi.hoisted(() => ({ props: null as null | { currentOctaveOffset?: number } }));
vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: (props: { currentOctaveOffset?: number }) => {
    chartOptions.props = props;
    return <div data-testid="chart-options-modal" />;
  },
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
    syncFromRendition: metronomeSpies.syncFromRendition, visualActive: false, startPreview: vi.fn(),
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

import { api } from '@/services/api';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const lushLife: SongSummary = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: ['hideLyrics'], choices: {} },
  has_lyrics: true,
  tempo_bpm: 96,
  time_signature: '3/4',
};

const catalog: SongSummary[] = [lushLife];

// Same useSongViewer deps as useSongViewer.integration.test.tsx's harness.
function useViewerForTest() {
  return useSongViewer({
    instrument: piano,
    catalog,
    navigate: vi.fn() as never,
    location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
    addHistoryEntry: vi.fn(),
    getPreferredKey: (_ref, defaultKey) => defaultKey,
    setPreferredKey: vi.fn().mockResolvedValue(undefined),
    updateSetlistItem: vi.fn().mockResolvedValue(undefined),
    buildMetadata: (songTitle, key, result, catalogEntry) => ({
      songTitle: catalogEntry?.title ?? songTitle,
      key,
      defaultKey: catalogEntry?.default_key ?? key,
      clef: 'treble',
      cached: result.cached,
      generationTimeMs: result.generation_time_ms,
      availableParams: catalogEntry?.available_params ?? [],
      availableOptions: normalizeAvailableOptions(catalogEntry?.available_options),
      hasLyrics: catalogEntry?.has_lyrics ?? true,
      format: catalogEntry?.format,
      tempoBpm: catalogEntry?.tempo_bpm ?? null,
      tempoStyle: catalogEntry?.tempo_style ?? null,
      timeSignature: catalogEntry?.time_signature ?? null,
    }),
  });
}

const hookRef: { current: UseSongViewerReturn | null } = { current: null };

// The PDFViewer prop mapping is copied from App.tsx (the `viewer.kind === 'pdf'`
// branch), minus ErrorBoundary and the derived-chart button.
type FollowProps = Pick<React.ComponentProps<typeof PDFViewer>, 'isFollowing' | 'showFollowerView' | 'leaderName' | 'onReturnToFollower'>;

function AppLikeHarness({ follow }: { follow?: FollowProps } = {}) {
  const songViewer = useViewerForTest();
  useEffect(() => {
    hookRef.current = songViewer;
  });
  if (songViewer.viewer?.kind !== 'pdf') return null;
  return (
    <PDFViewer
      pdfUrl={songViewer.viewer.pdfUrl}
      metadata={songViewer.viewer.metadata}
      setlistNav={songViewer.navigation}
      isTransitioning={songViewer.isTransitioning}
      onClose={songViewer.close}
      instrument={piano}
      onUpdateRendition={songViewer.handleUpdateRendition}
      rendition={songViewer.viewer.rendition}
      onRefresh={songViewer.handleRefresh}
      isFollowing={false}
      {...follow}
    />
  );
}

beforeEach(() => {
  grooveSync.shareSong.mockClear();
  metronomeSpies.syncFromRendition.mockClear();
  hookRef.current = null;
  chartOptions.props = null;
  profile.chartLayout = 'spacious';
  // Distinct URL per octave so a regenerate swaps pdfUrl (as in production).
  vi.mocked(api.generatePDF).mockImplementation(async (song, key, _t, _c, _l, octaveOffset) => ({
    url: `https://test.local/${song}-${key}-${octaveOffset ?? 0}.pdf`,
    cached: false,
    generation_time_ms: 1,
  }));
});

const lastShare = (): SharedSong =>
  grooveSync.shareSong.mock.calls[grooveSync.shareSong.mock.calls.length - 1]?.[1] as SharedSong;

describe('LEAK 1: Groove Sync leader share carries the Chart Options octave', () => {
  it('control: opening a catalog song broadcasts octave 0', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    expect(lastShare().octaveOffset).toBe(0);
    // #683: a hosted chart is 'standard' and never userHeld; with no chart id
    // on its shelf entry (none here) it carries no reference fields.
    expect(lastShare().source).toBe('standard');
    expect(lastShare()).not.toHaveProperty('userHeld');
    expect(lastShare()).not.toHaveProperty('chartId');
    expect(lastShare()).not.toHaveProperty('version');
  });

  it('handleUpdateRendition({octaveOffset: 1}) re-broadcasts with octaveOffset 1', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    const callsBefore = grooveSync.shareSong.mock.calls.length;

    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ octaveOffset: 1 });
    });
    const viewer = hookRef.current!.viewer;
    expect(viewer?.kind === 'pdf' && viewer.rendition.octaveOffset).toBe(1);

    // The regenerate swaps pdfUrl, the page reloads, and the share effect
    // fires again: wait for that re-broadcast, then read what it carried.
    await waitFor(() => expect(grooveSync.shareSong.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(
      lastShare().octaveOffset,
      'LEAK 1: the leader re-broadcast the stale octave; followers keep the old one',
    ).toBe(1);
  });

  it('LEAK 2 guard: Chart Options reopened after an octave bump is seeded from the rendition', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ octaveOffset: 1 });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal')).toBeTruthy();
    expect(
      chartOptions.props?.currentOctaveOffset,
      'LEAK 2: Chart Options reopened at the stale octave; the next edit would re-send it',
    ).toBe(1);
  });

  it('a tempo-only rendition change re-broadcasts the tempo (the share keys on the whole rendition)', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    const callsBefore = grooveSync.shareSong.mock.calls.length;

    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ tempoBpm: 150 });
    });
    await waitFor(() => expect(grooveSync.shareSong.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(lastShare()).toMatchObject({ title: 'Lush Life', octaveOffset: 0, tempoBpm: 150, currentPage: 0 });
  });

  it('a tempo-only change does not re-engrave: no regenerate, no page write; the share carries the tempo', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(lastShare()).toMatchObject({ pageCount: 1 }));
    vi.mocked(api.generatePDF).mockClear();
    const callsBefore = grooveSync.shareSong.mock.calls.length;

    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ tempoBpm: 150 });
    });
    await waitFor(() => expect(grooveSync.shareSong.mock.calls.length).toBeGreaterThan(callsBefore));
    // The same document: the page and its count ride on unchanged.
    expect(lastShare()).toMatchObject({ title: 'Lush Life', tempoBpm: 150, currentPage: 0, pageCount: 1 });
    expect(api.generatePDF).not.toHaveBeenCalled();
  });

  it('a render-affecting change (octave) re-engraves: the leader resets to page 1 and followers follow; same title, so the context merges', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(lastShare()).toMatchObject({ pageCount: 1 }));
    vi.mocked(api.generatePDF).mockClear();

    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ octaveOffset: 1 });
    });
    expect(api.generatePDF).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(lastShare()).toMatchObject({ octaveOffset: 1, currentPage: 0, pageCount: 1 }));
    // Same title → the leader's writer makes a same-song update, which does not
    // re-stamp songStartedAt (GrooveSyncContext.leaderWriter.test.tsx, test 5).
    expect(lastShare().title).toBe('Lush Life');
  });

  it('LEAK 9 wiring: the metronome sync carries the song default as the baseline, the rendition as the live tempo', async () => {
    render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(metronomeSpies.syncFromRendition).toHaveBeenLastCalledWith(
      96, '3/4', { catalogBpm: 96, catalogTimeSig: '3/4' },
    ));
    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ tempoBpm: 150 });
    });
    await waitFor(() => expect(metronomeSpies.syncFromRendition).toHaveBeenLastCalledWith(
      150, '3/4', { catalogBpm: 96, catalogTimeSig: '3/4' },
    ));
  });
});

// #987: the leader's resolved layout rides the share, and it is the layout the
// chart on screen was drawn with: the preference that goes with the PDF the
// viewer shows, under the chart's own explicit choice.
describe("the leader share carries the layout the leader's chart is drawn with (#987)", () => {
  async function openLushLife() {
    const view = render(<AppLikeHarness />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    return view;
  }

  it("an untouched chart with the context at Compact shares layout 'compact', top-level, with no layout name in params", async () => {
    profile.chartLayout = 'compact';
    await openLushLife();
    expect(lastShare().layout).toBe('compact');
    for (const name of ['noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks']) {
      expect(lastShare().params ?? {}).not.toHaveProperty(name);
    }
  });

  it("the chart's explicit choice wins over the preference", async () => {
    profile.chartLayout = 'compact';
    await openLushLife();
    const callsBefore = grooveSync.shareSong.mock.calls.length;
    await act(async () => {
      await hookRef.current!.handleUpdateRendition({
        options: { noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false },
      });
    });
    await waitFor(() => expect(grooveSync.shareSong.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(lastShare().layout).toBe('spacious');
  });

  it('a change of the preference alone, with no new PDF, does not re-share; the share keeps the layout the chart was drawn with', async () => {
    profile.chartLayout = 'compact';
    const view = await openLushLife();
    const callsBefore = grooveSync.shareSong.mock.calls.length;

    profile.chartLayout = 'extraCompact';
    view.rerender(<AppLikeHarness />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(grooveSync.shareSong.mock.calls.length).toBe(callsBefore);
    expect(lastShare().layout).toBe('compact');

    // A re-share for another reason (tempo: no new PDF) still names the
    // layout on screen, not the new preference.
    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ tempoBpm: 150 });
    });
    await waitFor(() => expect(grooveSync.shareSong.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(lastShare()).toMatchObject({ tempoBpm: 150, layout: 'compact' });
  });

  it('once a new PDF arrives after the change, the share carries the new layout', async () => {
    profile.chartLayout = 'compact';
    const view = await openLushLife();

    profile.chartLayout = 'extraCompact';
    view.rerender(<AppLikeHarness />);
    const callsBefore = grooveSync.shareSong.mock.calls.length;

    // An octave change regenerates: a new pdfUrl, drawn under the new preference.
    await act(async () => {
      await hookRef.current!.handleUpdateRendition({ octaveOffset: 1 });
    });
    await waitFor(() => expect(lastShare()).toMatchObject({ octaveOffset: 1, layout: 'extraCompact' }));
    expect(grooveSync.shareSong.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  const baseMetadata = {
    songTitle: 'Peaceful Day', key: 'f', defaultKey: 'f', clef: 'treble', cached: false, generationTimeMs: 1,
  };

  it('a BarStock chart shares no layout', async () => {
    profile.chartLayout = 'compact';
    render(
      <PDFViewer
        pdfUrl="https://test.local/peaceful-day.pdf"
        metadata={{ ...baseMetadata, format: 'barstock' }}
        onClose={vi.fn()}
        instrument={piano}
        rendition={{ title: 'Peaceful Day', concertKey: 'f', octaveOffset: 0 }}
        isFollowing={false}
      />,
    );
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    expect(lastShare()).not.toHaveProperty('layout');
  });

  it('an uploaded PDF shares no layout', async () => {
    profile.chartLayout = 'compact';
    render(
      <PDFViewer
        pdfUrl="blob:https://test.local/scan"
        metadata={{ ...baseMetadata, songTitle: 'Scanned Thing', uploaded: true }}
        onClose={vi.fn()}
        instrument={piano}
        rendition={{ title: 'Scanned Thing', concertKey: '', octaveOffset: 0 }}
        isFollowing={false}
      />,
    );
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    expect(lastShare().source).toBe('pdf');
    expect(lastShare()).not.toHaveProperty('layout');
  });
});

// #825: a follower who Minimized the follower view and opened their own chart
// gets Return in the viewer's row, in the Groove Sync slot before Share.
describe('Return to a minimized session from the PDF viewer (#825)', () => {
  beforeEach(() => { grooveSync.isLeading = false; });
  afterEach(() => { grooveSync.isLeading = true; });

  const pillLabels = () =>
    Array.from(screen.getByTestId('pdf-toolbar-pill').querySelectorAll('button'))
      .filter(b => !b.closest('[data-overflow-menu]'))
      .map(b => b.getAttribute('aria-label'));

  async function open(follow: FollowProps) {
    render(<AppLikeHarness follow={follow} />);
    await act(async () => {
      await hookRef.current!.openFromCatalog(0);
    });
    await waitFor(() => expect(screen.getByTestId('pdf-toolbar-pill')).toBeTruthy());
  }

  it('following with the follower view minimized: Return sits right before Share with band, and a tap returns', async () => {
    const onReturnToFollower = vi.fn();
    await open({ isFollowing: true, showFollowerView: false, leaderName: 'Nico', onReturnToFollower });
    const labels = pillLabels();
    const at = labels.indexOf("Return to Nico's session");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(labels[at + 1]).toBe('Share with band');
    fireEvent.click(screen.getByRole('button', { name: "Return to Nico's session" }));
    expect(onReturnToFollower).toHaveBeenCalledTimes(1);
  });

  it('no Return while the follower view is up', async () => {
    await open({ isFollowing: true, showFollowerView: true, leaderName: 'Nico', onReturnToFollower: vi.fn() });
    expect(screen.queryByRole('button', { name: /Return to/ })).toBeNull();
  });

  it('no Return when not following', async () => {
    await open({ isFollowing: false, showFollowerView: false, leaderName: 'Nico', onReturnToFollower: vi.fn() });
    expect(screen.queryByRole('button', { name: /Return to/ })).toBeNull();
  });
});
