// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { GrooveSyncFollower } from './GrooveSyncFollower';
import { ReaderPublisherContext } from '@/contexts/ReaderPublisherContext';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import { makeSession as makeTestSession } from '@/test/grooveSyncSession';
import type { SongSummary } from '@/types/catalog';
import type { UseSongViewerReturn } from '@/hooks/useSongViewer';
import { api } from '@/services/api';
import { setTelemetrySink } from '@/services/telemetry';
import { beginPdfLoadTiming, pdfLoadTimingSize, resetPdfLoadTiming } from '@/utils/pdfLoadTiming';
import { SONG_CHANGE_BANNER_MS } from '@/lib/followerSongBannerLogic';
import { installChartRenderer, type RenderChartRequest, type RenderChartResult } from '@/services/renderChart';
import { OWN_LILYPOND_NOT_AVAILABLE_YET } from '@/services/renderChartCopy';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import { InMemoryScoreMirror, type ScoreMirror } from '@/storage/scoreMirror';
import manySongsPdf from '@/content/manySongsPdf.json';
import { PAGE_INDICATOR_BAND_PX } from '@/lib/songbookGeometry';
import { FOLLOWER_READY_WAIT_MS } from '@/utils/followerReadyWaitLogic';

// --- Mocks ---

// Mutable holder so tests can swap the context value between rerenders
const grooveSyncValue: { current: Record<string, unknown> } = { current: {} };

vi.mock('@/firebase', () => ({ db: {}, auth: {} }));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => grooveSyncValue.current,
}));

// Mutable so a test can switch the follower's own instrument mid-session.
const profileValue = { current: { displayName: 'Nico', instrument: 'piano' } };
// #197: the reader's own written-pitch setting (default on).
const writtenPitchValue = { current: true };
// #824: the reader's Your view settings (barlines, text size), read by the
// follower's paged sheet exactly as the BarStock viewer reads them.
const barstockDefaultsValue: { current: Record<string, unknown> | undefined } = { current: undefined };
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: profileValue.current,
    barstockWrittenPitch: writtenPitchValue.current,
    getBarstockDefaults: () => barstockDefaultsValue.current,
  }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'user1' } }),
}));

vi.mock('@/services/grooveSyncService', () => ({
  getSessionLiveness: vi.fn(() => null),
}));

vi.mock('@/services/api', () => ({
  api: { generatePDF: vi.fn() },
}));

// #367: the follower emits `song_open` through the camp beacon, same as the
// browse path. Mocked so the assertion is on the call, not on prod gating.
const sendTelemetry = vi.fn();
vi.mock('@/services/usageBeacon', () => ({
  sendTelemetry: (...args: unknown[]) => sendTelemetry(...args),
}));

// #1087: the on-device store a chords view reads its form from first (null by
// default: no device library), and the one GET behind it.
const mirrorValue: { current: ScoreMirror | null } = { current: null };
vi.mock('@/contexts/MirrorContext', () => ({
  useScoreMirror: () => mirrorValue.current,
}));
const fetchForm = vi.fn();
vi.mock('@/services/deviceLibraryFetch', async (importActual) => ({
  ...(await importActual<typeof import('@/services/deviceLibraryFetch')>()),
  fetchForm: (...args: unknown[]) => fetchForm(...args),
}));

// Mutable page count for the mocked Document; 0 = never fire onLoadSuccess
// (preserves the behavior every pre-#343 test was written against). While it
// is 0 a document has not loaded yet: setting it later and re-rendering loads
// it then.
const mockNumPages = { current: 0 };

vi.mock('react-pdf', () => ({
  Document: ({ children, file, onLoadSuccess }: { children?: React.ReactNode; file?: unknown; onLoadSuccess?: (info: { numPages: number }) => void }) => {
    // Fires once per `file`, as react-pdf loads each document it is handed once.
    const firedFor = React.useRef<{ file: unknown } | null>(null);
    React.useEffect(() => {
      if (mockNumPages.current > 0 && (firedFor.current === null || firedFor.current.file !== file)) {
        firedFor.current = { file };
        onLoadSuccess?.({ numPages: mockNumPages.current });
      }
    });
    // `data-file`: the URL it was handed, so a test can tell which blob is on
    // screen (#683, the Drive paths).
    return <div data-testid="pdf-doc" data-file={typeof file === 'string' ? file : undefined}>{children}</div>;
  },
  Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page" data-page={pageNumber} />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

const followerMetronome = vi.hoisted(() => ({ syncFromRendition: vi.fn(), sessionActive: false }));
vi.mock('./Metronome', async (importActual) => {
  const actual = await importActual<typeof import('./Metronome')>();
  return {
    useMetronome: () => ({
      sessionActive: followerMetronome.sessionActive,
      syncFromRendition: followerMetronome.syncFromRendition,
      isPlaying: false, bpm: 120, beatsPerMeasure: 4, beatLevels: [], currentBeat: 0,
      toggle: vi.fn(), setBpm: vi.fn(), adjustBpm: vi.fn(), endSession: vi.fn(),
    }),
    // A marker, not null: the #626 tests check whether the overlay is open.
    MetronomeOverlay: () => <div data-metronome-overlay />,
    // The real control when a test turns a session on, so its classes are the real ones.
    MetronomeFloatingControl: (props: React.ComponentProps<typeof actual.MetronomeFloatingControl>) =>
      followerMetronome.sessionActive ? <actual.MetronomeFloatingControl {...props} /> : null,
  };
});

const mockedGeneratePDF = vi.mocked(api.generatePDF);

beforeEach(() => {
  fetchForm.mockReset();
  fetchForm.mockResolvedValue(null);
  mirrorValue.current = null;
  barstockDefaultsValue.current = undefined;
});

// --- Helpers ---

function makeSession(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
  return makeTestSession({ docId: 'leader1', ...overrides });
}

function setSession(session: GrooveSyncSession) {
  grooveSyncValue.current = {
    followingSession: session,
    stopFollowing: vi.fn(),
    endStaleSession: vi.fn(),
    endForEveryone: vi.fn().mockResolvedValue(undefined),
    hideFollowerView: vi.fn(),
    participants: Object.values(session.participants),
    keyChangeNotification: null,
    octaveChangeNotification: null,
  };
}

describe('GrooveSyncFollower PDF-load songKey guard (#229)', () => {
  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('dark follower controls inherit Studio light ink throughout, Page 2 included (#622 follow-up: ember outline, not filled)', async () => {
    localStorage.removeItem('musicforge_page2_mode');
    setSession(makeSession());
    const { getByRole, getByTitle, getByText } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalled());
    const page2 = getByRole('button', { name: 'Page 2' });
    for (const control of [getByRole('button', { name: 'Metronome' }), page2, getByTitle('Minimize - keep following in background')]) {
      expect(control.closest('[data-ground]')?.getAttribute('data-ground')).toBe('studio');
      expect(control.classList.contains('text-ink-strong')).toBe(true);
      expect(control.classList.contains('text-on-accent')).toBe(false);
    }
    expect(getByText('Following', { exact: false }).closest('[data-ground]')?.getAttribute('data-ground')).toBe('studio');
    // Ruling 11: selection is the ember OUTLINE, never a filled ember fill —
    // filled ember is reserved for actions. Page 2 previously filled solid
    // bg-accent-strong/text-on-accent when on; it now stays translucent and
    // gains only the 2px accent-strong outline, same treatment as the Chart
    // Options modal's choice chips.
    expect(page2.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(page2);
    expect(page2.getAttribute('aria-pressed')).toBe('true');
    expect(page2.classList.contains('bg-accent-strong')).toBe(false);
    expect(page2.classList.contains('text-on-accent')).toBe(false);
    expect(page2.classList.contains('text-ink-strong')).toBe(true);
    expect(page2.classList.contains('outline-accent-strong')).toBe(true);
    // Round-1 fix: the same keyboard-focus indicator every other ember-
    // outline control carries, not a weaker one.
    expect(page2.classList.contains('focus-visible:outline-accent-strong')).toBe(true);
    expect(page2.classList.contains('focus-visible:ring-focus')).toBe(true);
    localStorage.removeItem('musicforge_page2_mode');
  });

  it('leader, participant count, and page pills are descendants of the Studio root', async () => {
    mockNumPages.current = 2;
    const session = makeSession();
    session.participants.user1 = { name: 'Nico', joinedAt: new Date(), lastHeartbeatAt: new Date() };
    setSession(session);
    try {
      const { getByText, getByRole, findByText } = render(<GrooveSyncFollower />);
      const page = await findByText('Page 1 / 2');
      for (const label of [getByText('Following', { exact: false }), getByRole('button', { name: '2' }), page]) {
        expect(label.closest('[data-ground]')?.getAttribute('data-ground')).toBe('studio');
      }
    } finally {
      mockNumPages.current = 0;
    }
  });

  it('loads the PDF once, and same-song snapshots with fresh object identities do not re-load', async () => {
    setSession(makeSession());
    const { rerender } = render(<GrooveSyncFollower />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));

    // Simulate rapid session-doc writes: page turn + heartbeat, each snapshot
    // rebuilding session/currentSong with new identities but the same songKey.
    for (let page = 0; page < 3; page++) {
      act(() => {
        setSession(makeSession({
          lastActivityAt: new Date(),
          currentSong: {
            title: 'Blue Bossa',
            concertKey: 'c',
            source: 'standard',
            octaveOffset: 0,
            currentPage: page,
            pageCount: 2,
          },
        }));
      });
      rerender(<GrooveSyncFollower />);
    }

    // Give any wrongly-triggered load a chance to start
    await act(async () => {});
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
  });

  it('reloads when the songKey changes (key change)', async () => {
    setSession(makeSession());
    const { rerender } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));

    act(() => {
      setSession(makeSession({
        currentSong: {
          title: 'Blue Bossa',
          concertKey: 'ef',
          source: 'standard',
          octaveOffset: 0,
          currentPage: 0,
          pageCount: 2,
        },
      }));
    });
    rerender(<GrooveSyncFollower />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));
    expect(mockedGeneratePDF.mock.calls[1][1]).toBe('ef');
  });

  // #252: the download-blob fetch used no `response.ok` guard, so an
  // expired/denied presigned URL's error body would be handed to react-pdf
  // as if it were the chart. Pins that a non-ok response surfaces as an
  // error instead of a bogus blob.
  it('does not render a blob from a non-ok download response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      blob: () => Promise.resolve(new Blob(['<Error>AccessDenied</Error>'])),
    }));
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;

    setSession(makeSession());
    const { getByText, queryByTestId } = render(<GrooveSyncFollower />);

    await waitFor(() => getByText('Could not download the rendered chart (HTTP 403).'));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(queryByTestId('pdf-doc')).toBeNull();
  });

  it('does not retry a failed load until the songKey changes', async () => {
    mockedGeneratePDF.mockRejectedValueOnce(new Error('render failed'));
    setSession(makeSession());
    const { rerender, getByText } = render(<GrooveSyncFollower />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    await waitFor(() => getByText('render failed'));

    // Same song, fresh snapshot identity — must NOT retry
    act(() => {
      setSession(makeSession({ lastActivityAt: new Date() }));
    });
    rerender(<GrooveSyncFollower />);
    await act(async () => {});
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);

    // Song change — retries
    act(() => {
      setSession(makeSession({
        currentSong: {
          title: 'Autumn Leaves',
          concertKey: 'g',
          source: 'standard',
          octaveOffset: 0,
          currentPage: 0,
          pageCount: 2,
        },
      }));
    });
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));
  });

  it('renders from decodeFromSharedSong: octave, options and language reach generatePDF; reserved legacy params do not', async () => {
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa',
        concertKey: 'c',
        source: 'standard',
        octaveOffset: -1,
        currentPage: 0,
        pageCount: 2,
        lyricsLanguage: 'french',
        params: { alternateChords: 'dfb', whatClef: 'bass', tempoBpm: '140' },
      },
    }));
    render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    const call = mockedGeneratePDF.mock.calls[0];
    expect(call[0]).toBe('Blue Bossa');
    expect(call[1]).toBe('c');
    expect(call[5]).toBe(-1);
    expect(call[6]).toEqual({ alternateChords: 'dfb', lyricsLanguage: 'french' });
  });

  it("leak 5: a tempo-only change reaches the follower's metronome without reloading the PDF", async () => {
    followerMetronome.syncFromRendition.mockClear();
    const withTempo = (tempoBpm: number) => makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0,
        currentPage: 0, pageCount: 2, tempoBpm, timeSignature: '4/4',
      },
    });
    setSession(withTempo(120));
    const { rerender } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(followerMetronome.syncFromRendition).toHaveBeenLastCalledWith(
      120, '4/4', { catalogBpm: null, catalogTimeSig: null },
    ));

    act(() => {
      setSession(withTempo(180));
    });
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(followerMetronome.syncFromRendition).toHaveBeenLastCalledWith(
      180, '4/4', { catalogBpm: null, catalogTimeSig: null },
    ));
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
  });
});

// --- Native barstock rendering (#186 A3) ---

const barstockCatalogSong: SongSummary = {
  title: 'Blue Bossa',
  default_key: 'c',
  format: 'barstock',
  chart_content: 'Title: Blue Bossa\nKey: C\n\n[Verse]\n| C | F |\nSome lyrics here\n',
} as SongSummary;

/** A second barstock song, so a test can move the shared song and still render
 *  natively. */
const secondBarstockCatalogSong: SongSummary = {
  title: 'Song Two',
  default_key: 'c',
  format: 'barstock',
  chart_content: 'Title: Song Two\nKey: C\n\n[Verse]\n| G | D |\nOther lyrics here\n',
} as SongSummary;

