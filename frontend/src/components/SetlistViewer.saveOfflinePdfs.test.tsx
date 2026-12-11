// @vitest-environment happy-dom
//
// Save offline on a setlist keeps its uploaded PDFs on the device (Task 14 of the offline-PDFs plan): the
// count and the button take in the PDF lines when the device store is up, a tap saves each PDF through
// onSaveUploadedPdf, the run ends on the device store's own word, a full disk stops the run and says so,
// and the window prefetch never saves a PDF. Harness follows SetlistViewer.titleActions.test.tsx and
// SetlistViewer.notSaved.test.tsx; the Cache API tier follows SetlistViewer.offlineLayoutFallback.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import copy from '@/content/offlinePdfs.json';
import { approxSizeLabel } from './settings/offlineChartsLogic';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], getMembers: vi.fn(async () => []) }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF: vi.fn(), getCachedKeys: vi.fn() } }));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));

// The Cache API tier: every score's signature asked for is held, pinned.
const askedSigs = vi.hoisted(() => new Set<string>());
vi.mock('./pdfCacheStorage', async () => {
  const { pdfCacheRequestKey } = await import('./setlistPrefetch');
  return {
    getCachedPdf: vi.fn(async (sig: string) => {
      askedSigs.add(sig);
      return { blob: new Blob(['%PDF score']), metadata: { songTitle: 'x', songID: null, key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0 }, pinned: true, storedAt: 1 };
    }),
    putCachedPdf: vi.fn().mockResolvedValue(true),
    listCachedPdfKeys: vi.fn(async () => new Set([...askedSigs].map(pdfCacheRequestKey))),
    sweepPdfCache: vi.fn().mockResolvedValue(undefined),
    requestPersistentStorage: vi.fn().mockResolvedValue(false),
  };
});

import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider } from '@/contexts/KeptPdfsContext';
import { SetlistViewer } from './SetlistViewer';
import { sweepPdfCache } from './pdfCacheStorage';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const V = 'v'.repeat(64);
const OLD = 'o'.repeat(64);
const SAVE = 'Save this setlist for offline use';
const OFFLINE_MARKER = 'musicforge-offline-cached:sl-1';

const pdfRow = (title: string, fileId: string, extra: Partial<SongSummary> = {}) => ({
  title, song_id: `drv:${fileId}`, default_key: '', format: 'pdf-upload', pdf_file_id: fileId,
  owner_id: 'nico', available_params: [], chart_sha256: V, ...extra,
}) as unknown as SongSummary;
const collectionSong = (title: string, first: number) => pdfRow(title, 'col1', {
  song_id: `drv:col1#p${first}-${first}`, pdf_pages: { first, last: first }, collection_id: 'col1', collection_title: 'Gig Book',
});
const score = (title: string, id: string) => ({
  title, song_id: id, default_key: 'c', format: 'standard', core_modified: '2026-08-01T00:00:00Z', available_params: [],
}) as unknown as SongSummary;

const line = (song: SongSummary, position: number): SetlistItem => ({
  id: `i-${position}`, songTitle: song.title, songID: song.song_id ?? undefined, position, notes: null,
  rendition: { title: song.title, concertKey: '', octaveOffset: 0 },
} as SetlistItem);

const setlistOf = (songs: SongSummary[]): Setlist => ({
  id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', shares: [], createdAt: new Date(), updatedAt: new Date(),
  items: songs.map(line),
});

/** Byte sizes of the PDFs the spy keeps, by file id. */
const SIZES: Record<string, number> = { col1: 3000, f9: 5000 };
const sizeOf = (fileId: string) => SIZES[fileId] ?? 1000;

type Outcome = 'saved' | 'quota' | 'failed';

/** onSaveUploadedPdf as App passes it, writing a saved copy into the mirror the way saveUploadedPdf does. */
function saverInto(mirror: InMemoryScoreMirror, answers: Outcome[] = []) {
  return vi.fn(async (song: SongSummary): Promise<Outcome> => {
    const answer = answers.shift() ?? 'saved';
    if (answer !== 'saved') return answer;
    const fileId = song.pdf_file_id as string;
    const bytes = sizeOf(fileId);
    await mirror.putPdf({
      fileId, version: song.chart_sha256, blob: new Blob(['x'.repeat(bytes)]), bytes, lastUsedAt: 1, pinnedAt: 2,
      title: song.collection_title ?? song.title,
    });
    return 'saved';
  });
}

