// @vitest-environment happy-dom
//
// #252 follow-up: handleDownload's S3-presigned-URL branch used to do
// `await fetch(pdfUrl); await response.blob()` with no status check. An
// expired/denied presigned URL answers with a non-2xx and an XML error body
// — `.blob()` succeeds regardless, so the error document would be saved to
// disk as if it were the chart. Routing through the shared downloadPdfBlob
// (frontend/src/services/pdfDownload.ts, added in fa17f4e for
// SetlistViewer's two call sites) closes that gap here too.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { NOTE_TIER_LABELS } from '@/services/gigNotesLogic';
import { holdGigNoteFailure, resetGigNoteFailures } from '@/services/gigNoteFailures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetGigNoteFailures();
});

// --- Mocks (same shape as PDFViewer.metronomeOverlay.test.tsx) ---

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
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

// #290: the viewers read the band gig note through `useSetlist`. Mutable so a
// test can put a real setlist behind it; a mock that omitted the export would
// throw "No export is defined on the mock" rather than falling through to the
// real module — which is the point, since the real one reaches Firestore.
const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
  updateItemNotes: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    addItem: vi.fn(),
    updateItemNotes: setlistState.updateItemNotes,
  }),
  useSetlist: () => setlistState.value,
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

vi.mock('@/services/api', () => ({
  api: {
    setPersonalRenderParams: vi.fn(),
    updateSongMetadata: vi.fn(),
  },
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
  };
});

const METADATA: PdfMetadata = {
  songTitle: 'Test Song',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

// handleDownload's fetch branch only runs for non-blob URLs.
const S3_URL = 'https://s3.example.com/chart.pdf';

function renderViewer() {
  return render(<PDFViewer pdfUrl={S3_URL} metadata={METADATA} onClose={vi.fn()} />);
}

async function openOverflowMenuAndDownload() {
  fireEvent.click(screen.getByLabelText('More options'));
  // Label reads "Share" once `navigator.share` exists (defineShare() tests
  // below define it before rendering), "Download" otherwise — same button,
  // same handler either way.
  const downloadButton = await screen.findByText(/^(Download|Share)$/);
  fireEvent.click(downloadButton);
}

describe('PDFViewer download button (#252)', () => {
  it('does not create a blob URL when the presigned URL 403s', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      blob: () => Promise.resolve(new Blob(['<Error>AccessDenied</Error>'])),
    }));
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(consoleError).toHaveBeenCalledWith('Download error:', expect.any(Error)));
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('downloads the blob when the presigned URL resolves cleanly', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(body));
  });

  it('#286: names the download from the song title, sanitizing only reserved characters', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    const anchors: HTMLAnchorElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreateElement(tag);
      if (tag === 'a') anchors.push(el as HTMLAnchorElement);
      return el;
    });

    render(
      <PDFViewer
        pdfUrl={S3_URL}
        metadata={{ ...METADATA, songTitle: "'Deed I Do / Reprise", key: 'c', defaultKey: 'c' }}
        onClose={vi.fn()}
      />
    );
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(anchors.some(a => a.download)).toBe(true));
    // MUTATION GUARD: the leading apostrophe survives, the slash does not.
    expect(anchors.at(-1)!.download).toBe("'Deed I Do - Reprise.pdf");
  });

  it('#286: appends the key only when the chart is showing transposed', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();
    const anchors: HTMLAnchorElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreateElement(tag);
      if (tag === 'a') anchors.push(el as HTMLAnchorElement);
      return el;
    });

    render(
      <PDFViewer
        pdfUrl={S3_URL}
        metadata={{ ...METADATA, songTitle: 'Água de Beber', key: 'bf', defaultKey: 'c' }}
        onClose={vi.fn()}
      />
    );
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(anchors.some(a => a.download)).toBe(true));
    expect(anchors.at(-1)!.download).toBe('Água de Beber (B♭).pdf');
  });
});

