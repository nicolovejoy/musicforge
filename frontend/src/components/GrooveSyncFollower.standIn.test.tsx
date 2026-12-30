// @vitest-environment happy-dom
// Chart import Phase 3, Part B (rule 6): a follower who does not hold the
// leader's chart opens their own chart of the same song, with one line saying
// so. The line sits where the differs note sits, in the same translucent chrome.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { GrooveSyncFollower } from './GrooveSyncFollower';
import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';
import type { SongSummary } from '@/types/catalog';
import type { UseSongViewerReturn } from '@/hooks/useSongViewer';
import { api } from '@/services/api';

const grooveSyncValue: { current: Record<string, unknown> } = { current: {} };
vi.mock('@/firebase', () => ({ db: {}, auth: {} }));
vi.mock('@/contexts/GrooveSyncContext', () => ({ useGrooveSync: () => grooveSyncValue.current }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: { displayName: 'Nico', instrument: 'piano' },
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'user1' } }) }));
vi.mock('@/contexts/MirrorContext', () => ({ useScoreMirror: () => null }));
vi.mock('@/services/grooveSyncService', () => ({ getSessionLiveness: vi.fn(() => null) }));
vi.mock('@/services/api', () => ({ api: { generatePDF: vi.fn() } }));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));
vi.mock('react-pdf', () => ({
  Document: ({ children, file }: { children?: React.ReactNode; file?: unknown }) => (
    <div data-testid="pdf-doc" data-file={typeof file === 'string' ? file : undefined}>{children}</div>
  ),
  Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page" data-page={pageNumber} />,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock('./Metronome', () => ({
  useMetronome: () => ({ sessionActive: false, syncFromRendition: vi.fn() }),
  MetronomeOverlay: () => null,
  MetronomeFloatingControl: () => null,
}));

const mockedGeneratePDF = vi.mocked(api.generatePDF);

const row = (r: Record<string, unknown>) => r as unknown as SongSummary;
/** The follower's own uploaded PDF of the song, in A minor, other bytes than the leader's. */
const ownPdf = row({ title: 'Autumn Leaves', song_id: 'drv:al', format: 'pdf-upload', pdf_file_id: 'al', chart_sha256: 'y', default_key: 'am' });
/** The same bytes as the leader's PDF: an exact match. */
const samePdf = row({ title: 'Autumn Leaves', song_id: 'drv:alx', format: 'pdf-upload', pdf_file_id: 'alx', chart_sha256: 'x', default_key: 'am' });
/** The catalog's chart of the song, LilyPond, in A minor. */
const hostedAl = row({ title: 'Autumn Leaves', song_id: 'id-al', format: 'standard', default_key: 'am' });

/** The leader on an uploaded PDF of Autumn Leaves, no chart id, bytes 'x'. */
const pdfShare = (concertKey: string): SharedSong => ({
  title: 'Autumn Leaves', concertKey, source: 'pdf', userHeld: true, version: 'x', octaveOffset: 0, currentPage: 0, pageCount: 1,
});

function setSong(song: SharedSong, notices: { key?: string; octave?: string } = {}) {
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
    keyChangeNotification: notices.key ?? null,
    octaveChangeNotification: notices.octave ?? null,
  };
}