function mount(songs: SongSummary[], mirror: InMemoryScoreMirror | null, onSaveUploadedPdf?: ReturnType<typeof saverInto>) {
  liveSetlist.value = setlistOf(songs);
  return render(
    <MirrorProvider mirror={mirror}>
      <KeptPdfsProvider source="drive">
        <SetlistViewer
          setlist={liveSetlist.value as Setlist}
          instrument={piano}
          catalog={songs}
          driveListed
          providers={undefined}
          onOpenPdfUrl={vi.fn()}
          onOpenBarstock={vi.fn()}
          onSetlistNav={vi.fn()}
          onOpenUploadedPdf={vi.fn()}
          onSaveUploadedPdf={onSaveUploadedPdf}
          onBack={vi.fn()}
          songViewerOpen={false}
        />
      </KeptPdfsProvider>
    </MirrorProvider>,
  );
}

const saveButton = () => screen.getByRole('button', { name: SAVE }) as HTMLButtonElement;
const tap = () => act(async () => { fireEvent.click(saveButton()); });
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

const originalWidth = window.innerWidth;
function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => {
  askedSigs.clear();
  localStorage.clear();
  setWidth(1280);
  vi.stubGlobal('alert', vi.fn());
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  setWidth(originalWidth);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const nine = Array.from({ length: 9 }, (_, i) => pdfRow(`Tune ${i + 1}`, `f${i + 1}`));

describe('SetlistViewer: Save offline keeps a setlist\'s uploaded PDFs', () => {
  it('an all-PDF setlist enables Save offline with a mirror', async () => {
    const mirror = new InMemoryScoreMirror();
    mount([pdfRow('Alpha', 'f1'), pdfRow('Beta', 'f2')], mirror, saverInto(mirror));
    await flush();
    expect(saveButton().disabled).toBe(false);
  });

  it('keeps it disabled with MirrorProvider mirror={null}', async () => {
    const onSave = saverInto(new InMemoryScoreMirror());
    mount([pdfRow('Alpha', 'f1'), pdfRow('Beta', 'f2')], null, onSave);
    await flush();
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByText(/PDFs kept for this setlist/)).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('two scores and two songs of one collection end at "Saved offline (4)"', async () => {
    const mirror = new InMemoryScoreMirror();
    const onSave = saverInto(mirror);
    const first = collectionSong('First Song', 1);
    const second = collectionSong('Second Song', 2);
    mount([score('Blue', 'blue'), first, score('Green', 'green'), second], mirror, onSave);
    await flush();
    await tap();
    await waitFor(() => expect(screen.getByText('Saved offline (4)')).toBeTruthy());
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenCalledWith(first);
    expect(onSave).toHaveBeenCalledWith(second);
    expect(sweepPdfCache).toHaveBeenCalledTimes(1);
  });

  it('the size line reads "PDFs kept for this setlist: about …" once, counting the collection once', async () => {
    const mirror = new InMemoryScoreMirror();
    mount([collectionSong('First Song', 1), collectionSong('Second Song', 2), pdfRow('Solo', 'f9')], mirror, saverInto(mirror));
    await flush();
    expect(screen.queryByText(/PDFs kept for this setlist/)).toBeNull();
    await tap();
    await waitFor(() => expect(screen.getByText('Saved offline (3)')).toBeTruthy());
    const words = copy.setlist.keptSize.replace('{size}', approxSizeLabel(SIZES.col1 + SIZES.f9));
    await waitFor(() => expect(screen.getAllByText(words)).toHaveLength(1));
  });

  it('a saved copy of an older version shows "Save 1 missing"', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', version: OLD, blob: new Blob(['%PDF old']), bytes: 8, lastUsedAt: 1, pinnedAt: 2 });
    await mirror.putPdf({ fileId: 'f2', version: V, blob: new Blob(['%PDF new']), bytes: 8, lastUsedAt: 1, pinnedAt: 2 });
    localStorage.setItem(OFFLINE_MARKER, '1');
    mount([pdfRow('Alpha', 'f1'), pdfRow('Beta', 'f2')], mirror, saverInto(mirror));
    await waitFor(() => expect(screen.getByText('Save 1 missing')).toBeTruthy());
  });

  it('\'quota\' on the first batch: no later batch starts, the out-of-space line shows, the status is partial and names the missing songs', async () => {
    const mirror = new InMemoryScoreMirror();
    const onSave = saverInto(mirror, ['quota']);
    mount(nine, mirror, onSave);
    await flush();
    await tap();
    await waitFor(() => expect(screen.getByText('Save 6 missing')).toBeTruthy());
    expect(onSave).toHaveBeenCalledTimes(4);
    expect(screen.getByText(copy.setlist.outOfSpace).getAttribute('role')).toBe('status');
    expect(screen.getByText('3/9 cached — missing: Tune 1, Tune 5, Tune 6 +3 more')).toBeTruthy();
    expect(sweepPdfCache).toHaveBeenCalledTimes(1);
  });

  it('a second tap clears the out-of-space line and tries only the missing ones', async () => {
    const mirror = new InMemoryScoreMirror();
    const onSave = saverInto(mirror, ['quota']);
    mount(nine, mirror, onSave);
    await flush();
    await tap();
    await waitFor(() => expect(screen.getByText('Save 6 missing')).toBeTruthy());
    expect(screen.getByText(copy.setlist.outOfSpace)).toBeTruthy();
    onSave.mockClear();
    await tap();
    await waitFor(() => expect(screen.getByText('Saved offline (9)')).toBeTruthy());
    expect(screen.queryByText(copy.setlist.outOfSpace)).toBeNull();
    expect(onSave.mock.calls.map(([song]) => song.title)).toEqual(['Tune 1', 'Tune 5', 'Tune 6', 'Tune 7', 'Tune 8', 'Tune 9']);
  });

  it('the window prefetch never calls onSaveUploadedPdf', async () => {
    const mirror = new InMemoryScoreMirror();
    const onSave = saverInto(mirror);
    mount([pdfRow('Alpha', 'f1'), pdfRow('Beta', 'f2'), score('Blue', 'blue')], mirror, onSave);
    await flush();
    await flush();
    // The prefetch did run: it asked the Cache API for the score row's signature.
    expect(askedSigs.size).toBeGreaterThan(0);
    expect(onSave).not.toHaveBeenCalled();
  });

  // A catalog row with no Drive file id is not held as a PDF (chartHolding), so it never routes to `pdf`:
  // it is not counted and never handed to onSaveUploadedPdf. (Were it counted, its entry has key '' and
  // no `pdf`, which summarizeOfflineCache calls a miss.)
  it('a PDF row that names no Drive file is not counted and is not handed to onSaveUploadedPdf', async () => {
    const mirror = new InMemoryScoreMirror();
    const onSave = saverInto(mirror);
    const noFile = pdfRow('Nowhere', 'nf', { pdf_file_id: null });
    mount([pdfRow('Alpha', 'f1'), noFile], mirror, onSave);
    await flush();
    await tap();
    await waitFor(() => expect(screen.getByText('Saved offline (1)')).toBeTruthy());
    expect(onSave.mock.calls.map(([song]) => song.title)).toEqual(['Alpha']);
  });

  it('a kept-PDFs read that fails at the end of a run counts the PDFs as missing and still ends with the status', async () => {
    const mirror = new InMemoryScoreMirror();
    // The last list read (at mount) holds a saved copy of the row's version: a failed read must not claim it.
    await mirror.putPdf({ fileId: 'f1', version: V, blob: new Blob(['%PDF']), bytes: 4, lastUsedAt: 1, pinnedAt: 2 });
    const onSave = saverInto(mirror);
    mount([pdfRow('Alpha', 'f1')], mirror, onSave);
    await flush();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mirror.listPdfHeads = async () => { throw new Error('idb down'); };
    await tap();
    await waitFor(() => expect(screen.getByText('Save 1 missing')).toBeTruthy());
    expect(screen.queryByText('Saved offline (1)')).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('a catalog-only setlist\'s status check never reads the kept PDFs', async () => {
    const mirror = new InMemoryScoreMirror();
    const list = vi.spyOn(mirror, 'listPdfHeads');
    localStorage.setItem(OFFLINE_MARKER, '1');
    mount([score('Blue', 'blue'), score('Green', 'green')], mirror, saverInto(mirror));
    await waitFor(() => expect(screen.getByText('Saved offline (2)')).toBeTruthy());
    await tap();
    await flush();
    // The one read is the provider's own, at mount.
    expect(list).toHaveBeenCalledTimes(1);
  });
});