// --- Web Share Level 2 (#252 Gap 1, Task 3) ---------------------------------
//
// `navigator.share`/`navigator.canShare` don't exist in happy-dom (or on any
// desktop browser without the API) unless a test defines them, which is
// exactly the property the "byte-identical on desktop" requirement leans
// on: every test ABOVE this point never touches them and still passes,
// proving the fallback path is unchanged. These tests define them to
// exercise the share branch, then remove them again.

function defineShare(share: ReturnType<typeof vi.fn>, canShare: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
}

function clearShare() {
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'canShare');
}

describe('PDFViewer download button — Web Share Level 2 (#252 Gap 1)', () => {
  afterEach(clearShare);

  it('shares the PDF file instead of downloading it when the platform can share a PDF', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    defineShare(share, canShare);
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const call = share.mock.calls[0][0] as { files: File[] };
    expect(call.files[0].name).toBe('Test Song.pdf');
    expect(call.files[0].type).toBe('application/pdf');
    // MUTATION GUARD: the anchor-download fallback must not also run.
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('falls back to the anchor download when canShare says this file cannot be shared', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    const share = vi.fn();
    const canShare = vi.fn().mockReturnValue(false);
    defineShare(share, canShare);
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(body));
    expect(share).not.toHaveBeenCalled();
  });

  it('does nothing further when the user cancels the share sheet (AbortError) — no surprise download', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    const share = vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    const canShare = vi.fn().mockReturnValue(true);
    defineShare(share, canShare);
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    // Give the rejection's microtask a turn, then confirm nothing else fired.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('falls back to the anchor download when share() rejects with NotAllowedError (iOS Safari transient-activation expiry, not a real cancel)', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    const share = vi.fn().mockRejectedValue(new DOMException('not allowed', 'NotAllowedError'));
    const canShare = vi.fn().mockReturnValue(true);
    defineShare(share, canShare);
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(body));
  });

  it('falls back to the anchor download when share() fails for a reason other than user-cancel', async () => {
    const body = new Blob(['%PDF-1.4']);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    }));
    const share = vi.fn().mockRejectedValue(new DOMException('data error', 'DataError'));
    const canShare = vi.fn().mockReturnValue(true);
    defineShare(share, canShare);
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();

    renderViewer();
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(body));
  });

  it('fetches a blob: pdfUrl too, so a shareable blob: chart can still be shared', async () => {
    const body = new Blob(['%PDF-1.4']);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    });
    vi.stubGlobal('fetch', fetchMock);
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    defineShare(share, canShare);

    render(<PDFViewer pdfUrl="blob:mock-source" metadata={METADATA} onClose={vi.fn()} />);
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('blob:mock-source'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  });

  it('a blob: pdfUrl still downloads via anchor when share is unavailable, same as before', async () => {
    const body = new Blob(['%PDF-1.4']);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      blob: () => Promise.resolve(body),
    });
    vi.stubGlobal('fetch', fetchMock);
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();

    render(<PDFViewer pdfUrl="blob:mock-source" metadata={METADATA} onClose={vi.fn()} />);
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledWith(body));
  });

  it('a failed blob: fetch (revoked/expired blob URL) does not silently succeed', async () => {
    // No `ok` check here previously would let a failed fetch's response
    // (whatever it is) get treated as the PDF body.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      blob: () => Promise.resolve(new Blob(['not a pdf'])),
    }));
    const createObjectURL = vi.fn(() => 'blob:mock');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<PDFViewer pdfUrl="blob:mock-source" metadata={METADATA} onClose={vi.fn()} />);
    await openOverflowMenuAndDownload();

    await waitFor(() => expect(consoleError).toHaveBeenCalledWith('Download error:', expect.any(Error)));
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('labels the button "Share" once navigator.share exists, "Download" otherwise', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    defineShare(share, canShare);

    renderViewer();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(await screen.findByText('Share')).toBeTruthy();
    expect(screen.queryByText('Download')).toBeNull();
  });
});

// --- Note surface (#290 band; #296 hid the private tier) -------------------
//
// The suites below used to exercise the PRIVATE note (#288) as the always-there
// tier behind the toolbar button. #296 consolidated the UI to setlist notes only:
// the button and panel now exist ONLY when the song was opened from a setlist,
// and the panel renders the band tier alone. The panel-mechanics coverage
// (portal, bottom sheet, outside-click, auto-hide guard) carries over onto the
// band tier — the mechanisms are tier-independent and still live.