function makeBarstockSession(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
  return makeTestSession({
    currentSong: { title: 'Blue Bossa', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0 },
    docId: 'leader1',
    ...overrides,
  });
}

describe('GrooveSyncFollower success-path timing (docs/archive.md)', () => {
  type Call = [string, Record<string, string | number>];
  let calls: Call[];

  beforeEach(() => {
    calls = [];
    setTelemetrySink((event, params) => { calls.push([event, params]); });
    resetPdfLoadTiming();
    // api.generatePDF is mocked here, so stand in for the entry the real one
    // records under the returned URL (see api.ts / utils/pdfLoadTiming.ts).
    mockedGeneratePDF.mockImplementation(async () => {
      beginPdfLoadTiming('https://example.com/chart.pdf', {
        title: 'Blue Bossa', source: 'follow', startedAt: Date.now() - 500,
        generatedAt: Date.now(), cached: false, serverMs: 4200,
      });
      return { url: 'https://example.com/chart.pdf' } as never;
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    mockNumPages.current = 2;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    setTelemetrySink(null);
    resetPdfLoadTiming();
  });

  it('asks generatePDF for the chart as a follower, not a tap', async () => {
    setSession(makeSession());
    render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalled());
    const telemetryArg = mockedGeneratePDF.mock.calls[0][8];
    expect(telemetryArg).toEqual({ source: 'follow' });
  });

  // The follower renders with its own instrument's clef, as is.
  it('sends the follower instrument\'s own clef', async () => {
    setSession(makeSession());
    render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalled());
    expect(mockedGeneratePDF.mock.calls[0][3]).toBe('treble');
  });

  it('emits one pdf_load_ok with source follow once the document has loaded', async () => {
    setSession(makeSession());
    const { getByTestId } = render(<GrooveSyncFollower />);
    await waitFor(() => getByTestId('pdf-doc'));

    await waitFor(() => expect(calls.some(([e]) => e === 'pdf_load_ok')).toBe(true));
    const okCalls = calls.filter(([e]) => e === 'pdf_load_ok');
    expect(okCalls).toHaveLength(1);
    expect(okCalls[0][1]).toMatchObject({
      title: 'Blue Bossa', source: 'follow', cached: 'false', server_ms: 4200,
    });
    expect(okCalls[0][1].download_ms).toBeTypeOf('number');
    expect(okCalls[0][1].render_ms).toBeTypeOf('number');
    expect(okCalls[0][1].ms).toBeTypeOf('number');
  });

  it('reports a failed download as a follow, not a tap', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      blob: () => Promise.resolve(new Blob(['<Error>AccessDenied</Error>'])),
    }));
    setSession(makeSession());
    const { getByText } = render(<GrooveSyncFollower />);
    await waitFor(() => getByText('Could not download the rendered chart (HTTP 403).'));
    const failed = calls.filter(([e]) => e === 'pdf_load_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0][1]).toMatchObject({ stage: 'download', status: 403, source: 'follow' });
    expect(calls.some(([e]) => e === 'pdf_load_ok')).toBe(false);
  });

  it('a document that loaded but was never drawn leaves no timing entry once it is dropped (#1073)', async () => {
    mockNumPages.current = 0; // the Document never reports onLoadSuccess
    setSession(makeSession());
    const { getByTestId, findByTestId, rerender } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock');
    expect(pdfLoadTimingSize()).toBe(1);

    // The leader goes to a chart this follower does not hold: the document is dropped.
    act(() => {
      setSession(makeSession({
        currentSong: { title: 'My Own Tune', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2, userHeld: true },
      }));
    });
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock'));
    expect(pdfLoadTimingSize()).toBe(0);
    expect(calls.some(([e]) => e === 'pdf_load_ok')).toBe(false);
  });
});

describe('GrooveSyncFollower native barstock rendering (#186 A3)', () => {
  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('renders the chart natively and does not fetch a PDF when the song is in the catalog', async () => {
    setSession(makeBarstockSession());
    const { container, queryByTestId } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);

    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(container.textContent).toContain('here');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(queryByTestId('pdf-doc')).toBeNull();
  });

  it('re-renders instantly on a leader key change without any PDF round trip', async () => {
    setSession(makeBarstockSession());
    const { rerender, container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));

    act(() => {
      setSession(makeBarstockSession({
        currentSong: { title: 'Blue Bossa', concertKey: 'Eb', source: 'barstock', octaveOffset: 0, currentPage: 0 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);

    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('falls back to the PDF pipeline when the song is not in the catalog', async () => {
    setSession(makeBarstockSession());
    render(<GrooveSyncFollower catalog={[]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });

  it('falls back to the PDF pipeline when the catalog entry has no chart content', async () => {
    setSession(makeBarstockSession());
    const noContent = { ...barstockCatalogSong, chart_content: '' } as SongSummary;
    render(<GrooveSyncFollower catalog={[noContent]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });

  it('falls back to the PDF pipeline for non-barstock sources even with a matching catalog title', async () => {
    setSession(makeSession()); // source: 'standard'
    render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });

  it("A shown, B slow, the leader goes to a native BarStock chart and back to A: A's document is on screen, B's late result is revoked (#1073)", async () => {
    let made = 0;
    URL.createObjectURL = vi.fn(() => `blob:pdf-${++made}`);
    const onPdf = (title: string) => makeSession({
      currentSong: { title, concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 },
    });
    const props = { catalog: [barstockCatalogSong] };
    setSession(onPdf('Autumn Leaves'));
    const { getByTestId, queryByTestId, container, rerender } = render(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:pdf-1'));

    // B's download is held open.
    let finishB: (value: unknown) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finishB = resolve; }) as never);
    act(() => { setSession(onPdf('Solar')); });
    rerender(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    // A native BarStock chart, then back to A, while B still loads.
    act(() => { setSession(makeBarstockSession()); });
    rerender(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(queryByTestId('pdf-doc')).toBeNull();
    act(() => { setSession(onPdf('Autumn Leaves')); });
    rerender(<GrooveSyncFollower {...props} />);

    // B lands late: thrown away; A, dropped for the native chart, loads again.
    await act(async () => { finishB({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) }); });
    await waitFor(() => expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:pdf-3'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:pdf-2');
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:pdf-3');
    expect(mockedGeneratePDF.mock.calls.map((call) => call[0])).toEqual(['Autumn Leaves', 'Solar', 'Autumn Leaves']);
  });

});

// --- A leader on a LilyPond chart (#272, #1087) ---

/** The catalog row for a LilyPond song: format `standard`, no chart content,
 *  same title the leader broadcasts. */
const lilypondCatalogSong: SongSummary = {
  title: 'Blue Bossa',
  default_key: 'c',
  format: 'standard',
  song_id: '2026-06-01T22:16:31.034642Z',
} as SongSummary;

describe('GrooveSyncFollower and a leader on a LilyPond chart shown as chords (#272, #1087)', () => {
  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  // #1087: a leader's barstock broadcast for a LilyPond song comes from its chords
  // view. Sent by title with no `view` (an older build), the local row has no
  // chart text, so the follower opens the song's PDF.
  it('opens the PDF for a barstock broadcast of a LilyPond row', async () => {
    setSession(makeBarstockSession());
    render(<GrooveSyncFollower catalog={[lilypondCatalogSong]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });

  it('opens the PDF while the leader is on the engraved sheet of a LilyPond row', async () => {
    setSession(makeSession()); // source: 'standard'
    render(<GrooveSyncFollower catalog={[lilypondCatalogSong]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });
});

// --- A leader on the chords view of a LilyPond chart (#1087, Phase 3) ---
// The follower reads the leader's Core hash's form file (device first, one GET
// second) and draws the same chords view natively; with no form it opens what
// it would have opened without the view (never a raw "chords" PDF load).

describe('GrooveSyncFollower and a leader on the chords view (#1087)', () => {
  const form = parseCoreForm(canthelp) as CoreForm;
  const SHA = form.coreSha256;
  const TITLE = "Can't Help Lovin' Dat Man";
  const ericLyRow = {
    title: TITLE,
    default_key: 'ef',
    format: 'standard',
    song_id: 'id-ch',
    chart_id: 'neonscribe/cant-help',
    chart_sha256: SHA,
  } as SongSummary;
  const chordsSession = (song: Record<string, unknown> = {}) => makeSession({
    currentSong: {
      title: TITLE, concertKey: 'ef', source: 'barstock', octaveOffset: 0, currentPage: 0,
      chartId: 'neonscribe/cant-help', version: SHA, view: 'chords', ...song,
    } as never,
  });

  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("draws the chords view from the form file, with the follower's own lyrics, and asks for no PDF", async () => {
    fetchForm.mockResolvedValue(form);
    setSession(chordsSession());
    const { container } = render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(container.textContent).toContain('Fish'));
    expect(fetchForm).toHaveBeenCalledWith(SHA, expect.anything());
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it("with the follower's Lyrics off the same view has the chords and no lyrics", async () => {
    barstockDefaultsValue.current = { chordsViewLyrics: false };
    fetchForm.mockResolvedValue(form);
    setSession(chordsSession());
    const { container } = render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(container.textContent).toContain('maj7'));
    expect(container.textContent).not.toContain('Fish');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('waits on "Loading chart..." while the form is read, and asks for no PDF meanwhile', async () => {
    let finish: (f: CoreForm | null) => void = () => {};
    fetchForm.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    setSession(chordsSession());
    const { container } = render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(fetchForm).toHaveBeenCalledTimes(1));
    expect(container.textContent).toContain('Loading chart...');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();

    await act(async () => { finish(form); });
    await waitFor(() => expect(container.textContent).toContain('Fish'));
    expect(container.textContent).not.toContain('Loading chart...');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('with no form to be had opens the PDF its fallback names, once (never left on "Loading chart...")', async () => {
    fetchForm.mockResolvedValue(null);
    setSession(chordsSession());
    const { getByTestId, container } = render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    expect(mockedGeneratePDF.mock.calls[0][0]).toBe(TITLE);
    await waitFor(() => expect(getByTestId('pdf-doc')).toBeTruthy());
    expect(container.textContent).not.toContain('Loading chart...');
  });

  it('a form the view refuses (more than one score) falls back to the PDF too', async () => {
    fetchForm.mockResolvedValue({ ...form, unresolved: ['multi-score'] });
    setSession(chordsSession());
    render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });

  it('with no form to be had and a Drive-held LilyPond copy opens the render route, not the generate route', async () => {
    fetchForm.mockResolvedValue(null);
    const driveRow = {
      title: TITLE, default_key: 'ef', format: 'lilypond', song_id: 'drv:ly1', ly_file_id: 'ly1',
      chart_id: 'neonscribe/cant-help', chart_sha256: SHA,
    } as SongSummary;
    const renderLilypondChart = vi.fn().mockResolvedValue({ pdfUrl: 'blob:drive-render' });
    setSession(chordsSession({ userHeld: true }));
    render(<GrooveSyncFollower catalog={[driveRow]} renderLilypondChart={renderLilypondChart as never} />);

    await waitFor(() => expect(renderLilypondChart).toHaveBeenCalledTimes(1));
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('offline (the GET rejects) draws the view from the form the device holds, and asks for no PDF', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putForms([form]);
    mirrorValue.current = mirror;
    fetchForm.mockRejectedValue(new Error('offline'));
    setSession(chordsSession());
    const { container } = render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(container.textContent).toContain('Fish'));
    expect(fetchForm).not.toHaveBeenCalled();
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('offline with no form held falls back to the PDF', async () => {
    mirrorValue.current = new InMemoryScoreMirror();
    fetchForm.mockRejectedValue(new Error('offline'));
    setSession(chordsSession());
    render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
  });

  it('a leader with no view (an older build) opens the PDF and never reads a form', async () => {
    fetchForm.mockResolvedValue(form);
    setSession(chordsSession({ view: undefined }));
    render(<GrooveSyncFollower catalog={[ericLyRow]} />);

    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    expect(fetchForm).not.toHaveBeenCalled();
  });

  it('the leader leaving the chords view for the sheet shows the PDF, and back again shows the view', async () => {
    fetchForm.mockResolvedValue(form);
    const props = { catalog: [ericLyRow] };
    setSession(chordsSession());
    const { container, getByTestId, queryByTestId, rerender } = render(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(container.textContent).toContain('Fish'));

    act(() => { setSession(chordsSession({ view: undefined, source: 'standard' })); });
    rerender(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(getByTestId('pdf-doc')).toBeTruthy());
    expect(container.textContent).not.toContain('Fish');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);

    act(() => { setSession(chordsSession()); });
    rerender(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(container.textContent).toContain('Fish'));
    expect(queryByTestId('pdf-doc')).toBeNull();
  });
});

// --- Count-in countdown (#260) ---
// The leader now broadcasts at count-in START with a future originAt instead
// of at count-in completion — the follower shows a countdown for that window.
// The hollow dot on the start row through it is pinned with the paged sheet
// (#824) below.

describe('GrooveSyncFollower count-in countdown (#260)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows a count-in countdown when the leader broadcasts a future originAt', async () => {
    setSession(makeBarstockSession({
      playhead: {
        bpm: 120,
        beatsPerMeasure: 4,
        playing: true,
        originMeasure: 0,
        originAt: new Date(Date.now() + 4000), // 8 beats at 120bpm, count-in just started
      },
    }));
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);

    await waitFor(() => expect(container.textContent).toContain('Count-in'));
  });

  it('does not show a countdown once originAt is at/before now (normal playback)', async () => {
    setSession(makeBarstockSession({
      playhead: {
        bpm: 120,
        beatsPerMeasure: 4,
        playing: true,
        originMeasure: 0,
        originAt: new Date(),
      },
    }));
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);

    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(container.textContent).not.toContain('Count-in');
  });

  it('does not show a countdown when paused, even with a future originAt', async () => {
    setSession(makeBarstockSession({
      playhead: {
        bpm: 120,
        beatsPerMeasure: 4,
        playing: false,
        originMeasure: 0,
        originAt: new Date(Date.now() + 4000),
      },
    }));
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);

    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(container.textContent).not.toContain('Count-in');
  });
});

// --- Song-change banner (Task 1, pre-freeze B builds) ---
// Eric, 08-22 two-iPad smoke: the leader changes song and the web follower
// gives no indication of what it switched to, because the "Current song
// info" box is gated on `showControls` (recent mouse/touch activity only).
// The follower now also shows the box for SONG_CHANGE_BANNER_MS after the
// followed song's identity changes, regardless of `showControls`.

describe('GrooveSyncFollower song-change banner', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function songInfoBox(container: HTMLElement) {
    return container.querySelector('[data-testid="follower-song-info"]');
  }

  it('shows the current-song box on a song identity change even when showControls has timed out', () => {
    vi.useFakeTimers();
    const catalog = [barstockCatalogSong, secondBarstockCatalogSong];
    setSession(makeBarstockSession());
    const { container, rerender } = render(<GrooveSyncFollower catalog={catalog} />);

    // Let both the initial-mount banner window (armed on first render, since
    // there was no previously-followed song) and the showControls inactivity
    // timer (3000ms) elapse, so neither gate is open.
    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS + 500); });
    expect(songInfoBox(container)?.className).toContain('opacity-0');

    // The leader changes song — no mouse/touch activity on this device at all.
    act(() => {
      setSession(makeBarstockSession({
        currentSong: { title: 'Song Two', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={catalog} />);

    // Visible purely from the song change — showControls is still false.
    expect(songInfoBox(container)?.className).toContain('opacity-100');

    // And it fades back out once the banner window elapses.
    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS + 500); });
    expect(songInfoBox(container)?.className).toContain('opacity-0');
  });

  it('does not open the banner window on initial mount with no song', () => {
    vi.useFakeTimers();
    setSession(makeBarstockSession({ currentSong: null, songStartedAt: null }));
    const { container } = render(<GrooveSyncFollower catalog={[]} />);

    // No song at all — the box isn't rendered (gated on `currentSong`), and
    // there is nothing to have armed a banner window for.
    expect(songInfoBox(container)).toBeNull();

    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS + 500); });
    expect(songInfoBox(container)).toBeNull();
  });

  it('fires the banner when joining a session that already has a song loaded', () => {
    vi.useFakeTimers();
    const catalog = [barstockCatalogSong];
    setSession(makeBarstockSession());
    const { container } = render(<GrooveSyncFollower catalog={catalog} />);

    // A follower joining an in-progress session sees the box immediately,
    // before any mousemove/touchstart of its own — the initial-mount
    // showControls default (true) already covers this, but the banner must
    // ALSO be armed so the box stays up past the 3s showControls timeout too.
    act(() => { vi.advanceTimersByTime(3100); });
    expect(songInfoBox(container)?.className).toContain('opacity-100');

    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS); });
    expect(songInfoBox(container)?.className).toContain('opacity-0');
  });

  it('resets rather than stacks the window on rapid successive song changes', () => {
    vi.useFakeTimers();
    const catalog = [barstockCatalogSong, secondBarstockCatalogSong];
    setSession(makeBarstockSession());
    const { container, rerender } = render(<GrooveSyncFollower catalog={catalog} />);

    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS + 500); });
    expect(songInfoBox(container)?.className).toContain('opacity-0');

    // First change.
    act(() => {
      setSession(makeBarstockSession({
        currentSong: { title: 'Song Two', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={catalog} />);
    expect(songInfoBox(container)?.className).toContain('opacity-100');

    // A rapid second change, partway through the first window.
    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS - 1000); });
    act(() => {
      setSession(makeBarstockSession({
        currentSong: { title: 'Blue Bossa', concertKey: 'Eb', source: 'barstock', octaveOffset: 0, currentPage: 0 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={catalog} />);
    expect(songInfoBox(container)?.className).toContain('opacity-100');

    // Past the FIRST window's original deadline, but well within the reset
    // (second) window — still visible. If the timer had stacked instead of
    // resetting, this would already be hidden.
    act(() => { vi.advanceTimersByTime(1500); });
    expect(songInfoBox(container)?.className).toContain('opacity-100');

    // And it does eventually expire, from the SECOND trigger.
    act(() => { vi.advanceTimersByTime(SONG_CHANGE_BANNER_MS); });
    expect(songInfoBox(container)?.className).toContain('opacity-0');
  });
});

describe('GrooveSyncFollower on a big screen keeps the regular floating control and foot band', () => {
  let viewport = { w: 0, h: 0 };
  let observers: Array<() => void> = [];
  const savedInner = { w: window.innerWidth, h: window.innerHeight };

  class FakeResizeObserver {
    private cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { observers.push(this.cb); }
    disconnect() { observers = observers.filter(o => o !== this.cb); }
    unobserve() {}
  }

  beforeEach(() => {
    viewport = { w: 1920, h: 1080 };
    observers = [];
    followerMetronome.sessionActive = true;
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      let width = 0;
      let height = 0;
      if (this.getAttribute('data-testid') === 'barstock-paged-body') {
        width = viewport.w;
        height = viewport.h;
      } else if (this.hasAttribute('data-block')) {
        height = 200;
      } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
        height = 40;
      }
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
  });

  afterEach(() => {
    cleanup();
    followerMetronome.sessionActive = false;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'innerWidth', { value: savedInner.w, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: savedInner.h, configurable: true });
  });

  it('at 1920x1080 its control is the regular 40px one and its paged body reserves the regular band', async () => {
    setSession(makeBarstockSession());
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    act(() => { observers.forEach(cb => cb()); });

    const play = screen.getByRole('button', { name: /^(Play|Pause)/ });
    expect(play.className).toContain('h-10');
    expect(play.className).not.toContain('h-14');

    const sheet = container.querySelector('.sbv-page') as HTMLElement;
    const scale = Number(sheet.style.getPropertyValue('--sbv-scale'));
    expect(scale).toBeGreaterThan(0);
    expect(parseFloat(sheet.style.getPropertyValue('--sb-inset-bottom')) * scale).toBeCloseTo(PAGE_INDICATOR_BAND_PX, 3);
  });
});

describe('GrooveSyncFollower two-page follow (#343)', () => {
  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    // Follower device in landscape (iPad-ish)
    Object.defineProperty(window, 'innerWidth', { value: 1180, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 820, configurable: true });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    localStorage.clear();
    mockNumPages.current = 0;
  });

  it('page2Mode, landscape leader on a 2-page chart: waiting card, not a straddled single page', async () => {
    localStorage.setItem('musicforge_page2_mode', 'true');
    mockNumPages.current = 2;
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0,
        currentPage: 0, pageCount: 2, visiblePages: 2,
      },
    }));
    const { findByText, queryAllByTestId } = render(<GrooveSyncFollower />);
    await findByText('Waiting for next page');
    expect(queryAllByTestId('pdf-page')).toHaveLength(0);
  });

  it('page2Mode, landscape leader on pages 1-2 of 4: follower shows pages 3 and 4', async () => {
    localStorage.setItem('musicforge_page2_mode', 'true');
    mockNumPages.current = 4;
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0,
        currentPage: 0, pageCount: 4, visiblePages: 2,
      },
    }));
    const { getAllByTestId, getByText } = render(<GrooveSyncFollower />);
    await waitFor(() => {
      expect(getAllByTestId('pdf-page').map((el) => el.getAttribute('data-page'))).toEqual(['3', '4']);
    });
    expect(getByText('(+2)')).toBeTruthy();
  });

  it('page2Mode off: follower mirrors the leader spread (pages 1 and 2)', async () => {
    mockNumPages.current = 4;
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0,
        currentPage: 0, pageCount: 4, visiblePages: 2,
      },
    }));
    const { getAllByTestId } = render(<GrooveSyncFollower />);
    await waitFor(() => {
      expect(getAllByTestId('pdf-page').map((el) => el.getAttribute('data-page'))).toEqual(['1', '2']);
    });
  });

  it('rotating to landscape via orientationchange (no resize) picks up the second page', async () => {
    // Start in portrait
    Object.defineProperty(window, 'innerWidth', { value: 820, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 1180, configurable: true });
    mockNumPages.current = 4;
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0,
        currentPage: 0, pageCount: 4, visiblePages: 2,
      },
    }));
    const { getAllByTestId } = render(<GrooveSyncFollower />);
    await waitFor(() => {
      expect(getAllByTestId('pdf-page')).toHaveLength(1);
    });

    // Rotate: dimensions flip, but only orientationchange fires (iPad PWA path)
    Object.defineProperty(window, 'innerWidth', { value: 1180, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 820, configurable: true });
    act(() => {
      window.dispatchEvent(new Event('orientationchange'));
    });

    await waitFor(() => {
      expect(getAllByTestId('pdf-page').map((el) => el.getAttribute('data-page'))).toEqual(['1', '2']);
    });
  });
});

