// @vitest-environment happy-dom
//
// A setlist line whose PDF is not on this device, listed from the kept Drive listing: the row says so, a tap does
// nothing, next/prev and Spin leave it out. A line the device holds opens as before; a not-held line keeps
// "Not in your library"; with Drive's own list nothing changes.
// Harness follows SetlistViewer.uploadedPdfGuard.test.tsx; the providers follow SongList.notSaved.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';
import copy from '@/content/offlinePdfs.json';
import type { DriveListingSource } from '@/storage/keptListingLogic';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({
    removeItem: vi.fn(),
    reorderItems: vi.fn(),
    updateItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
}));

// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const generatePDF = vi.hoisted(() => vi.fn());
const getCachedKeys = vi.hoisted(() => vi.fn());

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF, getCachedKeys } }));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider } from '@/contexts/KeptPdfsContext';
import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const WORDS = copy.row.notSaved;

const pdfRow = (title: string, fileId: string) => ({
  title,
  song_id: `drv:${fileId}`,
  default_key: '',
  format: 'pdf-upload',
  pdf_file_id: fileId,
  owner_id: 'nico',
  available_params: [],
}) as unknown as SongSummary;

// f1 is held on the device; f2 is in the listing only.
const kept = pdfRow('Kept Tune', 'f1');
const missing = pdfRow('Missing Tune', 'f2');

const line = (id: string, title: string, songID: string, position = 0): SetlistItem => ({
  id,
  songTitle: title,
  songID,
  position,
  notes: null,
  rendition: { title, concertKey: '', octaveOffset: 0 },
});

const setlistOf = (...items: SetlistItem[]): Setlist => ({
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'nico',
  shares: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  items,
});

const metadataFor = (song: SongSummary): PdfMetadata => ({
  songTitle: song.title,
  songID: song.song_id,
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  uploaded: true,
});

async function mount(source: DriveListingSource, catalog: SongSummary[], items: SetlistItem[]) {
  liveSetlist.value = setlistOf(...items);
  const mirror = new InMemoryScoreMirror();
  await mirror.putPdf({ fileId: 'f1', blob: new Blob(['%PDF']), lastUsedAt: 1 });
  const onOpenPdfUrl = vi.fn();
  const onSetlistNav = vi.fn();
  const onRegisterSpinHandler = vi.fn();
  const onOpenUploadedPdf = vi.fn<(song: SongSummary) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>>(
    async (song) => ({ pdfUrl: 'blob:uploaded', metadata: metadataFor(song) }),
  );
  render(
    <MirrorProvider mirror={mirror}>
      <KeptPdfsProvider source={source}>
        <SetlistViewer
          setlist={liveSetlist.value as Setlist}
          instrument={piano}
          catalog={catalog}
          driveListed
          providers={undefined}
          onOpenPdfUrl={onOpenPdfUrl}
          onOpenBarstock={vi.fn()}
          onSetlistNav={onSetlistNav}
          onOpenUploadedPdf={onOpenUploadedPdf}
          onRegisterSpinHandler={onRegisterSpinHandler}
          onBack={vi.fn()}
          songViewerOpen={false}
        />
      </KeptPdfsProvider>
    </MirrorProvider>,
  );
  return { onOpenPdfUrl, onSetlistNav, onOpenUploadedPdf, onRegisterSpinHandler };
}