const SETLIST_NAV = {
  setlistId: 'sl-1',
  itemId: 'item-1',
  currentIndex: 0,
  totalSongs: 3,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
};

function withSetlist(notes: string | null, sourceBook?: string, ownerId = 'u1') {
  setlistState.value = {
    setlist: {
      id: 'sl-1',
      name: 'Friday',
      ownerId,
      shares: [],
      items: [{ id: 'item-1', songTitle: 'Test Song', position: 0, notes }],
      ...(sourceBook ? { sourceBook } : {}),
    },
    loading: false,
  };
}

function withLoadingSetlist() {
  setlistState.value = { setlist: null, loading: true };
}

function resetSetlist() {
  setlistState.value = { setlist: null, loading: false };
  setlistState.updateItemNotes.mockReset();
}

function renderWithSetlist(onClose = vi.fn()) {
  return render(
    <PDFViewer pdfUrl={S3_URL} metadata={METADATA} setlistNav={SETLIST_NAV} onClose={onClose} />
  );
}

// The toolbar button and (once editing) the panel's contents can share label
// substrings; the button renders first, so index 0 is always the button.
// The note control is menu-only (the toolbar row is fixed), so reaching it
// opens ⋯ first unless the menu is already open.
const noteButton = (label = 'Notes about this song') => {
  if (screen.queryAllByLabelText(label).length === 0) fireEvent.click(screen.getByLabelText('More options'));
  return screen.getAllByLabelText(label)[0];
};
const openPanel = (label?: string) => {
  fireEvent.mouseDown(noteButton(label));
  fireEvent.click(noteButton(label));
};
const bandEditor = () => document.querySelector('textarea') as HTMLTextAreaElement;

describe('PDFViewer note affordance — private tier hidden (#296)', () => {
  afterEach(resetSetlist);

  it('renders NO note button at all when the song was not opened from a setlist', () => {
    // The pin for #296 phase 1: with no band-note context there is nothing the
    // panel could show, so the affordance must not render — not as a disabled
    // button, not under the old "My note" labels, not at all.
    renderViewer();
    fireEvent.click(screen.getByLabelText('More options'));
    for (const label of [
      'My note about this song',
      'Add my note about this song',
      'My note about this song — loading',
      'Notes about this song',
      'Notes about this song — loading',
      'Add a note about this song',
    ]) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    expect(document.querySelector('[data-note-panel]')).toBeNull();
  });

  it('never shows the private ("Mine") tier in the panel, even from a setlist', () => {
    withSetlist('skip the second chorus');
    renderWithSetlist();
    openPanel();

    // MUTATION GUARD: reintroduce `mine={<SongNote/>}` in the panel and both
    // of these go red — the tier list grows and the Mine label reappears.
    const tiers = Array.from(document.querySelectorAll('[data-note-tier]')).map((el) =>
      el.getAttribute('data-note-tier')
    );
    expect(tiers).toEqual(['band']);
    expect(screen.queryByText(NOTE_TIER_LABELS.mine)).toBeNull();
    expect(screen.queryByLabelText('My note about this song')).toBeNull();
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    expect(screen.getByText('skip the second chorus')).toBeTruthy();
  });
});

