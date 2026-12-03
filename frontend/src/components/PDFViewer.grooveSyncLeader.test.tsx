// @vitest-environment happy-dom
//
// #1073: a PDF Groove Sync leader tells the context's writer the whole song it
// shows, page included, and never pairs a page count with another document.
// The real GrooveSyncProvider around a real PDFViewer, over the in-memory
// Firestore, so each test asserts what the session doc holds.
// Mocks follow PDFViewer.grooveSyncShare.test.tsx, except the react-pdf
// Document reports a page count per file, asynchronously.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, fireEvent, screen, act } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import { GrooveSyncProvider } from '@/contexts/GrooveSyncContext';
import type { MetronomeState } from './Metronome';
import type { PdfMetadata } from '@/types/app';
import type { ChartRendition } from '@/types/chartRendition';
import { fakeFirestore } from '@/test/fakeSessionFirestore';

vi.mock('@/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', async () => (await import('@/test/fakeSessionFirestore')).firestoreModule);

const mockUser = { uid: 'user1', email: 'test@test.com' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mockUser, loading: false }) }));

// One object, so the provider's callbacks keep their identity across renders.
const profileValue = vi.hoisted(() => ({
  profile: { displayName: 'Nico', instrument: 'piano', groups: ['g1'] },
  loading: false,
  metronomeAutoStart: false,
  chartLayout: 'spacious' as const,
}));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => profileValue }));

const groupsValue = vi.hoisted(() => ({ groups: [{ id: 'g1', name: 'Test Band' }] }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => groupsValue }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));
vi.mock('@/services/api', () => ({
  api: { generatePDF: vi.fn(), setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));
vi.mock('@/services/usageBeacon', () => ({ sendTelemetry: vi.fn() }));

// Pages per file, and how long each file takes to load (default: a macrotask).
const pdfDocs = vi.hoisted(() => ({
  pages: { 'url-a': 3, 'url-b': 2, 'url-a-d': 4 } as Record<string, number>,
  delayMs: {} as Record<string, number>,
}));
vi.mock('react-pdf', () => ({
  // Async, as pdf.js is: a synchronous call would land before PDFViewer's own
  // reset effect for the new pdfUrl (see PDFViewer.grooveSyncUploaded.test.tsx).
  Document: ({ children, file, onLoadSuccess }: { children?: React.ReactNode; file: string; onLoadSuccess?: (info: { numPages: number }) => void }) => {
    const fired = React.useRef(false);
    React.useEffect(() => {
      if (fired.current) return;
      fired.current = true;
      setTimeout(() => onLoadSuccess?.({ numPages: pdfDocs.pages[file] }), pdfDocs.delayMs[file] ?? 0);
    }, [file, onLoadSuccess]);
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock', subdivisionFeel: 'straight',
    volume: 0.8, visualIntensity: 'moderate', beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null, catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, visualActive: false,
    setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(), setSoundType: vi.fn(), setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(), setVisualIntensity: vi.fn(), setCountInBars: vi.fn(), cycleBeatLevel: vi.fn(),
    toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(), resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(), startPreview: vi.fn(),
  };
}
vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => null };
});

type Data = Record<string, unknown>;
const DOC = 'groups/g1/session/user1';

const metaOf = (songTitle: string, key: string): PdfMetadata => ({
  songTitle, key, defaultKey: key, clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard',
});
interface Chart { pdfUrl: string; metadata: PdfMetadata; rendition: ChartRendition; chartId?: string }
const A: Chart = { pdfUrl: 'url-a', metadata: metaOf('A', 'c'), rendition: { title: 'A', concertKey: 'c', octaveOffset: 0 } };
const B: Chart = { pdfUrl: 'url-b', metadata: metaOf('B', 'f'), rendition: { title: 'B', concertKey: 'f', octaveOffset: 0 } };

const onClose = vi.fn();
const viewer = (chart: Chart) => (
  <GrooveSyncProvider>
    <PDFViewer pdfUrl={chart.pdfUrl} metadata={chart.metadata} rendition={chart.rendition} chartId={chart.chartId} onClose={onClose} isFollowing={false} />
  </GrooveSyncProvider>
);

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

const docSong = () => fakeFirestore.docs.get(DOC)?.currentSong as Data | undefined;
/** Every write that carries the song, in order, as title, page, count and songSeq. */
const songWrites = () => fakeFirestore.writes
  .filter((w) => w.data?.currentSong)
  .map((w) => {
    const s = w.data!.currentSong as Data;
    return { op: w.op, title: s.title, currentPage: s.currentPage, pageCount: s.pageCount, songSeq: s.songSeq, concertKey: s.concertKey, tempoBpm: s.tempoBpm };
  });
const pressRight = () => fireEvent.keyDown(window, { key: 'ArrowRight' });

/** Mounted on A, its pages counted, leading from page 1 through the share menu, then on page 2. */
async function leadOnPage2() {
  const view = render(viewer(A));
  await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 1 of 3)'));
  fireEvent.click(screen.getAllByRole('button', { name: 'Share with band' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Test Band' }));
  // The menu closes once the share resolves; until then it holds the arrow keys.
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Test Band' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop Sharing' })).toBeNull();
  });
  expect(docSong()).toMatchObject({ title: 'A', currentPage: 0, pageCount: 3 });
  pressRight();
  await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 2 of 3)'));
  await waitFor(() => expect(docSong()).toMatchObject({ title: 'A', currentPage: 1, pageCount: 3 }));
  return view;
}

