// @vitest-environment happy-dom
// Regression tests for #1073: what a follower shows after the leader goes
// forward and back between charts faster than the follower's chart loads.
// Each test states the rule "a follower sees what the leader is sharing". The
// first three reproduced the fault before the follower's PDF view became one
// load state (followerLoadLogic); the rest pin one load at a time, latest
// wins, and what a load that settles after the leader moved on may do.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor, cleanup } from '@testing-library/react';
import { GrooveSyncFollower } from './GrooveSyncFollower';
import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';
import { api } from '@/services/api';
import { sendTelemetry } from '@/services/usageBeacon';
import { FOLLOWER_LOAD_CEILING_MS, FOLLOWER_SUPERSEDED_GRACE_MS } from '@/utils/followerLoadLogic';

const grooveSyncValue: { current: Record<string, unknown> } = { current: {} };
vi.mock('@/contexts/GrooveSyncContext', () => ({ useGrooveSync: () => grooveSyncValue.current }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: { displayName: 'Nico', instrument: 'piano' },
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'user1' } }) }));
vi.mock('@/services/grooveSyncService', () => ({ getSessionLiveness: vi.fn(() => null) }));
vi.mock('@/services/api', () => ({ api: { generatePDF: vi.fn() } }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));
vi.mock('@/services/derivedChartService', () => ({ fetchDerivedChart: vi.fn().mockResolvedValue(null) }));
// A `file` in this set is one react-pdf cannot read: the mock calls onLoadError.
const unreadableFiles = vi.hoisted(() => new Set<string>());
vi.mock('react-pdf', () => ({
  Document: ({ children, file, onLoadError }: { children?: React.ReactNode; file?: unknown; onLoadError?: (err: Error) => void }) => {
    React.useEffect(() => {
      if (typeof file === 'string' && unreadableFiles.has(file)) onLoadError?.(new Error('Invalid PDF structure.'));
    }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
    return <div data-testid="pdf-doc" data-file={typeof file === 'string' ? file : undefined}>{children}</div>;
  },
  Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page" data-page={pageNumber} />,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock('./Metronome', () => ({
  useMetronome: () => ({ sessionActive: false, syncFromRendition: vi.fn() }),
  MetronomeOverlay: () => null,
  MetronomeFloatingControl: () => null,
}));

const mockedGeneratePDF = vi.mocked(api.generatePDF);

const SONG_A: SharedSong = { title: 'Blue Bossa', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 };
const SONG_B: SharedSong = { title: 'Autumn Leaves', concertKey: 'g', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 };
const SONG_C: SharedSong = { title: 'Solar', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 };
const SONG_D: SharedSong = { title: 'Stella by Starlight', concertKey: 'bf', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2 };
// A user-held chart with no id that is not on this follower's (empty) shelf.
const SONG_NOT_HELD: SharedSong = { title: 'My Own Tune', concertKey: 'c', source: 'standard', octaveOffset: 0, currentPage: 0, pageCount: 2, userHeld: true };

function setSong(song: SharedSong) {
  const session: GrooveSyncSession = {
    groupId: 'group1',
    leaderId: 'leader1',
    leaderName: 'Eric',
    startedAt: new Date(),
    lastActivityAt: new Date(),
    currentSong: { ...song },
    participants: { leader1: { name: 'Eric', joinedAt: new Date(), lastHeartbeatAt: new Date() } },
    songStartedAt: new Date(),
    docId: 'leader1',
  };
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

const okDownload = () => ({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) });

/** Let resolved mocks and the renders they cause run, with fake timers on. */
async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => {});
}