describe('GrooveSyncFollower history + song_open (#367)', () => {
  beforeEach(() => {
    sendTelemetry.mockReset();
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    mockNumPages.current = 2;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const songOpens = () => sendTelemetry.mock.calls.filter(([e]) => e === 'song_open');

  it('records one History entry and one song_open per followed song, not per page turn', async () => {
    const addHistoryEntry = vi.fn();
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'Eb', source: 'standard', octaveOffset: -1,
        lyricsLanguage: 'french', params: { useAlternateChords: true }, currentPage: 0, pageCount: 2,
      },
    }));
    const { rerender } = render(
      <GrooveSyncFollower catalog={[lilypondCatalogSong]} addHistoryEntry={addHistoryEntry} />,
    );
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));

    // The leader's rendition under the follower's own instrument, key in API form.
    expect(addHistoryEntry.mock.calls[0][0]).toEqual({
      songTitle: 'Blue Bossa',
      songID: lilypondCatalogSong.song_id,
      concertKey: 'ef',
      instrumentId: 'piano',
      octaveOffset: -1,
      tempoBpm: null,
      timeSignature: null,
      chartRendition: {
        title: 'Blue Bossa',
        concertKey: 'ef',
        octaveOffset: -1,
        lyricsLanguage: 'french',
        options: { useAlternateChords: true },
      },
    });
    expect(songOpens()).toHaveLength(1);
    expect(songOpens()[0][1]).toEqual({
      songTitle: 'Blue Bossa', concertKey: 'ef', instrumentId: 'piano', format: 'pdf',
    });

    // Page turn: same song, nothing new.
    act(() => {
      setSession(makeSession({
        currentSong: {
          title: 'Blue Bossa', concertKey: 'Eb', source: 'standard', octaveOffset: -1,
          lyricsLanguage: 'french', params: { useAlternateChords: true }, currentPage: 1, pageCount: 2,
        },
      }));
    });
    rerender(<GrooveSyncFollower catalog={[lilypondCatalogSong]} addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
    expect(songOpens()).toHaveLength(1);
  });

  it('records again when the leader changes song or key', async () => {
    const addHistoryEntry = vi.fn();
    setSession(makeSession());
    const { rerender } = render(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));

    act(() => {
      setSession(makeSession({
        currentSong: { title: 'Blue Bossa', concertKey: 'f', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 },
      }));
    });
    rerender(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(2));
    expect(addHistoryEntry.mock.calls[1][0]).toMatchObject({ songTitle: 'Blue Bossa', concertKey: 'f' });

    act(() => {
      setSession(makeSession({
        currentSong: { title: 'Autumn Leaves', concertKey: 'g', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 1 },
      }));
    });
    rerender(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(3));
    expect(addHistoryEntry.mock.calls[2][0]).toMatchObject({ songTitle: 'Autumn Leaves', concertKey: 'g' });
    // Un-stamped (no catalog): songID null, beacon without format.
    expect(addHistoryEntry.mock.calls[2][0].songID).toBeNull();
    expect(songOpens()).toHaveLength(3);
    expect(songOpens()[2][1]).toEqual({ songTitle: 'Autumn Leaves', concertKey: 'g', instrumentId: 'piano' });
  });

  it("a change of the leader's layout alone reloads the chart but writes no second History row (#987)", async () => {
    const addHistoryEntry = vi.fn();
    const blueBossa = { title: 'Blue Bossa', concertKey: 'c', source: 'standard' as const, octaveOffset: 0, currentPage: 0, pageCount: 2 };
    setSession(makeSession({ currentSong: blueBossa }));
    const { rerender } = render(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);

    act(() => {
      setSession(makeSession({ currentSong: { ...blueBossa, layout: 'compact' } }));
    });
    rerender(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
    expect(songOpens()).toHaveLength(1);
  });

  it('does not record a song whose load failed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      blob: () => Promise.resolve(new Blob(['<Error>AccessDenied</Error>'])),
    }));
    const addHistoryEntry = vi.fn();
    setSession(makeSession());
    const { getByText } = render(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => getByText('Could not download the rendered chart (HTTP 403).'));
    expect(addHistoryEntry).not.toHaveBeenCalled();
    expect(songOpens()).toHaveLength(0);
  });

  it('records a natively rendered barstock chart once, as barstock', async () => {
    const addHistoryEntry = vi.fn();
    setSession(makeBarstockSession());
    const { container, rerender } = render(
      <GrooveSyncFollower catalog={[barstockCatalogSong]} addHistoryEntry={addHistoryEntry} />,
    );
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({ songTitle: 'Blue Bossa', concertKey: 'c', instrumentId: 'piano' });
    expect(songOpens()[0][1]).toMatchObject({ format: 'barstock' });

    // A re-render with the same song is not a new view.
    rerender(<GrooveSyncFollower catalog={[barstockCatalogSong]} addHistoryEntry={addHistoryEntry} />);
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
    expect(songOpens()).toHaveLength(1);
  });

  it('does not record the same song again when the follower changes instrument', async () => {
    // Pins the recordedSongKeyRef guard: the barstock effect re-runs on
    // `instrument` (and under StrictMode's double invoke) with the songKey
    // unchanged — that is not a song change.
    const addHistoryEntry = vi.fn();
    setSession(makeBarstockSession());
    const { container, rerender } = render(
      <GrooveSyncFollower catalog={[barstockCatalogSong]} addHistoryEntry={addHistoryEntry} />,
    );
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(container.textContent).toContain('Some lyrics');

    profileValue.current = { displayName: 'Nico', instrument: 'trumpet' };
    try {
      rerender(<GrooveSyncFollower catalog={[barstockCatalogSong]} addHistoryEntry={addHistoryEntry} />);
      await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
      expect(addHistoryEntry).toHaveBeenCalledTimes(1);
      expect(songOpens()).toHaveLength(1);
    } finally {
      profileValue.current = { displayName: 'Nico', instrument: 'piano' };
    }
  });

  it('still emits song_open when no history writer is wired', async () => {
    setSession(makeSession());
    render(<GrooveSyncFollower />);
    await waitFor(() => expect(songOpens()).toHaveLength(1));
  });
});