// The row's clickable strip: the element that carries the click handler and the cursor class.
const stripOf = (title: string) => screen.getByText(title).closest('.cursor-pointer, .cursor-default') as HTMLElement;
// The kept PDFs are read after the first render, so the words appear a moment later.
const settled = () => waitFor(() => expect(screen.getByText(WORDS)).toBeTruthy());
// The handler registered last. SetlistViewer registers it in an effect, which can run after the row's words are on
// screen, so a Spin assertion waits for the handler rather than reading it once.
const spinPick = (register: ReturnType<typeof vi.fn>) => register.mock.calls.map(([h]) => h).filter(Boolean).at(-1)();
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('SetlistViewer: a line whose PDF is not saved on this device', () => {
  it('under the kept listing, a line on a PDF with no kept copy says so, is disabled and does not open', async () => {
    const { onOpenUploadedPdf, onOpenPdfUrl } = await mount('kept', [kept, missing], [line('i1', missing.title, 'drv:f2')]);
    await settled();
    const strip = stripOf(missing.title);
    expect(strip.getAttribute('aria-disabled')).toBe('true');
    expect(strip.className).toContain('cursor-default');
    expect(strip.className).not.toContain('cursor-pointer');
    expect(screen.queryByText('Not in your library')).toBeNull();
    fireEvent.click(screen.getByText(missing.title));
    await flush();
    expect(onOpenUploadedPdf).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('a line on a PDF the device holds has no such words and opens', async () => {
    const { onOpenUploadedPdf, onOpenPdfUrl } = await mount('kept', [kept, missing], [line('i1', kept.title, 'drv:f1'), line('i2', missing.title, 'drv:f2', 1)]);
    await settled();
    const strip = stripOf(kept.title);
    expect(within(strip).queryByText(WORDS)).toBeNull();
    expect(strip.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(screen.getByText(kept.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenUploadedPdf).toHaveBeenCalledTimes(1);
    expect(onOpenUploadedPdf).toHaveBeenCalledWith(kept);
  });

  it('a line on a file that is not in the listing at all keeps "Not in your library"', async () => {
    await mount('kept', [kept, missing], [line('i1', 'Gone Tune', 'drv:gone'), line('i2', missing.title, 'drv:f2', 1)]);
    await settled();
    expect(screen.getByText('Not in your library')).toBeTruthy();
    expect(screen.getAllByText(WORDS)).toHaveLength(1);
  });

  it('a stand-in line (the reader\'s own PDF of that title, not saved here) says so, names no stand-in and does not open', async () => {
    const own = pdfRow('Wave', 'f2');
    const { onOpenUploadedPdf } = await mount('kept', [kept, own], [line('i1', 'Wave', 'drv:owners-file')]);
    await settled();
    const strip = stripOf('Wave');
    expect(strip.getAttribute('aria-disabled')).toBe('true');
    expect(within(strip).queryByText(/Your own chart/i)).toBeNull();
    fireEvent.click(screen.getByText('Wave'));
    await flush();
    expect(onOpenUploadedPdf).not.toHaveBeenCalled();
  });

  it('under Drive\'s own list the same line opens, with no such words', async () => {
    const { onOpenUploadedPdf, onOpenPdfUrl } = await mount('drive', [kept, missing], [line('i1', missing.title, 'drv:f2')]);
    await flush();
    expect(screen.queryByText(WORDS)).toBeNull();
    const strip = stripOf(missing.title);
    expect(strip.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(screen.getByText(missing.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenUploadedPdf).toHaveBeenCalledWith(missing);
  });

  it('next from a kept line stops at a line that is not saved', async () => {
    const { onOpenUploadedPdf, onOpenPdfUrl, onSetlistNav } = await mount(
      'kept', [kept, missing], [line('i1', kept.title, 'drv:f1'), line('i2', missing.title, 'drv:f2', 1)],
    );
    await settled();
    fireEvent.click(screen.getByText(kept.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    const nav = onSetlistNav.mock.calls.map(([n]) => n).find((n) => n?.itemId === 'i1');
    nav.onNextSong();
    await flush();
    expect(onOpenUploadedPdf).toHaveBeenCalledTimes(1);
    expect(onOpenPdfUrl).toHaveBeenCalledTimes(1);
    expect(onSetlistNav.mock.calls.some(([n]) => n?.itemId === 'i2')).toBe(false);
  });

  it('Spin leaves out a line that is not saved, and lands on one that is', async () => {
    const { onRegisterSpinHandler } = await mount(
      'kept', [kept, missing], [line('i1', missing.title, 'drv:f2'), line('i2', kept.title, 'drv:f1', 1)],
    );
    await settled();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      await waitFor(() => expect(spinPick(onRegisterSpinHandler)?.songTitle).toBe(kept.title));
    } finally {
      random.mockRestore();
    }
  });

  it('Spin finds nothing when every line is not saved', async () => {
    const { onRegisterSpinHandler } = await mount('kept', [kept, missing], [line('i1', missing.title, 'drv:f2')]);
    await settled();
    await waitFor(() => expect(spinPick(onRegisterSpinHandler)).toBeNull());
  });
});