describe('PDFViewer note button — it must not claim a state the store cannot know (#288 review finding, band-only since #296)', () => {
  /**
   * The button's icon and aria-label are derived from the setlist subscription,
   * which cannot tell "no note" from "not looked yet" before its first
   * snapshot. A screen reader told "Add a note about this song" for an item
   * that has one is the lie the loading gate exists to stop.
   */
  afterEach(resetSetlist);

  it('withholds the trigger while ownership and note state are unknown', () => {
    withLoadingSetlist();
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Notes about this song — loading')).toBeNull();
    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
  });

  it('still distinguishes has-a-note from has-none once the setlist can answer', () => {
    withSetlist('Eric takes the bridge');
    const { unmount } = renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByLabelText('Notes about this song')).toBeTruthy();
    unmount();

    withSetlist(null);
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByLabelText('Add a note about this song')).toBeTruthy();
  });

  it('hides the add-note trigger from a reader with no note', () => {
    withSetlist(null, undefined, 'owner-elsewhere');
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
    expect(document.querySelector('[data-note-panel]')).toBeNull();
  });

  it('hides the default overflow note item from a reader with no note', () => {
    withSetlist(null, undefined, 'owner-elsewhere');
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByText('Setlist note')).toBeNull();
    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
  });

  it('shows the default overflow note item to a reader with a stored note', () => {
    withSetlist('Eric takes the bridge', undefined, 'owner-elsewhere');
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByText('Setlist note')).toBeTruthy();
    expect(screen.getByLabelText('Notes about this song')).toBeTruthy();
    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('does not mark a reader-visible note with an owner-only save warning', () => {
    withSetlist('stored note', undefined, 'owner-elsewhere');
    holdGigNoteFailure('sl-1/item-1', 'unsaved owner draft', 'stored note');
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByLabelText('Notes about this song')).toBeTruthy();
    expect(screen.queryByLabelText('Notes about this song — not saved')).toBeNull();
  });
});