// #626 round 3 (Nico): one floating surface at a time. The follower's header
// holds the metronome opener, so it is a viewer toolbar for the overlay's
// outside-tap check, and its follower list may not open under the overlay.
describe('GrooveSyncFollower metronome — one floating surface at a time (#626)', () => {
  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;
  const withOtherFollower = () => {
    const session = makeSession();
    session.participants.user2 = { name: 'Chris', joinedAt: new Date(), lastHeartbeatAt: new Date() };
    setSession(session);
  };

  it('marks the header as a viewer toolbar, so pressing its Metronome button is not an outside tap', async () => {
    setSession(makeSession());
    const { getByRole } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalled());
    expect(getByRole('button', { name: 'Metronome' }).closest('[data-viewer-toolbar]')).not.toBeNull();
  });

  it('opening the follower list closes the metronome, and opening the metronome closes the list', async () => {
    withOtherFollower();
    const { getByRole, queryByText } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalled());
    fireEvent.click(getByRole('button', { name: 'Metronome' }));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(getByRole('button', { name: '2' }));
    expect(queryByText('Also following')).not.toBeNull();
    expect(overlayOpen()).toBe(false);
    fireEvent.click(getByRole('button', { name: 'Metronome' }));
    expect(overlayOpen()).toBe(true);
    expect(queryByText('Also following')).toBeNull();
  });
});

// --- The paged sheet (#824) ---
// The follower draws a BarStock chart as the songbook pages every other
// BarStock surface uses: its own layout on its own screen, the reader's Your
// view settings, its own page (not a mirror of the leader's, #705: a new song
// starts on its first page on its own). The dot maps onto the rows from the leader's
// broadcast playhead and the page turns to hold it; the reader may still
// swipe. ResizeObserver and getBoundingClientRect stubs follow
// BarstockViewer.paged.test.tsx, so pages appear in vitest.

/** One bar per row, so a row's first measure is its index. */
const LOOP_CHART = 'Title: Blue Bossa\nKey: C\n\n[A]\n| C |\nrow one\n| F |\nrow two\n| G |\nrow three\n';
/** Seventeen four-bar rows: more than one page at 1024 by 768 with 200px blocks. */
const longChart = (title: string, lyric: string) => `Title: ${title}\nKey: C\n\n[Verse 1]\n${Array.from(
  { length: 17 },
  () => `| C | F | G | C |\n${lyric}`,
).join('\n')}\n`;