describe('GrooveSyncFollower: a stand-in for a chart the follower does not hold (chart import Phase 3, Part B)', () => {
  const readUploadedPdf = vi.fn<UseSongViewerReturn['readUploadedPdf']>();

  beforeEach(() => {
    readUploadedPdf.mockReset();
    readUploadedPdf.mockImplementation(async (entry) => ({ pdfUrl: `blob:${entry.song_id}`, metadata: {} as never }));
    mockedGeneratePDF.mockResolvedValue({ url: 'https://example.com/chart.pdf' } as never);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(['pdf'])) }));
    URL.createObjectURL = vi.fn(() => 'blob:generated');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("opens the follower's own PDF of the song, with the line 'Your own chart of Autumn Leaves'", async () => {
    setSong(pdfShare(''));
    const { findByTestId } = render(<GrooveSyncFollower catalog={[ownPdf]} shelfReady readUploadedPdf={readUploadedPdf} />);
    const pill = await findByTestId('follower-stand-in');
    expect(pill.textContent).toBe('Your own chart of Autumn Leaves');
    // The follower's translucent chart chrome, never taking a tap, and wrapping inside a phone's width (max-w).
    for (const cls of ['bg-black/60', 'backdrop-blur-md', 'border-2', 'border-line', 'text-ink-strong', 'pointer-events-none', 'w-max', 'max-w-[calc(100vw-2rem)]', 'whitespace-normal', 'text-center']) {
      expect(pill.classList.contains(cls)).toBe(true);
    }
    expect(pill.classList.contains('whitespace-nowrap')).toBe(false);
    // #183: the differs note's slot, after the toolbar row in the row's own column.
    expect(pill.previousElementSibling?.hasAttribute('data-viewer-toolbar')).toBe(true);
    expect(pill.classList.contains('absolute')).toBe(false);
    expect(readUploadedPdf).toHaveBeenCalledWith(ownPdf, { report: false });
    expect((await findByTestId('pdf-doc')).getAttribute('data-file')).toBe('blob:drv:al');
  });

  it("names both keys when the follower's PDF is in another key than the leader's", async () => {
    setSong(pdfShare('gm'));
    const { findByTestId } = render(<GrooveSyncFollower catalog={[ownPdf]} shelfReady readUploadedPdf={readUploadedPdf} />);
    expect((await findByTestId('follower-stand-in')).textContent)
      .toBe("Your own chart of Autumn Leaves: yours in Am, the leader's in Gm");
  });

  it('shows no line for the same bytes (an exact match)', async () => {
    setSong(pdfShare('gm'));
    const { findByTestId, queryByTestId } = render(
      <GrooveSyncFollower catalog={[ownPdf, samePdf]} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    expect((await findByTestId('pdf-doc')).getAttribute('data-file')).toBe('blob:drv:alx');
    expect(queryByTestId('follower-stand-in')).toBeNull();
  });

  it("shows no line and opens nothing before the shelf is ready", async () => {
    setSong(pdfShare(''));
    const { findByText, queryByTestId } = render(
      <GrooveSyncFollower catalog={[ownPdf]} shelfReady={false} readUploadedPdf={readUploadedPdf} />,
    );
    await findByText('Checking your library…');
    expect(queryByTestId('follower-stand-in')).toBeNull();
    expect(readUploadedPdf).not.toHaveBeenCalled();
  });

  it("the catalog's chart of the song, with no leader's key, opens at its own key", async () => {
    setSong(pdfShare(''));
    const { findByTestId } = render(<GrooveSyncFollower catalog={[hostedAl]} shelfReady readUploadedPdf={readUploadedPdf} />);
    expect((await findByTestId('follower-stand-in')).textContent).toBe("The catalog's chart of Autumn Leaves");
    expect(mockedGeneratePDF).toHaveBeenCalledTimes(1);
    expect(mockedGeneratePDF.mock.calls[0].slice(0, 2)).toEqual(['Autumn Leaves', 'am']);
  });

  it("writes History as a tap on the stand-in writes: its own song id and the key it opened at", async () => {
    const addHistoryEntry = vi.fn();
    setSong(pdfShare(''));
    render(<GrooveSyncFollower catalog={[hostedAl]} shelfReady readUploadedPdf={readUploadedPdf} addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({ songTitle: 'Autumn Leaves', songID: 'id-al', concertKey: 'am' });
  });

  it("an own PDF stand-in's History row carries its song id and the PDF's own key, not the leader's", async () => {
    const addHistoryEntry = vi.fn();
    setSong(pdfShare('gm'));
    render(<GrooveSyncFollower catalog={[hostedAl, ownPdf]} shelfReady readUploadedPdf={readUploadedPdf} addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({ songTitle: 'Autumn Leaves', songID: 'drv:al', concertKey: 'am' });
  });

  it('an exact match records its own song id, never a same-titled chart found by title', async () => {
    const addHistoryEntry = vi.fn();
    setSong(pdfShare('gm'));
    render(<GrooveSyncFollower catalog={[ownPdf, samePdf]} shelfReady readUploadedPdf={readUploadedPdf} addHistoryEntry={addHistoryEntry} />);
    await waitFor(() => expect(addHistoryEntry).toHaveBeenCalledTimes(1));
    expect(addHistoryEntry.mock.calls[0][0]).toMatchObject({ songTitle: 'Autumn Leaves', songID: 'drv:alx', concertKey: 'gm' });
  });

  describe('the key-change toast', () => {
    /** The follower's own PDF, written for B♭: its page says Am, the leader's concert key is Fm. */
    const ownBbPdf = row({ ...ownPdf, default_key: 'gm', written_for: 'Bb' });
    const samePdfBb = row({ ...samePdf, written_for: 'Bb' });
    const toastText = (container: HTMLElement) => container.querySelector('.animate-in')?.textContent ?? null;

    it("reads as a concert key over the follower's own B♭ PDF", async () => {
      setSong(pdfShare('fm'), { key: 'Key: Fm' });
      const { findByTestId, container } = render(<GrooveSyncFollower catalog={[ownBbPdf]} shelfReady readUploadedPdf={readUploadedPdf} />);
      await findByTestId('follower-stand-in');
      expect(toastText(container)).toBe('Key: concert Fm');
    });

    it("stays 'Key: Fm' over the leader's own chart (an exact match), though it is a B♭ PDF", async () => {
      setSong(pdfShare('fm'), { key: 'Key: Fm' });
      const { findByTestId, queryByTestId, container } = render(<GrooveSyncFollower catalog={[samePdfBb]} shelfReady readUploadedPdf={readUploadedPdf} />);
      await findByTestId('pdf-doc');
      expect(queryByTestId('follower-stand-in')).toBeNull();
      expect(toastText(container)).toBe('Key: Fm');
    });

    it("stays 'Key: Fm' over a concert PDF", async () => {
      setSong(pdfShare('fm'), { key: 'Key: Fm' });
      const { findByTestId, container } = render(<GrooveSyncFollower catalog={[ownPdf]} shelfReady readUploadedPdf={readUploadedPdf} />);
      await findByTestId('follower-stand-in');
      expect(toastText(container)).toBe('Key: Fm');
    });

    it('leaves an octave change as it was', async () => {
      setSong(pdfShare('fm'), { octave: 'Octave: +1' });
      const { findByTestId, container } = render(<GrooveSyncFollower catalog={[ownBbPdf]} shelfReady readUploadedPdf={readUploadedPdf} />);
      await findByTestId('follower-stand-in');
      expect(toastText(container)).toBe('Octave: +1');
    });
  });
});

describe('GrooveSyncFollower: one song of a PDF with many songs', () => {
  const readUploadedPdf = vi.fn<UseSongViewerReturn['readUploadedPdf']>();
  const entry = (first: number, last: number) => row({
    title: 'Wave', song_id: `drv:abc#p${first}-${last}`, format: 'pdf-upload', pdf_file_id: 'abc', chart_sha256: 'h',
    default_key: '', pdf_pages: { first, last }, collection_id: 'abc',
  });
  const firstSong = entry(1, 6);
  const secondSong = entry(7, 12);
  // One array for every render, as useCatalog keeps it: a new array would re-resolve on its own and hide the bug.
  const shelf = [firstSong, secondSong];
  const share = (pages: string): SharedSong => ({
    title: 'Wave', concertKey: '', source: 'pdf', userHeld: true, version: 'h', octaveOffset: 0, currentPage: 0, pageCount: 6, pages,
  });

  beforeEach(() => {
    readUploadedPdf.mockReset();
    readUploadedPdf.mockImplementation(async (e) => ({ pdfUrl: `blob:${e.song_id}`, metadata: {} as never }));
    URL.createObjectURL = vi.fn(() => 'blob:generated');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('re-resolves when only the page range changes: same title, same bytes, the second entry opens', async () => {
    setSong(share('1-6'));
    const { findByTestId, rerender } = render(
      <GrooveSyncFollower catalog={shelf} shelfReady readUploadedPdf={readUploadedPdf} />,
    );
    expect((await findByTestId('pdf-doc')).getAttribute('data-file')).toBe('blob:drv:abc#p1-6');
    setSong(share('7-12'));
    rerender(<GrooveSyncFollower catalog={shelf} shelfReady readUploadedPdf={readUploadedPdf} />);
    await waitFor(() => expect(readUploadedPdf).toHaveBeenLastCalledWith(secondSong, { report: false }));
    await waitFor(async () => expect((await findByTestId('pdf-doc')).getAttribute('data-file')).toBe('blob:drv:abc#p7-12'));
  });
});