beforeEach(() => {
  fakeFirestore.reset();
  pdfDocs.delayMs = {};
  setViewport(820, 1180);
});
afterEach(() => {
  cleanup();
  setViewport(original.w, original.h);
  vi.restoreAllMocks();
});

describe('a PDF Groove Sync leader shares what is on screen (#1073)', () => {
  it("1. A on page 2, then B, then back to A: no write carries the other song's page count", async () => {
    const view = await leadOnPage2();
    view.rerender(viewer(B));
    await waitFor(() => expect(docSong()).toMatchObject({ title: 'B', pageCount: 2 }));
    view.rerender(viewer(A));
    await waitFor(() => expect(docSong()).toMatchObject({ title: 'A', pageCount: 3, songSeq: 3 }));

    expect(songWrites().map(({ title, currentPage, pageCount, songSeq }) => ({ title, currentPage, pageCount, songSeq }))).toEqual([
      { title: 'A', currentPage: 0, pageCount: 3, songSeq: 1 },
      { title: 'A', currentPage: 1, pageCount: 3, songSeq: 1 },
      { title: 'B', currentPage: 0, pageCount: undefined, songSeq: 2 },
      { title: 'B', currentPage: 0, pageCount: 2, songSeq: 2 },
      { title: 'A', currentPage: 0, pageCount: undefined, songSeq: 3 },
      { title: 'A', currentPage: 0, pageCount: 3, songSeq: 3 },
    ]);
    const doc = fakeFirestore.docs.get(DOC)!;
    expect(doc.currentSong).toMatchObject({ title: 'A', currentPage: 0, pageCount: 3, songSeq: 3 });
    expect(doc).not.toHaveProperty('playhead');
  });

  it('2. a chart id that arrives late goes out with the page the leader is on', async () => {
    const view = await leadOnPage2();
    const before = fakeFirestore.writes.length;
    view.rerender(viewer({ ...A, chartId: 'neonscribe/a' }));
    await waitFor(() => expect(docSong()).toMatchObject({ chartId: 'neonscribe/a' }));

    const after = fakeFirestore.writes.slice(before).filter((w) => w.data?.currentSong);
    expect(after.length).toBeGreaterThan(0);
    for (const w of after) expect(w.data!.currentSong).toMatchObject({ chartId: 'neonscribe/a', currentPage: 1, pageCount: 3 });
  });

  it('3. a failed update is recreated with the page the leader is on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await leadOnPage2();
    const before = fakeFirestore.writes.length;
    fakeFirestore.rejectNext('update');
    view.rerender(viewer({ ...A, rendition: { ...A.rendition, tempoBpm: 150 } }));
    await waitFor(() => expect(fakeFirestore.writes.slice(before).some((w) => w.op === 'set')).toBe(true));

    const after = fakeFirestore.writes.slice(before);
    expect(after.map((w) => [w.op, w.failed ?? false])).toEqual([['update', true], ['set', false]]);
    expect(after[1].data!.currentSong).toMatchObject({ title: 'A', currentPage: 1, tempoBpm: 150, pageCount: 3 });
  });

  it('4. a key change re-engraves: shared at once on the page on screen, then page 1 with no count while the new document loads, then its count', async () => {
    const view = await leadOnPage2();
    const before = songWrites().length;
    // As the app does it: the rendition changes at once, the PDF when the
    // engrave lands. The new document loads slower than the writer's window,
    // so what goes out while it loads is written.
    pdfDocs.delayMs = { 'url-a-d': 300 };
    const keyD = { ...A.rendition, concertKey: 'd' };
    view.rerender(viewer({ ...A, rendition: keyD }));
    await waitFor(() => expect(docSong()).toMatchObject({ title: 'A', concertKey: 'd', currentPage: 1, pageCount: 3 }));
    view.rerender(viewer({ pdfUrl: 'url-a-d', metadata: metaOf('A', 'd'), rendition: keyD }));
    await waitFor(() => expect(docSong()).toMatchObject({ title: 'A', concertKey: 'd', currentPage: 0, pageCount: 4 }));

    const after = songWrites().slice(before);
    expect(after.map(({ concertKey, currentPage, pageCount }) => ({ concertKey, currentPage, pageCount }))).toEqual([
      { concertKey: 'd', currentPage: 1, pageCount: 3 },
      { concertKey: 'd', currentPage: 0, pageCount: undefined },
      { concertKey: 'd', currentPage: 0, pageCount: 4 },
    ]);
    expect(docSong()).toMatchObject({ songSeq: 1 });
    expect(screen.getByTestId('page-indicator').textContent).toBe('(page 1 of 4)');
  });

  it('5. the doc removed by another client, then a page turn after the viewer re-rendered as not leading: nothing writes', async () => {
    // The ordinary path: the share effect's isLeading gate. The race guard
    // (startIfNotLeading: false) is proved in GrooveSyncContext.leaderWriter.test.tsx, tests 17 and 19.
    await leadOnPage2();
    const before = fakeFirestore.writes.length;
    await act(async () => { fakeFirestore.removeDoc(DOC); });
    pressRight();
    await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 3 of 3)'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });

    expect(fakeFirestore.writes.slice(before)).toEqual([]);
    expect(fakeFirestore.docs.get(DOC)).toBeUndefined();
  });
});