describe('GrooveSyncFollower paged BarStock sheet (#824)', () => {
  let observers: Array<() => void> = [];
  class FakeResizeObserver {
    private cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { observers.push(this.cb); }
    disconnect() { observers = observers.filter(o => o !== this.cb); }
    unobserve() {}
  }
  const original = { w: window.innerWidth, h: window.innerHeight };
  function setViewport(w: number, h: number) {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
  }
  const fireResize = () => act(() => { observers.forEach(cb => cb()); });

  const loopSong = { ...barstockCatalogSong, chart_content: LOOP_CHART } as SongSummary;
  const longBlueBossa = { ...barstockCatalogSong, chart_content: longChart('Blue Bossa', 'first song words') } as SongSummary;
  const longSongTwo = { ...secondBarstockCatalogSong, chart_content: longChart('Song Two', 'second song words') } as SongSummary;

  const dot = () => document.querySelector('.sbv-page .sb-dot');
  const rowAt = (start: number) => document.querySelector(`.sbv-page [data-measure-start="${start}"]`);
  const indicator = () => screen.queryByTestId('barstock-page-indicator')?.textContent;
  const body = () => screen.getByTestId('barstock-paged-body');
  function swipe(dx: number) {
    fireEvent.touchStart(body(), { touches: [{ clientX: 200, clientY: 0 }], targetTouches: [{ clientX: 200, clientY: 0 }] });
    fireEvent.touchEnd(body(), { touches: [], changedTouches: [{ clientX: 200 + dx, clientY: 0 }] });
  }
  const playing = (over: Partial<NonNullable<GrooveSyncSession['playhead']>> = {}) => ({
    bpm: 120, beatsPerMeasure: 4, playing: true, originMeasure: 0, originAt: new Date(), ...over,
  });
  function renderFollower(catalog: SongSummary[]) {
    const result = render(<GrooveSyncFollower catalog={catalog} />);
    fireResize();
    return result;
  }
  function rerenderFollower(rerender: (ui: React.ReactElement) => void, catalog: SongSummary[], session: GrooveSyncSession) {
    act(() => { setSession(session); });
    rerender(<GrooveSyncFollower catalog={catalog} />);
    fireResize();
  }

  beforeEach(() => {
    observers = [];
    barstockDefaultsValue.current = undefined;
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      let width = 0;
      let height = 0;
      if (this.getAttribute('data-testid') === 'barstock-paged-body') {
        width = window.innerWidth;
        height = window.innerHeight;
      } else if (this.hasAttribute('data-block')) {
        height = 200;
      } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
        height = 40;
      }
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
    setViewport(1024, 768);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    setViewport(original.w, original.h);
    barstockDefaultsValue.current = undefined;
  });

  it('a BarStock session draws the paged sheet, not the scrolling chart, and fetches no PDF', () => {
    setSession(makeBarstockSession());
    const { container } = renderFollower([loopSong]);
    expect(body()).toBeTruthy();
    expect(body().getAttribute('data-phone-layout')).toBeNull();
    expect((body().parentElement as HTMLElement).className).not.toContain('safe-area-inset');
    expect(container.querySelector('.sbv-page')?.textContent).toContain('row one');
    expect(container.querySelector('.overflow-y-auto')).toBeNull();
    expect(indicator()).toBe('(1 page)');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('the dot sits on the row of the bar the leader is on, and moves with the playhead', () => {
    vi.useFakeTimers();
    const t0 = new Date('2026-11-01T12:00:00Z');
    vi.setSystemTime(t0);
    setSession(makeBarstockSession({ playhead: playing({ originAt: t0 }) }));
    renderFollower([loopSong]);
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(0));

    // One bar at 120 bpm in 4/4 is two seconds; the follower's own tick moves the dot.
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(dot()!.parentElement).toBe(rowAt(1));
    // Past the last bar the dot loops to the top, as on the leader's sheet.
    act(() => { vi.advanceTimersByTime(4_000); });
    expect(dot()!.parentElement).toBe(rowAt(0));
  });

  it('a new broadcast (the leader jumped) moves the dot to that bar', () => {
    setSession(makeBarstockSession({ playhead: playing() }));
    const { rerender } = renderFollower([loopSong]);
    expect(dot()!.parentElement).toBe(rowAt(0));
    rerenderFollower(rerender, [loopSong], makeBarstockSession({ playhead: playing({ originMeasure: 2 }) }));
    expect(dot()!.parentElement).toBe(rowAt(2));
  });

  it("a playhead written for another song (#1073: its songSeq is not the session song's) shows no dot", () => {
    setSession(makeBarstockSession({
      currentSong: { ...makeBarstockSession().currentSong!, songSeq: 2 },
      playhead: playing({ songSeq: 1 }),
    }));
    renderFollower([loopSong]);
    expect(rowAt(0)).not.toBeNull();
    expect(dot()).toBeNull();
  });

  it('a playhead written for the song on the session (equal songSeq) shows the dot', () => {
    setSession(makeBarstockSession({
      currentSong: { ...makeBarstockSession().currentSong!, songSeq: 2 },
      playhead: playing({ songSeq: 2 }),
    }));
    renderFollower([loopSong]);
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(0));
  });

  it('a paused playhead shows no dot', () => {
    setSession(makeBarstockSession({ playhead: playing({ playing: false, originMeasure: 1 }) }));
    renderFollower([loopSong]);
    expect(rowAt(1)).not.toBeNull();
    expect(dot()).toBeNull();
  });

  it('through a count-in the dot is hollow on the start row', () => {
    setSession(makeBarstockSession({ playhead: playing({ originMeasure: 1, originAt: new Date(Date.now() + 4000) }) }));
    const { container } = renderFollower([loopSong]);
    expect(container.textContent).toContain('Count-in');
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(1));
  });

  it('the page turns to hold the dot; the reader may still swipe away', () => {
    setSession(makeBarstockSession({ playhead: playing() }));
    const { rerender } = renderFollower([longBlueBossa]);
    expect(indicator()).toMatch(/^\(page 1 of [2-9]\)$/);
    const pageCount = Number(indicator()!.match(/of (\d+)/)![1]);

    // The leader jumps to the last row: the follower's page turns to it.
    rerenderFollower(rerender, [longBlueBossa], makeBarstockSession({ playhead: playing({ originMeasure: 64 }) }));
    expect(indicator()).toBe(`(page ${pageCount} of ${pageCount})`);
    expect(dot()!.parentElement).toBe(rowAt(64));

    // A swipe back is the reader's: the page turns and the dot's row is off it.
    swipe(80);
    expect(indicator()).toBe(`(page ${pageCount - 1} of ${pageCount})`);
    expect(rowAt(64)).toBeNull();
  });

  it('a new song starts on its first page; a key change keeps the reader\'s page', () => {
    setSession(makeBarstockSession());
    const catalog = [longBlueBossa, longSongTwo];
    const { rerender, container } = renderFollower(catalog);
    swipe(-80);
    expect(indicator()).toMatch(/^\(page 2 of /);

    rerenderFollower(rerender, catalog, makeBarstockSession({
      currentSong: { title: 'Blue Bossa', concertKey: 'Eb', source: 'barstock', octaveOffset: 0, currentPage: 0 },
    }));
    expect(indicator()).toMatch(/^\(page 2 of /);

    rerenderFollower(rerender, catalog, makeBarstockSession({
      currentSong: { title: 'Song Two', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0 },
    }));
    expect(container.querySelector('.sbv-page .sb-head')?.textContent).toContain('Song Two');
    expect(indicator()).toMatch(/^\(page 1 of /);
  });

  it('reads the reader\'s Your view barlines and text size, as the BarStock viewer does', () => {
    setSession(makeBarstockSession());
    const scale = (c: HTMLElement) => Number((c.querySelector('.sbv-page .sb-columns') as HTMLElement).style.getPropertyValue('--sb-scale'));

    // Four bars a row, so the full style draws barlines between them.
    const plain = renderFollower([longBlueBossa]);
    expect(plain.container.querySelectorAll('.sbv-page .sb-bar').length).toBeGreaterThan(0);
    const plainScale = scale(plain.container);
    plain.unmount();

    barstockDefaultsValue.current = { barlineStyle: 'none', pageTextStep: 1 };
    const mine = renderFollower([longBlueBossa]);
    expect(mine.container.querySelectorAll('.sbv-page .sb-bar')).toHaveLength(0);
    expect(scale(mine.container)).toBeGreaterThan(plainScale);
  });

  it('draws a chord\'s push mark, as the BarStock viewer does', () => {
    setSession(makeBarstockSession());
    const pushed = { ...barstockCatalogSong, chart_content: 'Title: Blue Bossa\nKey: C\n\n[Verse]\n| C | >Em7 |\nSome ^lyrics here\n' } as SongSummary;
    const { container } = renderFollower([pushed]);
    expect(Array.from(container.querySelectorAll('.sbv-page .sb-chord')).map(x => x.textContent)).toEqual(['C', '>Em7']);
    expect(container.querySelector('.sbv-page .sb-mark')?.textContent).toBe('>');
  });

  it('#1074: reads the reader\'s own Chords choice for the song; the session carries none', () => {
    setSession(makeBarstockSession());
    const chords = (c: HTMLElement) => Array.from(c.querySelectorAll('.sbv-page .sb-chord')).map(x => x.textContent);
    const plain = renderFollower([barstockCatalogSong]);
    expect(chords(plain.container)).toEqual(['C', 'F']);
    plain.unmount();

    const saved = profileValue.current;
    // The fixture has no song id, so the entry is under the title (the fallback key).
    profileValue.current = { ...saved, barstockChordNames: { 'Blue Bossa': 'numerals' } } as typeof saved;
    try {
      const mine = renderFollower([barstockCatalogSong]);
      expect(chords(mine.container)).toEqual(['I', 'IV']);
    } finally {
      profileValue.current = saved;
    }
  });

  it('on a phone: the phone page layout, with the page indicator in a dock under the page', () => {
    setViewport(390, 844);
    setSession(makeBarstockSession());
    const { container } = renderFollower([loopSong]);
    expect(body().getAttribute('data-phone-layout')).toBe('true');
    expect(container.querySelector('.sbv-page.sbv-phone')).not.toBeNull();
    // The body and the dock stay inside the safe area, as on the viewer's
    // phone root; jsdom cannot evaluate env(), so this pins the classes.
    const pane = body().parentElement as HTMLElement;
    expect(pane.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(pane.className).toContain('pl-[env(safe-area-inset-left)]');
    expect(pane.className).toContain('pr-[env(safe-area-inset-right)]');
    const dock = screen.getByTestId('barstock-phone-dock');
    expect(within(dock).getByTestId('barstock-page-indicator')).toBeTruthy();
    expect(within(body()).queryByTestId('barstock-page-indicator')).toBeNull();
  });
});

// --- Resolve by reference; pending and not held (#683) ---
// The follower resolves the leader's chart by its chart id on their own shelf,
// never by title against it, and says so when they do not hold it
// (docs/superpowers/specs/2026-10-11-groove-sync-chart-ref-design.md, "Follower").

/** The follower's own Drive copy of a BarStock chart, with a chart id. */
const driveBlueBossa: SongSummary = {
  title: 'Blue Bossa',
  default_key: 'c',
  format: 'barstock',
  song_id: 'drv:file-bb',
  chart_id: 'nico/blue-bossa',
  chart_sha256: 'v-bb',
  chart_content: 'Title: Blue Bossa\nKey: C\n\n[Verse]\n| C | F |\nDrive lyrics here\n',
} as SongSummary;

/** A hosted LilyPond row carrying a chart id. */
const hostedBlueBossaLy: SongSummary = {
  title: 'Blue Bossa',
  default_key: 'c',
  format: 'standard',
  song_id: 'id-blue-bossa',
  chart_id: 'neonscribe/blue-bossa',
  available_params: ['alternateChords'],
} as SongSummary;

describe('GrooveSyncFollower resolves by reference (#683)', () => {
  beforeEach(() => {
    sendTelemetry.mockReset();
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const songOpens = () => sendTelemetry.mock.calls.filter(([e]) => e === 'song_open');
  const userHeldBarstock = (overrides: Partial<NonNullable<GrooveSyncSession['currentSong']>> = {}) =>
    makeBarstockSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0,
        chartId: 'nico/blue-bossa', userHeld: true, ...overrides,
      },
    });

  it('pending: says it is checking the library and loads nothing, then renders the chart once the shelf has it', async () => {
    setSession(userHeldBarstock());
    const { getByTestId, queryByTestId, container, rerender } = render(
      <GrooveSyncFollower catalog={[]} shelfReady={false} />,
    );
    expect(getByTestId('follower-pending').textContent).toContain('Checking your library…');
    await act(async () => {});
    expect(mockedGeneratePDF).not.toHaveBeenCalled();

    // The Drive list lands: same song, no song change.
    rerender(<GrooveSyncFollower catalog={[driveBlueBossa]} shelfReady />);
    await waitFor(() => expect(container.textContent).toContain('Drive lyrics'));
    expect(queryByTestId('follower-pending')).toBeNull();
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  it('not held, with an id: the title, the leader, "You don\'t have this chart" and the publisher; no load, no History, no song_open', async () => {
    const addHistoryEntry = vi.fn();
    setSession(makeSession({
      currentSong: {
        title: 'Ghost Tune', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
        chartId: 'neonscribe/x', userHeld: true,
      },
    }));
    const { getByTestId, queryByTestId } = render(
      <GrooveSyncFollower catalog={[hostedBlueBossaLy, driveBlueBossa]} shelfReady addHistoryEntry={addHistoryEntry} />,
    );
    const panel = getByTestId('follower-not-held');
    expect(panel.textContent).toContain('Ghost Tune');
    expect(panel.textContent).toContain('Following Eric');
    expect(panel.textContent).toContain("You don't have this chart");
    expect(panel.textContent).toContain('Get this chart from neonscribe');
    await act(async () => {});
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(queryByTestId('pdf-doc')).toBeNull();
    expect(addHistoryEntry).not.toHaveBeenCalled();
    expect(songOpens()).toHaveLength(0);
  });

  it('not held, and the follower is the chart\'s own publisher: told to import it again, never to get it from themselves', async () => {
    setSession(makeSession({
      currentSong: {
        title: 'Ghost Tune', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
        chartId: 'nico/ghost-tune', userHeld: true,
      },
    }));
    const { getByTestId } = render(
      <ReaderPublisherContext.Provider value="nico">
        <GrooveSyncFollower catalog={[hostedBlueBossaLy, driveBlueBossa]} shelfReady />
      </ReaderPublisherContext.Provider>,
    );
    const panel = getByTestId('follower-not-held');
    expect(panel.textContent).toContain("You don't have this chart");
    expect(panel.textContent).toContain('Import it again to follow along');
    expect(panel.textContent).not.toContain('Get this chart from');
    await act(async () => {});
  });

  it('not held, with no id: the same panel without "Get this chart from", when no chart of the song is on the shelf', async () => {
    const addHistoryEntry = vi.fn();
    setSession(userHeldBarstock({ chartId: undefined }));
    const { getByTestId, container } = render(
      <GrooveSyncFollower catalog={[{ ...driveBlueBossa, title: 'Solar', song_id: 'drv:solar', chart_id: 'nico/solar' } as SongSummary]} shelfReady addHistoryEntry={addHistoryEntry} />,
    );
    const panel = getByTestId('follower-not-held');
    expect(panel.textContent).toContain('Blue Bossa');
    expect(panel.textContent).toContain('Following Eric');
    expect(panel.textContent).toContain("You don't have this chart");
    expect(panel.textContent).not.toContain('Get this chart from');
    await act(async () => {});
    expect(container.textContent).not.toContain('Drive lyrics');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(addHistoryEntry).not.toHaveBeenCalled();
    expect(songOpens()).toHaveLength(0);
  });

  // Chart import Phase 3, Part B (rule 6): before it, a same-titled chart never opened for a user-held song with no id.
  it("not held, with no id, a same-titled chart on the shelf: it opens as the follower's own chart of the song, with the line; History by its title, no song_open", async () => {
    const addHistoryEntry = vi.fn();
    setSession(userHeldBarstock({ chartId: undefined }));
    // driveBlueBossa's chart id is under the follower's publisher name: their own chart (isOwnVersion).
    const { findByTestId, queryByTestId, container } = render(
      <ReaderPublisherContext.Provider value="nico">
        <GrooveSyncFollower catalog={[driveBlueBossa]} shelfReady addHistoryEntry={addHistoryEntry} />
      </ReaderPublisherContext.Provider>,
    );
    expect((await findByTestId('follower-stand-in')).textContent).toBe('Your own chart of Blue Bossa');
    expect(queryByTestId('follower-not-held')).toBeNull();
    expect(container.textContent).toContain('Drive lyrics');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry.mock.calls[0][0].songTitle).toBe('Blue Bossa');
    expect(songOpens()).toHaveLength(0);
  });

  it("not held, with no id, a Drive copy of Eric's chart on the shelf: it opens with the catalog's line (ruling 2026-12-01)", async () => {
    setSession(userHeldBarstock({ chartId: undefined }));
    const ericCopy = { ...driveBlueBossa, song_id: 'drv:file-eric', chart_id: 'neonscribe/blue-bossa' } as SongSummary;
    const { findByTestId } = render(
      <ReaderPublisherContext.Provider value="nico">
        <GrooveSyncFollower catalog={[ericCopy]} shelfReady />
      </ReaderPublisherContext.Provider>,
    );
    expect((await findByTestId('follower-stand-in')).textContent).toBe("The catalog's chart of Blue Bossa");
  });

  it('a hosted song with an id resolves by id: a same-titled Drive chart with another id is never rendered', async () => {
    // The leader is on the hosted LilyPond row's chords view (source
    // barstock); by title, the follower's same-titled Drive BarStock chart
    // would have rendered natively.
    setSession(makeBarstockSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0,
        chartId: 'neonscribe/blue-bossa',
      },
    }));
    const { container } = render(
      <GrooveSyncFollower catalog={[driveBlueBossa, hostedBlueBossaLy]} shelfReady />,
    );
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    expect(mockedGeneratePDF.mock.calls[0][0]).toBe('Blue Bossa');
    // The param gate is the resolved hosted entry's.
    expect(mockedGeneratePDF.mock.calls[0][7]).toEqual(expect.arrayContaining(['alternateChords']));
    expect(container.textContent).not.toContain('Drive lyrics');
  });

  it('a title-only hosted song never resolves to a same-titled Drive chart', async () => {
    setSession(makeBarstockSession()); // source barstock, no id, not user-held
    const { container } = render(<GrooveSyncFollower catalog={[driveBlueBossa]} shelfReady />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(1));
    expect(mockedGeneratePDF.mock.calls[0][0]).toBe('Blue Bossa');
    expect(container.textContent).not.toContain('Drive lyrics');
  });

  const degradedCatalogSession = () => makeSession({
    currentSong: {
      title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
      chartId: 'neonscribe/blue-bossa',
    },
  });

  it('degraded catalog: a hosted song with an id and an empty shelf still opens by title (shelf ready: true)', async () => {
    setSession(degradedCatalogSession());
    const { findByTestId, queryByTestId } = render(<GrooveSyncFollower catalog={[]} shelfReady />);
    await findByTestId('pdf-doc');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
    expect(mockedGeneratePDF.mock.calls[0][0]).toBe('Blue Bossa');
    expect(queryByTestId('follower-pending')).toBeNull();
    expect(queryByTestId('follower-not-held')).toBeNull();
  });

  it('degraded catalog: a hosted song with an id and an empty shelf still opens by title (shelf ready: false)', async () => {
    // #44: with the shelf not ready the first draw waits out FOLLOWER_READY_WAIT_MS, then opens by title as before.
    // Fake timers keep the wait off the wall clock.
    vi.useFakeTimers();
    try {
      const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => {}); };
      setSession(degradedCatalogSession());
      const { getByTestId, queryByTestId } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} />);
      await flush();
      await act(async () => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS); });
      await flush();
      expect(getByTestId('pdf-doc')).toBeTruthy();
      expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
      expect(mockedGeneratePDF.mock.calls[0][0]).toBe('Blue Bossa');
      expect(queryByTestId('follower-pending')).toBeNull();
      expect(queryByTestId('follower-not-held')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hosted song whose catalog entry lands after the first load is not fetched again', async () => {
    const addHistoryEntry = vi.fn();
    const hostedWithId = () => makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
        chartId: 'neonscribe/blue-bossa',
      },
    });
    setSession(hostedWithId());
    const { findByTestId, getByTestId, rerender } = render(
      <GrooveSyncFollower catalog={[]} addHistoryEntry={addHistoryEntry} />,
    );
    await findByTestId('pdf-doc');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);

    act(() => { setSession(hostedWithId()); });
    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} addHistoryEntry={addHistoryEntry} />);
    await act(async () => {});
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
    expect(getByTestId('pdf-doc')).toBeTruthy();
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
  });

  it("a Drive BarStock chart followed by id renders natively, writes one History row under the follower's copy's title, and sends no song_open", async () => {
    const addHistoryEntry = vi.fn();
    const myCopy = { ...driveBlueBossa, title: 'Blue Bossa (my copy)' } as SongSummary;
    setSession(userHeldBarstock());
    const { container, rerender } = render(
      <GrooveSyncFollower catalog={[myCopy]} shelfReady addHistoryEntry={addHistoryEntry} />,
    );
    await waitFor(() => expect(container.textContent).toContain('Drive lyrics'));
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({
      songTitle: 'Blue Bossa (my copy)',
      concertKey: 'c',
      instrumentId: 'piano',
      chartRendition: { title: 'Blue Bossa (my copy)' },
    });
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(songOpens()).toHaveLength(0);

    // A fresh snapshot of the same song is not a new view.
    act(() => { setSession(userHeldBarstock()); });
    rerender(<GrooveSyncFollower catalog={[myCopy]} shelfReady addHistoryEntry={addHistoryEntry} />);
    await act(async () => {});
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
  });

  it('going from a loaded PDF song to a not-held song and back reloads the PDF (no blank screen)', async () => {
    const addHistoryEntry = vi.fn();
    setSession(makeSession());
    const { findByTestId, getByTestId, queryByTestId, rerender } = render(
      <GrooveSyncFollower addHistoryEntry={addHistoryEntry} />,
    );
    await findByTestId('pdf-doc');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);

    act(() => {
      setSession(makeSession({
        currentSong: { title: 'Ghost Tune', concertKey: 'c', source: 'pdf', octaveOffset: 0, currentPage: 0, pageCount: 1 },
      }));
    });
    rerender(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    expect(getByTestId('follower-not-held')).toBeTruthy();
    await waitFor(() => expect(queryByTestId('pdf-doc')).toBeNull());

    act(() => { setSession(makeSession()); });
    rerender(<GrooveSyncFollower addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));
    await findByTestId('pdf-doc');
    expect(queryByTestId('follower-not-held')).toBeNull();
    // Coming back is a new view of the song.
    expect(addHistoryEntry).toHaveBeenCalledTimes(2);
  });

  it('going from a loaded PDF song to a native chart and back reloads the PDF (no blank screen)', async () => {
    setSession(makeSession()); // hosted Blue Bossa, standard: the PDF path
    const { findByTestId, queryByTestId, container, rerender } = render(
      <GrooveSyncFollower catalog={[secondBarstockCatalogSong]} />,
    );
    await findByTestId('pdf-doc');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);

    act(() => {
      setSession(makeBarstockSession({
        currentSong: { title: 'Song Two', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={[secondBarstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Other lyrics'));
    expect(queryByTestId('pdf-doc')).toBeNull();

    act(() => { setSession(makeSession()); });
    rerender(<GrooveSyncFollower catalog={[secondBarstockCatalogSong]} />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));
    await findByTestId('pdf-doc');
  });
});

// --- A hosted copy found by id opens under its own title (#683) ---
// The leader holds the chart in their Drive under their own title; the
// follower holds the hosted copy of the same id under the catalog's title. The
// generate route is keyed by title, so the request names the follower's copy,
// and nothing the follower sends carries the leader's user-held title
// (ruling 7: telemetry never gets a user-held chart's title).

describe("GrooveSyncFollower: a hosted copy found by id opens under the follower's own title (#683)", () => {
  type Call = [string, Record<string, string | number>];
  let beacons: Call[];
  const leaderTitle = 'Corcovado (my key)';
  /** The follower's hosted copy of the leader's chart, under the catalog's title. */
  const hostedCorcovado: SongSummary = {
    title: 'Corcovado',
    default_key: 'c',
    format: 'standard',
    song_id: 'id-corcovado',
    chart_id: 'neonscribe/corcovado',
  } as SongSummary;
  /** The leader on their own Drive copy of that chart, retitled. */
  const corcovadoSession = () => makeSession({
    currentSong: {
      title: leaderTitle, concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
      chartId: 'neonscribe/corcovado', userHeld: true,
    },
  });
  /** Everything the follower sent: the GA sink and the camp beacon. */
  const everythingSent = () => JSON.stringify([beacons, sendTelemetry.mock.calls]);

  beforeEach(() => {
    beacons = [];
    setTelemetrySink((event, params) => { beacons.push([event, params]); });
    resetPdfLoadTiming();
    sendTelemetry.mockReset();
    // Stand in for the timing entry the real generatePDF records under the
    // title it was asked for (api.ts), so pdf_load_ok carries that title.
    mockedGeneratePDF.mockImplementation(async (title: string) => {
      beginPdfLoadTiming('https://example.com/chart.pdf', {
        title, source: 'follow', startedAt: Date.now() - 500,
        generatedAt: Date.now(), cached: false, serverMs: 4200,
      });
      return { url: 'https://example.com/chart.pdf' } as never;
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    mockNumPages.current = 2;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    setTelemetrySink(null);
    resetPdfLoadTiming();
    mockNumPages.current = 0;
  });

  it("asks the generate route for the follower's copy by its own title; History, song_open and pdf_load_ok carry that title", async () => {
    const addHistoryEntry = vi.fn();
    setSession(corcovadoSession());
    const { findByTestId } = render(
      <GrooveSyncFollower catalog={[hostedCorcovado]} shelfReady addHistoryEntry={addHistoryEntry} />,
    );
    await findByTestId('pdf-doc');
    await waitFor(() => expect(beacons.some(([e]) => e === 'pdf_load_ok')).toBe(true));

    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
    expect(mockedGeneratePDF.mock.calls[0][0]).toBe('Corcovado');
    expect(beacons.find(([e]) => e === 'pdf_load_ok')?.[1]).toMatchObject({ title: 'Corcovado', source: 'follow' });
    expect(sendTelemetry).toHaveBeenCalledWith('song_open', expect.objectContaining({ songTitle: 'Corcovado' }));
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({ songTitle: 'Corcovado' });
    expect(everythingSent()).not.toContain(leaderTitle);
  });

  it("a failed download reports the follower's copy's title, never the leader's", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      blob: () => Promise.resolve(new Blob(['<Error>AccessDenied</Error>'])),
    }));
    setSession(corcovadoSession());
    const { findByText } = render(<GrooveSyncFollower catalog={[hostedCorcovado]} shelfReady />);
    await findByText('Could not download the rendered chart (HTTP 403).');

    const failed = beacons.filter(([e]) => e === 'pdf_load_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0][1]).toMatchObject({ stage: 'download', title: 'Corcovado', source: 'follow' });
    expect(everythingSent()).not.toContain(leaderTitle);
  });

  it("a network error on the download (the follower's own beacon) reports the follower's copy's title", async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    setSession(corcovadoSession());
    const { findByText } = render(<GrooveSyncFollower catalog={[hostedCorcovado]} shelfReady />);
    await findByText('Failed to fetch');

    const failed = beacons.filter(([e]) => e === 'pdf_load_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0][1]).toMatchObject({ stage: 'generate', title: 'Corcovado', source: 'follow' });
    expect(everythingSent()).not.toContain(leaderTitle);
  });
});

// --- Drive LilyPond render and Drive PDF (#683) ---
// The follower opens their own Drive copy through the open functions App hands
// it from useSongViewer, with `report: false`: a failed read shows in the
// follower's own error panel, never also as the app-wide viewer error, and a
// user-held chart sends no beacon. The follower owns every blob URL it is
// handed (docs/superpowers/specs/2026-10-11-groove-sync-chart-ref-design.md,
// "Follower"; "Telemetry and History").

/** The follower's own Drive copy of a LilyPond chart (its Core), with a chart id. */
const driveCoreTune: SongSummary = {
  title: 'Core Tune',
  default_key: 'c',
  format: 'lilypond',
  song_id: 'drv:ly1',
  ly_file_id: 'ly1',
  chart_id: 'neonscribe/core-tune',
  chart_sha256: 'v-ly',
} as SongSummary;

/** The follower's own uploaded PDF, with a chart id. */
const driveScan: SongSummary = {
  title: 'Scan',
  default_key: 'c',
  format: 'pdf-upload',
  song_id: 'drv:pdf1',
  pdf_file_id: 'pdf1',
  chart_id: 'nico/scan',
  chart_sha256: 'v-pdf',
} as SongSummary;

describe('GrooveSyncFollower opens their own Drive LilyPond render or Drive PDF (#683)', () => {
  type Call = [string, Record<string, string | number>];
  let beacons: Call[];
  const renderLilypondChart = vi.fn<UseSongViewerReturn['renderLilypondChart']>();
  const readUploadedPdf = vi.fn<UseSongViewerReturn['readUploadedPdf']>();
  const opened = (pdfUrl: string) => ({ pdfUrl, metadata: {} as never });
  const fileShown = (el: HTMLElement) => el.getAttribute('data-file');

  beforeEach(() => {
    beacons = [];
    setTelemetrySink((event, params) => { beacons.push([event, params]); });
    sendTelemetry.mockReset();
    renderLilypondChart.mockReset();
    readUploadedPdf.mockReset();
    // A wrong turn into the generate path shows as a call, not a crash.
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    mockNumPages.current = 2;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    setTelemetrySink(null);
    mockNumPages.current = 0;
  });

  type SongOverrides = Partial<NonNullable<GrooveSyncSession['currentSong']>>;
  /** The leader on their Drive LilyPond chart: user-held, with an id the follower holds too. */
  const coreTuneSession = (overrides: SongOverrides = {}) => makeSession({
    currentSong: {
      title: 'Core Tune', concertKey: 'ef', source: 'standard', octaveOffset: -1, currentPage: 0, pageCount: 2,
      lyricsLanguage: 'french', params: { alternateChords: 'dfb' },
      chartId: 'neonscribe/core-tune', userHeld: true, ...overrides,
    },
  });
  /** The leader on an uploaded PDF the follower holds too. */
  const scanSession = (overrides: SongOverrides = {}) => makeSession({
    currentSong: {
      title: 'Scan', concertKey: 'c', source: 'pdf', octaveOffset: 0, currentPage: 0, pageCount: 2,
      chartId: 'nico/scan', userHeld: true, ...overrides,
    },
  });

  it("render: the follower's own Core at the leader's key and octave, unreported; a key change re-renders and revokes the replaced URL; unmount revokes the last", async () => {
    renderLilypondChart
      .mockResolvedValueOnce(opened('blob:render-ef'))
      .mockResolvedValueOnce(opened('blob:render-f'));
    const props = { catalog: [driveCoreTune], shelfReady: true, renderLilypondChart, readUploadedPdf };
    setSession(coreTuneSession());
    const { getByTestId, rerender, unmount } = render(<GrooveSyncFollower {...props} />);

    await waitFor(() => expect(fileShown(getByTestId('pdf-doc'))).toBe('blob:render-ef'));
    expect(renderLilypondChart).toHaveBeenCalledTimes(1);
    expect(renderLilypondChart).toHaveBeenCalledWith(
      driveCoreTune,
      { concertKey: 'ef', octaveOffset: -1, params: { alternateChords: 'dfb', lyricsLanguage: 'french' } },
      { report: false },
    );

    // A fresh snapshot of the same song (a page turn) does not re-render.
    act(() => { setSession(coreTuneSession({ currentPage: 1 })); });
    rerender(<GrooveSyncFollower {...props} />);
    await act(async () => {});
    expect(renderLilypondChart).toHaveBeenCalledTimes(1);

    // The leader changes key: a new render, and the replaced URL is revoked.
    act(() => { setSession(coreTuneSession({ concertKey: 'f' })); });
    rerender(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(fileShown(getByTestId('pdf-doc'))).toBe('blob:render-f'));
    expect(renderLilypondChart).toHaveBeenCalledTimes(2);
    expect(renderLilypondChart.mock.calls[1][0]).toBe(driveCoreTune);
    expect(renderLilypondChart.mock.calls[1][1]).toMatchObject({ concertKey: 'f', octaveOffset: -1 });
    expect(renderLilypondChart.mock.calls[1][2]).toEqual({ report: false });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:render-ef');
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:render-f');

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:render-f');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(readUploadedPdf).not.toHaveBeenCalled();
  });

  it("drive PDF: reads the follower's own uploaded PDF, unreported, and shows it", async () => {
    readUploadedPdf.mockResolvedValueOnce(opened('blob:scan'));
    setSession(scanSession());
    const { getByTestId, unmount } = render(
      <GrooveSyncFollower catalog={[driveScan]} shelfReady renderLilypondChart={renderLilypondChart} readUploadedPdf={readUploadedPdf} />,
    );

    await waitFor(() => expect(fileShown(getByTestId('pdf-doc'))).toBe('blob:scan'));
    expect(readUploadedPdf).toHaveBeenCalledTimes(1);
    expect(readUploadedPdf).toHaveBeenCalledWith(driveScan, { report: false });
    expect(renderLilypondChart).not.toHaveBeenCalled();
    expect(mockedGeneratePDF).not.toHaveBeenCalled();

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:scan');
  });

  it('a read still in flight when the leader moves on is revoked and never shown', async () => {
    let settleFirst: (value: ReturnType<typeof opened>) => void = () => {};
    renderLilypondChart
      .mockReturnValueOnce(new Promise((resolve) => { settleFirst = resolve; }))
      .mockResolvedValueOnce(opened('blob:render-f'));
    const props = { catalog: [driveCoreTune], shelfReady: true, renderLilypondChart, readUploadedPdf };
    setSession(coreTuneSession());
    const { getByTestId, rerender } = render(<GrooveSyncFollower {...props} />);
    await waitFor(() => expect(renderLilypondChart).toHaveBeenCalledTimes(1));

    act(() => { setSession(coreTuneSession({ concertKey: 'f' })); });
    rerender(<GrooveSyncFollower {...props} />);
    await act(async () => {});
    // One load at a time (#1073): the new key's render waits for the first.
    expect(renderLilypondChart).toHaveBeenCalledTimes(1);

    // The first render lands late: revoked and never shown; then the current
    // song's chart is rendered and shown.
    await act(async () => { settleFirst(opened('blob:render-ef')); });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:render-ef');
    await waitFor(() => expect(fileShown(getByTestId('pdf-doc'))).toBe('blob:render-f'));
    expect(renderLilypondChart).toHaveBeenCalledTimes(2);
    expect(renderLilypondChart.mock.calls[1][1]).toMatchObject({ concertKey: 'f' });
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:render-f');
  });

  it("a failed render shows the follower's error panel with the route's message, sends no beacon, and is not retried for the same song", async () => {
    renderLilypondChart.mockRejectedValueOnce(new Error('The chart did not compile'));
    const addHistoryEntry = vi.fn();
    const props = { catalog: [driveCoreTune], shelfReady: true, renderLilypondChart, readUploadedPdf, addHistoryEntry };
    setSession(coreTuneSession());
    const { findByText, getByText, queryByTestId, rerender } = render(<GrooveSyncFollower {...props} />);

    await findByText('The chart did not compile');
    expect(getByText('Error')).toBeTruthy();
    expect(queryByTestId('pdf-doc')).toBeNull();
    // No pdf_load_failed through the GA sink, nothing through the camp beacon.
    expect(beacons).toEqual([]);
    expect(sendTelemetry).not.toHaveBeenCalled();
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(addHistoryEntry).not.toHaveBeenCalled();

    act(() => { setSession(coreTuneSession({ currentPage: 1 })); });
    rerender(<GrooveSyncFollower {...props} />);
    await act(async () => {});
    expect(renderLilypondChart).toHaveBeenCalledTimes(1);
  });

  // Ruling 6 of the 2026-11-21 brief, in the follower's panel: off the render
  // switch the server does not draw this account's own LilyPond files yet
  // (403 from the render route). A plain line in our words, with no "Error"
  // heading and never the server's text.
  it('a 403 from the render route shows the plain not-available line, not the server text', async () => {
    const SERVER_TEXT = 'LilyPond rendering is not enabled for this account yet.';
    renderLilypondChart.mockRejectedValueOnce(Object.assign(new Error(SERVER_TEXT), { name: 'RenderLilypondHttpError', status: 403 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = { catalog: [driveCoreTune], shelfReady: true, renderLilypondChart, readUploadedPdf };
    setSession(coreTuneSession());
    const { findByText, queryByText, queryByTestId, rerender } = render(<GrooveSyncFollower {...props} />);

    await findByText(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(queryByText(SERVER_TEXT)).toBeNull();
    expect(queryByText('Error')).toBeNull();
    expect(queryByTestId('pdf-doc')).toBeNull();
    expect(beacons).toEqual([]);

    // Not retried for the same song, like any failed read.
    act(() => { setSession(coreTuneSession({ currentPage: 1 })); });
    rerender(<GrooveSyncFollower {...props} />);
    await act(async () => {});
    expect(renderLilypondChart).toHaveBeenCalledTimes(1);
  });

  it('a 422 compile failure from the render route still shows its message as an error', async () => {
    renderLilypondChart.mockRejectedValueOnce(Object.assign(new Error('LilyPond compilation failed'), { name: 'RenderLilypondHttpError', status: 422 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setSession(coreTuneSession());
    const { findByText, getByText, queryByText } = render(
      <GrooveSyncFollower catalog={[driveCoreTune]} shelfReady renderLilypondChart={renderLilypondChart} readUploadedPdf={readUploadedPdf} />,
    );
    await findByText('LilyPond compilation failed');
    expect(getByText('Error')).toBeTruthy();
    expect(queryByText(OWN_LILYPOND_NOT_AVAILABLE_YET)).toBeNull();
  });

  it('an error after the plain line gets its Error heading back', async () => {
    renderLilypondChart
      .mockRejectedValueOnce(Object.assign(new Error('refused'), { name: 'RenderLilypondHttpError', status: 403 }))
      .mockRejectedValueOnce(new Error('The chart did not compile'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const props = { catalog: [driveCoreTune], shelfReady: true, renderLilypondChart, readUploadedPdf };
    setSession(coreTuneSession());
    const { findByText, getByText, queryByText, rerender } = render(<GrooveSyncFollower {...props} />);
    await findByText(OWN_LILYPOND_NOT_AVAILABLE_YET);
    expect(queryByText('Error')).toBeNull();

    act(() => { setSession(coreTuneSession({ concertKey: 'f' })); });
    rerender(<GrooveSyncFollower {...props} />);
    await findByText('The chart did not compile');
    expect(getByText('Error')).toBeTruthy();
  });

  it("without the open functions wired, a Drive copy shows the follower's fallback error, never the generate route", async () => {
    setSession(scanSession());
    const { findByText } = render(<GrooveSyncFollower catalog={[driveScan]} shelfReady />);
    await findByText('Failed to load PDF');
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
    expect(beacons).toEqual([]);
    expect(sendTelemetry).not.toHaveBeenCalled();
  });

  it.each([
    { label: 'Drive LilyPond chart', session: coreTuneSession, entry: driveCoreTune, title: 'Core Tune' },
    { label: 'Drive PDF', session: scanSession, entry: driveScan, title: 'Scan' },
  ])('a followed $label writes one History row and sends no song_open', async ({ session, entry, title }) => {
    renderLilypondChart.mockResolvedValue(opened('blob:render'));
    readUploadedPdf.mockResolvedValue(opened('blob:scan'));
    const addHistoryEntry = vi.fn();
    const props = { catalog: [entry], shelfReady: true, renderLilypondChart, readUploadedPdf, addHistoryEntry };
    setSession(session());
    const { findByTestId, rerender } = render(<GrooveSyncFollower {...props} />);

    await findByTestId('pdf-doc');
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({ songTitle: title, instrumentId: 'piano' });

    // A page turn is not a new view.
    act(() => { setSession(session({ currentPage: 1 })); });
    rerender(<GrooveSyncFollower {...props} />);
    await act(async () => {});
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
    expect(sendTelemetry).not.toHaveBeenCalled();
    expect(beacons).toEqual([]);
  });
});

// --- Page clamp, the differs note, no key for a PDF, the tempo baseline (#683) ---
// Ruling 4: a follower's own copy opens even when its version differs from the
// leader's, with a standing note that stays when the controls auto-hide, and
// the leader's page is clamped to the follower's own page count (every PDF
// path, hosted included). An uploaded PDF has no key to show. The metronome's
// Reset baseline is the follower's own copy's tempo, none when not held
// (docs/superpowers/specs/2026-10-11-groove-sync-chart-ref-design.md, "Follower").

describe('GrooveSyncFollower: page clamp, differs note, no key for a PDF, tempo baseline (#683)', () => {
  const readUploadedPdf = vi.fn<UseSongViewerReturn['readUploadedPdf']>();
  const opened = (pdfUrl: string) => ({ pdfUrl, metadata: {} as never });
  type SongOverrides = Partial<NonNullable<GrooveSyncSession['currentSong']>>;
  /** The leader on an uploaded PDF the follower holds too (`driveScan`, version `v-pdf`). */
  const scanSession = (overrides: SongOverrides = {}) => makeSession({
    currentSong: {
      title: 'Scan', concertKey: 'c', source: 'pdf', octaveOffset: 0, currentPage: 0, pageCount: 2,
      chartId: 'nico/scan', userHeld: true, ...overrides,
    },
  });
  /** The leader on a Drive BarStock chart the follower holds too (`driveBlueBossa`, version `v-bb`). */
  const blueBossaSession = (overrides: SongOverrides = {}) => makeBarstockSession({
    currentSong: {
      title: 'Blue Bossa', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0,
      chartId: 'nico/blue-bossa', userHeld: true, ...overrides,
    },
  });
  const pagesShown = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-testid="pdf-page"]')).map((el) => el.getAttribute('data-page'));
  const DIFFERS = "Your copy differs from the leader's";

  beforeEach(() => {
    readUploadedPdf.mockReset();
    readUploadedPdf.mockResolvedValue(opened('blob:scan'));
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    followerMetronome.syncFromRendition.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    mockNumPages.current = 0;
  });

  it("hosted generate path: the leader on the 6th of 6 pages, the follower's own PDF has 3 → page 3", async () => {
    mockNumPages.current = 3;
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 5, pageCount: 6,
      },
    }));
    const { container, findByText } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(pagesShown(container)).toEqual(['3']));
    await findByText('Page 3 / 3');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
  });

  it("Drive PDF path: the leader on the 6th of 6 pages, the follower's own copy has 3 → page 3", async () => {
    mockNumPages.current = 3;
    setSession(scanSession({ currentPage: 5, pageCount: 6 }));
    const { container, findByText } = render(
      <GrooveSyncFollower catalog={[driveScan]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await waitFor(() => expect(pagesShown(container)).toEqual(['3']));
    await findByText('Page 3 / 3');
    expect(readUploadedPdf).toHaveBeenCalledWith(driveScan, { report: false });
    expect(mockedGeneratePDF).not.toHaveBeenCalled();
  });

  // One song of a PDF with many songs: the follower holds the same collection, so its chart is the PDF's pages 7-12.
  // Leader and follower count pages within the song (plan call 15).
  const driveEntry: SongSummary = {
    title: 'Second Song', default_key: 'c', format: 'pdf-upload', song_id: 'drv:col1#p7-12', pdf_file_id: 'col1',
    chart_id: 'nico/second-song', chart_sha256: 'v-col', pdf_pages: { first: 7, last: 12 }, collection_id: 'col1',
  } as SongSummary;
  const entrySession = (overrides: SongOverrides = {}) => makeSession({
    currentSong: {
      title: 'Second Song', concertKey: 'c', source: 'pdf', octaveOffset: 0, currentPage: 0, pageCount: 6,
      chartId: 'nico/second-song', userHeld: true, pages: '7-12', ...overrides,
    },
  });
  const openedEntry = (pageRange: { first: number; last: number }) =>
    ({ pdfUrl: 'blob:col', metadata: { pageRange } as never });

  it("a song of a PDF with many songs: the leader's page 1 draws the song's first page of the PDF, counted within the song", async () => {
    mockNumPages.current = 20;
    readUploadedPdf.mockResolvedValue(openedEntry({ first: 7, last: 12 }));
    setSession(entrySession());
    const { container, findByText } = render(
      <GrooveSyncFollower catalog={[driveEntry]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    // Page 7 first; in landscape its pair is the song's page 2 (PDF page 8).
    await waitFor(() => expect(pagesShown(container)[0]).toBe('7'));
    expect(pagesShown(container).every((pg) => ['7', '8'].includes(pg!))).toBe(true);
    await findByText('Page 1 / 6');
    expect(readUploadedPdf).toHaveBeenCalledWith(driveEntry, { report: false });
  });

  it("a song of a PDF with many songs: the leader on the song's last page draws its last page, never the next song's", async () => {
    mockNumPages.current = 20;
    readUploadedPdf.mockResolvedValue(openedEntry({ first: 7, last: 12 }));
    setSession(entrySession({ currentPage: 5 }));
    const { container, findByText } = render(
      <GrooveSyncFollower catalog={[driveEntry]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await waitFor(() => expect(pagesShown(container)).toEqual(['12']));
    await findByText('Page 6 / 6');
  });

  it('a song whose pages lie wholly past the end of the PDF says so, and draws no page', async () => {
    mockNumPages.current = 10;
    readUploadedPdf.mockResolvedValue(openedEntry({ first: 11, last: 12 }));
    setSession(entrySession({ pages: '11-12', pageCount: 2 }));
    const { container, findByText } = render(
      <GrooveSyncFollower catalog={[{ ...driveEntry, song_id: 'drv:col1#p11-12', pdf_pages: { first: 11, last: 12 } }]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await findByText(manySongsPdf.pagesMissing);
    expect(pagesShown(container)).toEqual([]);
    expect(container.textContent).not.toMatch(/Page \d+ \//);
  });

  it("a follower chart with no page range (a stand-in for the leader's song) is drawn as before, from its own page 1", async () => {
    mockNumPages.current = 3;
    setSession(entrySession({ chartId: 'nico/scan', title: 'Scan', pageCount: 6 }));
    const { container, findByText } = render(
      <GrooveSyncFollower catalog={[driveScan]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await waitFor(() => expect(pagesShown(container)[0]).toBe('1'));
    await findByText('Page 1 / 3');
  });

  it.each([
    { label: '6 pages, then 3', first: 6, second: 3, firstShown: '6', secondShown: '3' },
    { label: '2 pages, then 6', first: 2, second: 6, firstShown: '2', secondShown: '6' },
  ])("$label, the leader on page index 5: the clamp and the page indicator use the count of the PDF on screen, never the previous one's", async ({ first, second, firstShown, secondShown }) => {
    let made = 0;
    URL.createObjectURL = vi.fn(() => `blob:pdf-${++made}`);
    const onSixthPage = (title: string) => makeSession({
      currentSong: { title, concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 5, pageCount: 6 },
    });
    const indicatorFor = (count: number) => new RegExp(`^Page \\d+ / ${count}$`);

    mockNumPages.current = first;
    setSession(onSixthPage('Blue Bossa'));
    const { container, getByTestId, findByText, queryByText, rerender } = render(<GrooveSyncFollower />);
    await findByText(`Page ${firstShown} / ${first}`);
    expect(pagesShown(container)).toEqual([firstShown]);

    // The leader moves on. The second song's PDF is on screen and has not
    // loaded yet (0: the mocked Document holds its onLoadSuccess).
    mockNumPages.current = 0;
    act(() => { setSession(onSixthPage('Autumn Leaves')); });
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:pdf-2'));
    expect(queryByText(indicatorFor(first))).toBeNull();

    // It loads: clamped to its own count.
    mockNumPages.current = second;
    rerender(<GrooveSyncFollower />);
    await findByText(`Page ${secondShown} / ${second}`);
    expect(pagesShown(container)).toEqual([secondShown]);
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:pdf-2');
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(2);
  });

  it('a held Drive copy at another version shows the note in follower chrome, and it stays after the controls auto-hide', () => {
    vi.useFakeTimers();
    setSession(blueBossaSession({ version: 'v-older' }));
    const { getByTestId, container } = render(<GrooveSyncFollower catalog={[driveBlueBossa]} shelfReady />);
    expect(container.textContent).toContain('Drive lyrics');

    const note = getByTestId('follower-differs');
    expect(note.textContent).toBe(DIFFERS);
    // Chrome over a chart stays translucent (CLAUDE.md), and never takes a tap.
    for (const cls of ['bg-black/60', 'backdrop-blur-md', 'border-2', 'border-line', 'text-ink-strong', 'pointer-events-none', 'whitespace-nowrap']) {
      expect(note.classList.contains(cls)).toBe(true);
    }
    // #183: laid out after the toolbar row in the row's own column, so it sits under the row whatever height the
    // row wraps to; never at a fixed distance from the top of the screen (geometry: groove-sync-follower-notes.spec.ts).
    expect(note.previousElementSibling?.hasAttribute('data-viewer-toolbar')).toBe(true);
    expect(note.classList.contains('absolute')).toBe(false);
    expect(note.style.top).toBe('');
    // Only the stand-in line wraps (chart import Phase 3, Part B); this note is unchanged.
    expect(note.classList.contains('max-w-[calc(100vw-2rem)]')).toBe(false);
    expect(note.classList.contains('whitespace-normal')).toBe(false);

    // No activity for longer than the 3 s auto-hide: the controls go, the note stays.
    act(() => { vi.advanceTimersByTime(3100); });
    expect(container.querySelector('[data-viewer-toolbar]')?.className).toContain('opacity-0');
    expect(getByTestId('follower-differs').textContent).toBe(DIFFERS);
    expect(getByTestId('follower-differs').className).not.toContain('opacity-0');
  });

  it.each([
    { label: 'the same version as the leader', version: 'v-bb' },
    { label: 'an unknown leader version', version: undefined },
  ])('a held Drive copy with $label shows no note', ({ version }) => {
    setSession(blueBossaSession({ version }));
    const { container, queryByTestId } = render(<GrooveSyncFollower catalog={[driveBlueBossa]} shelfReady />);
    expect(container.textContent).toContain('Drive lyrics');
    expect(queryByTestId('follower-differs')).toBeNull();
  });

  it('a hosted BarStock copy never shows the note, whatever the versions', () => {
    const hostedBarstock = {
      ...barstockCatalogSong, song_id: 'id-bb', chart_id: 'neonscribe/blue-bossa-bs', chart_sha256: 'v-hosted',
    } as SongSummary;
    setSession(makeBarstockSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'C', source: 'barstock', octaveOffset: 0, currentPage: 0,
        chartId: 'neonscribe/blue-bossa-bs', version: 'v-other',
      },
    }));
    const { container, queryByTestId } = render(<GrooveSyncFollower catalog={[hostedBarstock]} shelfReady />);
    expect(container.textContent).toContain('Some lyrics');
    expect(queryByTestId('follower-differs')).toBeNull();
  });

  it('a hosted PDF copy never shows the note, whatever the versions', async () => {
    setSession(makeSession({
      currentSong: {
        title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
        chartId: 'neonscribe/blue-bossa', version: 'v-other',
      },
    }));
    const { findByTestId, queryByTestId } = render(
      <GrooveSyncFollower catalog={[{ ...hostedBlueBossaLy, chart_sha256: 'v-hosted' } as SongSummary]} shelfReady />,
    );
    await findByTestId('pdf-doc');
    expect(queryByTestId('follower-differs')).toBeNull();
  });

  it("a differing Drive PDF shows the note once the follower's own copy is on screen, not while it loads", async () => {
    let settle: (value: ReturnType<typeof opened>) => void = () => {};
    readUploadedPdf.mockReset();
    readUploadedPdf.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    setSession(scanSession({ version: 'v-older' }));
    const { getByTestId, queryByTestId, findByTestId } = render(
      <GrooveSyncFollower catalog={[driveScan]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await waitFor(() => expect(readUploadedPdf).toHaveBeenCalledTimes(1));
    expect(queryByTestId('follower-differs')).toBeNull();

    await act(async () => { settle(opened('blob:scan')); });
    await findByTestId('pdf-doc');
    expect(getByTestId('follower-differs').textContent).toBe(DIFFERS);
  });

  it('a failed read of a differing Drive PDF shows the error, not the note', async () => {
    readUploadedPdf.mockReset();
    readUploadedPdf.mockRejectedValueOnce(new Error('Drive said no'));
    setSession(scanSession({ version: 'v-older' }));
    const { findByText, queryByTestId } = render(
      <GrooveSyncFollower catalog={[driveScan]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await findByText('Drive said no');
    expect(queryByTestId('follower-differs')).toBeNull();
  });

  it('the song box for an uploaded PDF shows the title and how long it has been up, and no key', async () => {
    setSession({ ...scanSession(), songStartedAt: new Date(Date.now() - 65_000) });
    const { getByTestId, findByTestId } = render(
      <GrooveSyncFollower catalog={[driveScan]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    await findByTestId('pdf-doc');
    const box = getByTestId('follower-song-info');
    expect(box.textContent).toContain('Scan');
    expect(box.textContent).toMatch(/1m \d+s/);
    expect(box.textContent).not.toContain('Concert');
  });

  it('the song box for a standard song still shows its concert key', async () => {
    setSession(makeSession());
    const { getByTestId, findByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');
    expect(getByTestId('follower-song-info').textContent).toContain('Concert: C');
  });

  it("the metronome's Reset baseline is the follower's own copy's tempo, found by id under another title", async () => {
    const myCopy = { ...driveBlueBossa, title: 'Blue Bossa (my copy)', tempo_bpm: 96, time_signature: '3/4' } as SongSummary;
    // A same-titled hosted chart with another tempo: a title match would pick it.
    const decoy = { ...barstockCatalogSong, tempo_bpm: 140, time_signature: '4/4' } as SongSummary;
    setSession(blueBossaSession({ tempoBpm: 120, timeSignature: '4/4' }));
    const { container } = render(<GrooveSyncFollower catalog={[decoy, myCopy]} shelfReady />);
    expect(container.textContent).toContain('Drive lyrics');
    await waitFor(() => expect(followerMetronome.syncFromRendition).toHaveBeenLastCalledWith(
      120, '4/4', { catalogBpm: 96, catalogTimeSig: '3/4' },
    ));
  });

  it("a chart the follower does not hold has no Reset baseline, and the leader's tempo still applies", async () => {
    // Another song: a chart of Blue Bossa itself would stand in for the leader's (rule 6, chart import Phase 3).
    const decoy = { ...barstockCatalogSong, title: 'Solar', tempo_bpm: 140, time_signature: '4/4' } as SongSummary;
    setSession(blueBossaSession({ chartId: 'neonscribe/x', tempoBpm: 132, timeSignature: '4/4' }));
    const { getByTestId } = render(<GrooveSyncFollower catalog={[decoy]} shelfReady />);
    expect(getByTestId('follower-not-held')).toBeTruthy();
    await waitFor(() => expect(followerMetronome.syncFromRendition).toHaveBeenLastCalledWith(
      132, '4/4', { catalogBpm: null, catalogTimeSig: null },
    ));
  });
});

describe('GrooveSyncFollower End for everyone (#55)', () => {
  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const withFollowers = () => makeSession({
    participants: {
      leader1: { name: 'Eric', joinedAt: new Date(), lastHeartbeatAt: new Date() },
      user1: { name: 'Nico', joinedAt: new Date(), lastHeartbeatAt: new Date() },
    },
  });

  it('sits beside Leave; Leave still leaves for you alone', () => {
    setSession(withFollowers());
    const { getByRole } = render(<GrooveSyncFollower />);
    const end = getByRole('button', { name: 'End for everyone' });
    const leave = getByRole('button', { name: 'Leave' });
    expect(end.parentElement).toBe(leave.parentElement);
    fireEvent.click(leave);
    expect(grooveSyncValue.current.stopFollowing).toHaveBeenCalled();
    expect(grooveSyncValue.current.endForEveryone).not.toHaveBeenCalled();
  });

  it('the confirmation names the leader and the follower; confirming ends for everyone', async () => {
    setSession(withFollowers());
    const { getByRole } = render(<GrooveSyncFollower />);
    fireEvent.click(getByRole('button', { name: 'End for everyone' }));
    const dialog = getByRole('dialog', { name: 'End this session for everyone?' });
    expect(Array.from(dialog.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['Eric (leader)', 'Nico']);
    const confirm = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'End for everyone');
    fireEvent.click(confirm!);
    await waitFor(() => expect(grooveSyncValue.current.endForEveryone).toHaveBeenCalledTimes(1));
  });
});

// #197 ruling 6: each device projects the session's concert key through its
// own instrument. Nothing is written back to the session.
describe('GrooveSyncFollower native barstock in written pitch (#197)', () => {
  const firstChord = (container: HTMLElement) =>
    container.querySelector('.sb-chord')?.textContent;

  beforeEach(() => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    writtenPitchValue.current = true;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    profileValue.current = { displayName: 'Nico', instrument: 'piano' };
    writtenPitchValue.current = true;
  });

  it('a Trumpet follower at concert C draws the first chord D', async () => {
    profileValue.current = { displayName: 'Nico', instrument: 'trumpet' };
    setSession(makeBarstockSession());
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(firstChord(container)).toBe('D');
  });

  it('the same follower with the setting off draws C', async () => {
    profileValue.current = { displayName: 'Nico', instrument: 'trumpet' };
    writtenPitchValue.current = false;
    setSession(makeBarstockSession());
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(firstChord(container)).toBe('C');
  });

  it('a Piano follower draws C either way', async () => {
    setSession(makeBarstockSession());
    const { container, rerender } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(firstChord(container)).toBe('C');
    writtenPitchValue.current = false;
    rerender(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    expect(firstChord(container)).toBe('C');
  });

  it('a Trumpet follower follows a leader key change in written pitch (concert Eb reads F)', async () => {
    profileValue.current = { displayName: 'Nico', instrument: 'trumpet' };
    setSession(makeBarstockSession({
      currentSong: { title: 'Blue Bossa', concertKey: 'Eb', source: 'barstock', octaveOffset: 0, currentPage: 0 },
    }));
    const { container } = render(<GrooveSyncFollower catalog={[barstockCatalogSong]} />);
    await waitFor(() => expect(container.textContent).toContain('Some lyrics'));
    expect(firstChord(container)).toBe('F');
  });
});

describe('GrooveSyncFollower releases a PDF engraved on this device (render on device)', () => {
  const engraved = (url: string): RenderChartResult => ({ url, cached: false, generation_time_ms: 1, engravedHere: true, ownsObjectUrl: true });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(new Blob(['pdf'])),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    installChartRenderer(null);
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('revokes the engraved URL once its bytes are copied into the follower blob', async () => {
    installChartRenderer({ renderChart: vi.fn(async () => engraved('blob:engraved-1')) });
    setSession(makeSession());
    render(<GrooveSyncFollower />);
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:engraved-1'));
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:mock');
  });

  it('revokes the engraved URL when the leader moved on before it arrived', async () => {
    let resolveFirst!: (r: RenderChartResult) => void;
    const renderer = vi.fn()
      .mockImplementationOnce(() => new Promise<RenderChartResult>((resolve) => { resolveFirst = resolve; }))
      .mockImplementation(async () => engraved('blob:engraved-2'));
    installChartRenderer({ renderChart: renderer });
    setSession(makeSession());
    const { rerender } = render(<GrooveSyncFollower />);
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(1));

    act(() => {
      setSession(makeSession({
        currentSong: { title: 'Blue Bossa', concertKey: 'ef', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 },
      }));
    });
    rerender(<GrooveSyncFollower />);
    await act(async () => {});
    // One load at a time (#1073): the new key's engrave waits for the first.
    expect(renderer).toHaveBeenCalledTimes(1);

    await act(async () => { resolveFirst(engraved('blob:stale')); });
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:stale'));
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(2));
  });

  it('never revokes a server URL', async () => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    setSession(makeSession());
    render(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalled());
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('https://example.com/chart.pdf');
  });
});

// --- A hosted chart's first draw waits for the catalog and the renderer (#44) ---

describe('GrooveSyncFollower waits for the catalog and the on-device renderer before a hosted chart\'s first draw (#44)', () => {
  const engraved = (url: string): RenderChartResult => ({ url, cached: false, generation_time_ms: 1, engravedHere: true, ownsObjectUrl: true });
  const hostedWithId = (over: Partial<NonNullable<GrooveSyncSession['currentSong']>> = {}) => makeSession({
    currentSong: {
      title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2,
      chartId: 'neonscribe/blue-bossa', ...over,
    },
  });
  const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => {}); };
  let renderer: ReturnType<typeof vi.fn<(req: RenderChartRequest) => Promise<RenderChartResult>>>;

  beforeEach(() => {
    renderer = vi.fn(async () => engraved('blob:engraved'));
    installChartRenderer({ renderChart: renderer });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    installChartRenderer(null);
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('A: waits on "Loading chart..." and asks for nothing, then draws once with the catalog entry when everything lands', async () => {
    setSession(hostedWithId());
    const { container, rerender } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    expect(renderer).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Loading chart...');

    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(1));
    expect(renderer.mock.calls[0][0]).toMatchObject({ title: 'Blue Bossa', entry: hostedBlueBossaLy });
  });

  it('B: when the bound runs out it asks by title as today, and the entry landing later does not redraw', async () => {
    vi.useFakeTimers();
    setSession(hostedWithId());
    const { rerender } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    await act(async () => { vi.advanceTimersByTime(FOLLOWER_READY_WAIT_MS - 1); });
    await flush();
    expect(renderer).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(1); });
    await flush();
    expect(renderer).toHaveBeenCalledTimes(1);
    expect(renderer.mock.calls[0][0]).toMatchObject({ title: 'Blue Bossa', entry: undefined });

    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await flush();
    expect(renderer).toHaveBeenCalledTimes(1);
  });

  it('C: the leader moving on during the wait: only the current chart is drawn, once', async () => {
    setSession(hostedWithId());
    const { rerender } = render(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    act(() => {
      setSession(makeSession({
        currentSong: { title: 'All of Me', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 },
      }));
    });
    rerender(<GrooveSyncFollower catalog={[]} shelfReady={false} renderReady={false} />);
    await flush();
    expect(renderer).not.toHaveBeenCalled();

    rerender(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(1));
    expect(renderer.mock.calls[0][0]).toMatchObject({ title: 'All of Me' });
  });

  it('D: everything ready at Follow: the draw starts with no timer run', async () => {
    vi.useFakeTimers();
    setSession(hostedWithId());
    render(<GrooveSyncFollower catalog={[hostedBlueBossaLy]} shelfReady renderReady />);
    await flush();
    expect(renderer).toHaveBeenCalledTimes(1);
  });
});