describe('PDFViewer note popover — how it closes (#288 autosave follow-up, band-only since #296)', () => {
  /**
   * The popover used to close on the editor's blur, via `onCommitted`. Autosave
   * removed that (saving is not leaving — and closing on blur would tear the
   * editor down the instant you reach for Undo), which left it with NO ordinary
   * dismissal: no outside-click handler, and Escape fell through to closing the
   * whole viewer because `showNotePanel` was missing from `modalOpen`. Mid-song
   * on the iPad that means the panel — and, through the auto-hide guard, the
   * whole toolbar — sits over the chart until you find the note button again.
   */
  afterEach(resetSetlist);

  const openWithBandNote = (onClose = vi.fn()) => {
    withSetlist('skip the second chorus');
    renderWithSetlist(onClose);
    openPanel();
    return onClose;
  };

  it('keeps an already-open empty-note panel visible after ownership is lost', () => {
    withSetlist(null);
    const view = renderWithSetlist();
    openPanel('Add a note about this song');
    fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'unsaved draft' } });

    withSetlist(null, undefined, 'owner-elsewhere');
    view.rerender(
      <PDFViewer pdfUrl={S3_URL} metadata={METADATA} setlistNav={SETLIST_NAV} onClose={vi.fn()} />
    );

    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
    expect(screen.getByText('Your unsaved edit was not saved — you no longer own this setlist.')).toBeTruthy();
    expect(screen.queryByLabelText('Retry saving the setlist note')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('closes on a pointerdown outside it, leaving the viewer open', () => {
    const onClose = openWithBandNote();
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();

    // Tapping the sheet: the ordinary "done reading this" gesture.
    // MUTATION GUARD: drop the outside-pointerdown effect and the panel stays up.
    fireEvent.pointerDown(screen.getByTestId('pdf-doc'));
    expect(screen.queryByText(NOTE_TIER_LABELS.band)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // The tap's click follows and is swallowed (#676, one action per tap) —
    // fire it so the armed swallow is consumed here, not by the next test.
    fireEvent.click(screen.getByTestId('pdf-doc'));
  });

  it('Escape closes the panel, NOT the whole viewer', () => {
    const onClose = openWithBandNote();

    // The textarea has its own Escape handler; this is the case where focus has
    // moved off it (the user tapped the panel chrome, or blur already fired).
    act(() => {
      screen.getByText(NOTE_TIER_LABELS.band).focus();
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    // MUTATION GUARD: leave showNotePanel out of `modalOpen` and Escape closes
    // the viewer instead, dumping the reader back to Browse mid-song.
    //
    // What this test does NOT catch: `showNotePanel` missing from the keydown
    // effect's dependency array. The mocked `useMetronome` returns a fresh
    // object every render, so the effect re-subscribes constantly here and a
    // stale closure never forms. That bug was real (introduced and caught by
    // `npm run lint`'s exhaustive-deps warning, not by any test) — if you touch
    // `modalOpen`, add the flag to the deps too.
    expect(screen.queryByText(NOTE_TIER_LABELS.band)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a pointerdown INSIDE the panel does not close it — Undo has to survive the click', () => {
    openWithBandNote();

    // The setlist note does not open straight into its editor; step in first.
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    fireEvent.change(bandEditor(), { target: { value: 'skip the third chorus' } });
    const undo = screen.getByLabelText('Undo changes to the setlist note');
    fireEvent.pointerDown(undo);
    fireEvent.click(undo);

    // MUTATION GUARD: tag only the popover with data-note-panel (not the
    // wrapper), or close on any pointerdown, and Undo unmounts the editor
    // before its own click lands.
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    expect(bandEditor().value).toBe('skip the second chorus');
  });
});

describe('PDFViewer note panel — mobile self-dismiss (Nico phone report, 2026-08-09)', () => {
  /**
   * Server data showed a note that read "Hell" — cut off mid-"Hello". Traced
   * to `resetInactivityTimer`'s 2s auto-hide timer, armed by
   * `handleInteraction` listeners registered in an effect with `[]` deps —
   * that effect's body runs exactly once (mount), so the `handleInteraction`
   * closure it builds is permanently bound to whatever `resetInactivityTimer`
   * (and the `showNotePanel`/`showMetronomeOverlay` booleans it closed over)
   * looked like AT THAT MOMENT: both false, forever after. The guard
   * `if (!showMetronomeOverlay && !showNotePanel) setShowNav(false)` inside
   * the timer callback was therefore dead code — it always saw "nothing is
   * open" no matter what was actually on screen.
   *
   * On mobile this bites exactly the way it was reported: tapping into the
   * note textarea to raise the keyboard is one interaction (arms the timer),
   * and typing on a SOFTWARE keyboard fires no further mousemove/touchstart/
   * click on the page to re-arm it — so ~2s after the tap, the toolbar (and,
   * before the portal fix below, the panel nested inside it) silently
   * vanished mid-sentence. Reproduced live against the dev server before this
   * fix: opening the panel and waiting 3s with no other interaction hid the
   * toolbar every time. (#296: the mechanism is tier-independent; the band
   * note panel is the surviving surface it protects.)
   */
  afterEach(resetSetlist);

  it('does not hide the toolbar 2s after opening the panel, even with no further interaction', () => {
    vi.useFakeTimers();
    try {
      withSetlist('skip the second chorus');
      renderWithSetlist();

      // Opening the panel is itself an "interaction" — it arms the timer.
      openPanel();
      expect(screen.getByTestId('pdf-toolbar').className).toContain('opacity-100');

      // The mobile failure mode: no mousemove/touchstart/click for the full
      // 2s window (a software keyboard's own taps never reach the page).
      // MUTATION GUARD: read the closed-over booleans instead of the refs
      // and this goes back to opacity-0 — the toolbar (and, pre-portal, the
      // panel nested inside it) vanishes out from under an open editor.
      act(() => { vi.advanceTimersByTime(2100); });
      expect(screen.getByTestId('pdf-toolbar').className).toContain('opacity-100');
      expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the panel keeps working even if the toolbar guard ever regresses — it is portaled out from under it', () => {
    // Defense in depth: the panel now renders via a React portal to
    // document.body (also fixing #1 below — the toolbar pill's
    // `backdrop-blur-sm` silently became the containing block for the
    // panel's `position: fixed`), so it is no longer a DOM descendant of the
    // opacity/pointer-events-toggled toolbar at all.
    withSetlist('skip the second chorus');
    renderWithSetlist();
    openPanel();

    const panel = document.querySelector('body > [data-note-panel]');
    expect(panel).not.toBeNull();
    expect(panel!.parentElement).toBe(document.body);
    expect(panel!.getAttribute('data-ground')).toBe('studio');
    expect(panel!.classList.contains('bg-panel')).toBe(false);
    expect(panel!.classList.contains('bg-black/25')).toBe(true);
    expect(panel!.classList.contains('backdrop-blur-sm')).toBe(true);
    expect(panel!.classList.contains('z-[80]')).toBe(true);
    // The metronome escapes the viewer's stacking context to the same body
    // level as this note portal. #626: one floating surface at a time, so
    // opening it takes the note panel down rather than stacking over it.
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Metronome'));
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay.classList.contains('z-[90]')).toBe(true);
    expect(document.body.contains(panel)).toBe(false);
  });
});

describe('PDFViewer note panel — phone-width layout (Nico phone report, 2026-08-09)', () => {
  /**
   * Measured live against the dev server at 390px: the popover's `right: 0`
   * anchored to the note button's OWN wrapper, and that button is not the
   * toolbar row's rightmost element (Print and More Options sit after it) —
   * so the 320px-wide popover ran off the LEFT edge of the screen
   * (left:-64px, fully unreachable) and only "worked" in landscape because
   * there happened to be enough width to its left. Fixed with a responsive
   * bottom sheet below `sm`; happy-dom has no real layout engine to assert
   * pixel positions against, so this pins the class contract instead.
   */
  afterEach(resetSetlist);

  it('renders the panel as a bottom sheet pinned to the screen edges below sm, not a button-anchored dropdown', () => {
    withSetlist('skip the second chorus');
    renderWithSetlist();
    openPanel();

    const panel = document.querySelector('body > [data-note-panel]') as HTMLElement;
    expect(panel).not.toBeNull();
    // MUTATION GUARD: the base (mobile) rule must pin to the viewport edges —
    // not `right-0`/`w-[320px]`, which is exactly the anchor that ran off
    // screen. The `sm:` dropdown variant is allowed (and expected) to keep
    // its own width/anchor.
    expect(panel.className).toContain('inset-x-0');
    expect(panel.className).toContain('bottom-0');
    // The old anchor is gone entirely — not just overridden at `sm:`.
    expect(panel.className).not.toContain('right-0');
    expect(panel.className).toContain('max-h-[75vh]');
    expect(panel.className).toContain('overflow-y-auto');
  });
});

describe('PDFViewer band gig note (#290)', () => {
  /**
   * The setlist note is the setlist item's `notes` field. It appears in the PDF
   * viewer's note popover ONLY when the song was opened from a setlist — it is
   * about this gig, and only setlist context knows which gig — labelled, so a
   * glance at the stand never has to work out what kind of note it is reading.
   */
  afterEach(resetSetlist);

  it('fills the toolbar icon for a setlist note', () => {
    // The button's job is "is there anything written about this song".
    withSetlist('Eric takes the bridge');
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getAllByLabelText('Notes about this song').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
  });

  it('does not open the setlist note straight into an editor', () => {
    // Checking the shared setlist note must not open a caret by accident.
    withSetlist('skip the second chorus');
    renderWithSetlist();
    openPanel();
    expect(screen.queryByLabelText('Setlist note for this song in this setlist')).toBeNull();
    expect(screen.getByLabelText('Edit the setlist note for this song')).toBeTruthy();
  });

  it('offers the editor on a book-bound setlist too (#329)', () => {
    withSetlist('the book says two choruses', 'Happy Campers Book');
    renderWithSetlist();
    openPanel();
    expect(screen.getByText('the book says two choruses')).toBeTruthy();
    expect(screen.queryByLabelText('Edit the setlist note for this song')).not.toBeNull();
  });
});

describe('PDFViewer setlist note from the ⋯ menu (#611)', () => {
  /**
   * The note is menu-only (viewerToolbarLogic), so the overflow menu is the
   * only home of this control. The panel used to render only inside the
   * `toolbar.bandNote && …` block, and the ⋯ item only inside
   * `!toolbar.bandNote && …`: mutually exclusive, so in the default layout the
   * menu item set a flag nothing read. Tap ⋯, tap "Setlist note", the menu
   * closes and nothing opens. Every setlist owner hit this on first use.
   *
   * MUTATION GUARD: put the `showNotePanel && createPortal(…)` subtree back
   * inside the `toolbar.bandNote` block and both tests below go red, while
   * the reader-gate and toolbar-button tests above stay green.
   */
  afterEach(resetSetlist);

  const openFromOverflow = () => {
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByText('Setlist note'));
  };

  it('opens the note panel for an owner in the default toolbar layout', () => {
    withSetlist(null);
    renderWithSetlist();

    // No toolbar button in this layout — the ⋯ item is the only way in.
    expect(screen.queryByLabelText('Add a note about this song')).toBeNull();
    openFromOverflow();

    const panel = document.querySelector('body > [data-note-panel]');
    expect(panel).not.toBeNull();
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    expect(screen.getByLabelText('Add a setlist note for this song')).toBeTruthy();
    // The menu closed behind it rather than staying up over the panel.
    expect(screen.queryByText('Setlist note')).toBeNull();
  });

  it('opens the read-only note for a reader in the default toolbar layout', () => {
    withSetlist('Eric takes the bridge', undefined, 'owner-elsewhere');
    renderWithSetlist();
    openFromOverflow();

    expect(document.querySelector('body > [data-note-panel]')).not.toBeNull();
    expect(screen.getByText('Eric takes the bridge')).toBeTruthy();
    // A reader gets the note, never a caret.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByLabelText('Edit the setlist note for this song')).toBeNull();
  });
});

describe('PDFViewer note panel in fullscreen (#627)', () => {
  /**
   * Fullscreen promotes the viewer root into the browser's top layer, so a
   * panel portaled to <body> renders behind it: tap ⋯ → Setlist note in
   * fullscreen and nothing appears. The panel must be hosted by the
   * fullscreen element while one is active — the same host the metronome
   * uses.
   *
   * MUTATION GUARD: portal the panel back to `document.body` and both tests
   * go red (the panel's parent is <body>, not the fullscreen element).
   */
  let fullscreen: HTMLDivElement;
  const setFullscreen = (el: Element | null) =>
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: el });

  beforeEach(() => {
    fullscreen = document.createElement('div');
    document.body.append(fullscreen);
  });
  afterEach(() => {
    resetSetlist();
    Reflect.deleteProperty(document, 'fullscreenElement');
    fullscreen.remove();
  });

  it('opens from ⋯ inside the fullscreen element when fullscreen is already active', () => {
    withSetlist('Eric takes the bridge');
    setFullscreen(fullscreen);
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByText('Setlist note'));

    const panel = fullscreen.querySelector(':scope > [data-note-panel]');
    expect(panel).not.toBeNull();
    expect(within(panel as HTMLElement).getByText('Eric takes the bridge')).toBeTruthy();
    expect(document.querySelector('body > [data-note-panel]')).toBeNull();
  });

  it('follows fullscreen in and out while open (re-read on fullscreenchange)', () => {
    withSetlist('Eric takes the bridge');
    renderWithSetlist();
    openPanel();
    expect(document.querySelector('body > [data-note-panel]')).not.toBeNull();

    act(() => {
      setFullscreen(fullscreen);
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(fullscreen.querySelector(':scope > [data-note-panel]')).not.toBeNull();
    expect(document.querySelector('body > [data-note-panel]')).toBeNull();

    act(() => {
      setFullscreen(null);
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(document.querySelector('body > [data-note-panel]')).not.toBeNull();
    expect(fullscreen.querySelector('[data-note-panel]')).toBeNull();
  });
});

// #626 round 3 (Nico): one floating surface at a time. The metronome sits in
// a body portal at z90, so a note panel opened under it could not be read.
describe('PDFViewer note panel and metronome — one floating surface at a time (#626)', () => {
  afterEach(resetSetlist);
  const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;

  it('opening the note panel closes the metronome', () => {
    withSetlist('Eric takes the bridge');
    renderWithSetlist();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    openPanel();
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    expect(overlayOpen()).toBe(false);
  });

  it('opening the metronome closes the note panel', () => {
    withSetlist('Eric takes the bridge');
    renderWithSetlist();
    openPanel();
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    // click only: the panel's own outside-pointerdown listener must not be what closes it
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    expect(screen.queryByText(NOTE_TIER_LABELS.band)).toBeNull();
  });
});