describe('#1073: the leader goes forward and back faster than the follower loads', () => {
  let blobCount = 0;
  beforeEach(() => {
    blobCount = 0;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okDownload()));
    URL.createObjectURL = vi.fn(() => `blob:mock-${++blobCount}`);
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    unreadableFiles.clear();
  });

  it('A shown, leader goes to B and back to A before B has loaded: the follower shows A, not a spinner', async () => {
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { rerender, queryByText, queryByTestId, findByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');

    // Forward: B's load starts and does not finish.
    let finishB: (value: unknown) => void = () => {};
    mockedGeneratePDF.mockImplementationOnce(() => new Promise((resolve) => { finishB = resolve; }) as never);
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));
    expect(queryByText('Loading chart...')).not.toBeNull();

    // Back: the leader is on A again. Then B's load lands, late.
    act(() => setSong(SONG_A));
    rerender(<GrooveSyncFollower />);
    await act(async () => { finishB({ url: 'https://example.com/b.pdf' }); });
    await act(async () => {});

    expect(queryByText('Loading chart...')).toBeNull();
    expect(queryByTestId('pdf-doc')).not.toBeNull();
    // And it is A's document, not B's late one.
    expect(queryByTestId('pdf-doc')?.getAttribute('data-file')).toBe('blob:mock-1');
  });

  it('A shown, B fails to load: A is not left on screen under B', async () => {
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { rerender, findByText, queryByTestId, findByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');

    mockedGeneratePDF.mockRejectedValueOnce(new Error('render failed'));
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await findByText('render failed');

    // The leader is on B. The follower could not load B: it must not show A's pages.
    expect(queryByTestId('pdf-doc')).toBeNull();
  });

  it('A shown, B fails, leader goes back to A: the follower shows A with no error from B', async () => {
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { rerender, findByText, queryByText, queryByTestId, findByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');

    mockedGeneratePDF.mockRejectedValueOnce(new Error('render failed'));
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await findByText('render failed');

    act(() => setSong(SONG_A));
    rerender(<GrooveSyncFollower />);
    await act(async () => {});

    expect(queryByTestId('pdf-doc')).not.toBeNull();
    expect(queryByText('render failed')).toBeNull();
  });

  it('one load at a time: B held open while the leader goes to C, then D; when B settles only D loads, and D ends on screen', async () => {
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { rerender, findByTestId, getByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');

    let finishB: (value: unknown) => void = () => {};
    mockedGeneratePDF.mockImplementationOnce(() => new Promise((resolve) => { finishB = resolve; }) as never);
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));

    // The leader goes on to C, then D, while B is still loading.
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/later.pdf' } as never);
    act(() => setSong(SONG_C));
    rerender(<GrooveSyncFollower />);
    await act(async () => {});
    act(() => setSong(SONG_D));
    rerender(<GrooveSyncFollower />);
    await act(async () => {});
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(2);

    // B settles: thrown away, and the next load is for D, never C.
    await act(async () => { finishB({ url: 'https://example.com/b.pdf' }); });
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(3));
    const titles = mockedGeneratePDF.mock.calls.map((call) => call[0]);
    expect(titles[2]).toBe(SONG_D.title);
    expect(titles).not.toContain(SONG_C.title);
    await waitFor(() => expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');
  });

  it('A shown, B fails after the leader is back on A: no error, A stays, and going to B again loads it', async () => {
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { rerender, queryByText, getByTestId, findByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');

    let failB: (reason: unknown) => void = () => {};
    mockedGeneratePDF.mockImplementationOnce(() => new Promise((_, reject) => { failB = reject; }) as never);
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(2));

    act(() => setSong(SONG_A));
    rerender(<GrooveSyncFollower />);
    await act(async () => { failB(new Error('render failed')); });
    await act(async () => {});

    expect(queryByText('render failed')).toBeNull();
    expect(queryByText('Loading chart...')).toBeNull();
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-1');

    // B's failure was not remembered: the leader going to B again asks for it.
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/b.pdf' } as never);
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(mockedGeneratePDF).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2'));
  });

  it.each([
    { label: 'to a chart the follower does not hold', next: SONG_NOT_HELD as SharedSong | null },
    { label: 'back to A', next: SONG_A as SharedSong | null },
    { label: 'nowhere (still on B)', next: null },
  ])('A shown, B held open, the leader goes $label, the follower closes: B settling later throws nothing and revokes its blob', async ({ next }) => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    setSong(SONG_A);
    const { rerender, unmount, findByTestId } = render(<GrooveSyncFollower />);
    await findByTestId('pdf-doc');

    // B's route answers at once; its download is held open.
    let finishDownload: (value: unknown) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finishDownload = resolve; }) as never);
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    if (next) {
      act(() => setSong(next));
      rerender(<GrooveSyncFollower />);
      await act(async () => {});
    }
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');

    await act(async () => {
      finishDownload({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) });
    });
    await act(async () => {});
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-2');
  });

  // --- A load that never settles (the download and the Drive reads have no deadline) ---

  /** A shown, then the leader on B, whose download is held open. */
  async function showAThenHoldB() {
    vi.useFakeTimers();
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    setSong(SONG_A);
    const utils = render(<GrooveSyncFollower />);
    await flush();
    expect(utils.getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-1');

    let finishB: (value: unknown) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finishB = resolve; }) as never);
    act(() => setSong(SONG_B));
    utils.rerender(<GrooveSyncFollower />);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(utils.queryByText('Loading chart...')).not.toBeNull();
    return { ...utils, finishB: () => finishB(okDownload()) };
  }

  const titlesAsked = () => mockedGeneratePDF.mock.calls.map((call) => call[0]);
  const failureBeacons = () => vi.mocked(sendTelemetry).mock.calls.filter(([event]) => event === 'pdf_load_failed');

  it(`B never settles and the leader goes to D: D loads once B has been unwanted for FOLLOWER_SUPERSEDED_GRACE_MS; B's late blob is revoked`, async () => {
    const { rerender, getByTestId, finishB } = await showAThenHoldB();

    act(() => setSong(SONG_D));
    rerender(<GrooveSyncFollower />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOWER_SUPERSEDED_GRACE_MS - 1); });
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(2);

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await flush();
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(3);
    expect(titlesAsked()[2]).toBe(SONG_D.title);
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2');
    expect(failureBeacons()).toEqual([]);

    // B's download lands late: its blob is revoked and D stays.
    await act(async () => { finishB(); });
    await flush();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(3);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-3');
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2');
    expect(failureBeacons()).toEqual([]);
  });

  it('B never settles and the leader stays on B: at FOLLOWER_LOAD_CEILING_MS the error shows and no document; then D loads', async () => {
    const { rerender, queryByText, queryByTestId, getByTestId, finishB } = await showAThenHoldB();

    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOWER_LOAD_CEILING_MS - 1); });
    expect(queryByText('Loading chart...')).not.toBeNull();
    expect(queryByText('Failed to load PDF')).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await flush();
    expect(queryByText('Loading chart...')).toBeNull();
    expect(queryByText('Failed to load PDF')).not.toBeNull();
    expect(queryByText('Error')).not.toBeNull();
    expect(queryByTestId('pdf-doc')).toBeNull();
    // A hosted chart's ceiling is reported, as a thrown error would be, as a timeout in the download.
    expect(failureBeacons()).toHaveLength(1);
    expect(failureBeacons()[0][1]).toMatchObject({ songTitle: SONG_B.title, stage: 'download', kind: 'timeout', source: 'follow' });

    act(() => setSong(SONG_D));
    rerender(<GrooveSyncFollower />);
    await flush();
    expect(titlesAsked()).toEqual([SONG_A.title, SONG_B.title, SONG_D.title]);
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2');

    // B lands late: thrown away, nothing reported a second time.
    await act(async () => { finishB(); });
    await flush();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-3');
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2');
    expect(failureBeacons()).toHaveLength(1);
  });

  it('the leader goes to D and back to B inside the grace: the grace is cancelled and B, landing after it would have ended, is shown', async () => {
    const { rerender, getByTestId, finishB } = await showAThenHoldB();

    act(() => setSong(SONG_D));
    rerender(<GrooveSyncFollower />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    act(() => setSong(SONG_B));
    rerender(<GrooveSyncFollower />);
    await flush();

    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOWER_SUPERSEDED_GRACE_MS); });
    await flush();
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(2);

    await act(async () => { finishB(); });
    await flush();
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-2');
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:mock-2');
  });

  it('no limit outlives unmount', async () => {
    const { unmount } = await showAThenHoldB();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOWER_LOAD_CEILING_MS * 2); });
    expect(failureBeacons()).toEqual([]);
  });

  it('no limit fires for a load that already settled', async () => {
    vi.useFakeTimers();
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { getByTestId, queryByText } = render(<GrooveSyncFollower />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOWER_LOAD_CEILING_MS * 2); });
    await flush();
    expect(getByTestId('pdf-doc').getAttribute('data-file')).toBe('blob:mock-1');
    expect(queryByText('Failed to load PDF')).toBeNull();
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
  });

  it('under StrictMode the first chart is asked for once, and its document stays', async () => {
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { findByTestId } = render(<React.StrictMode><GrooveSyncFollower /></React.StrictMode>);
    const doc = await findByTestId('pdf-doc');
    await act(async () => {});
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
    expect(doc.getAttribute('data-file')).toBe('blob:mock-1');
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:mock-1');
  });

  it('a document react-pdf cannot read shows its error, and the document is not drawn', async () => {
    unreadableFiles.add('blob:mock-1');
    mockedGeneratePDF.mockResolvedValueOnce({ url: 'https://example.com/a.pdf' } as never);
    setSong(SONG_A);
    const { findByText, getByText, queryByTestId } = render(<GrooveSyncFollower />);
    await findByText('Invalid PDF structure.');
    expect(getByText('Error')).toBeTruthy();
    expect(queryByTestId('pdf-doc')).toBeNull();
  });
});
