// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// useSongViewer.ts pulls in '@/services/api', which imports the real Firebase
// `auth` — un-mocked that throws auth/invalid-api-key in this env (memory
// ci-frontend-firebase-env-trap). Not exercised by this pure-function test.
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/services/api', () => ({ api: { generatePDF: vi.fn() } }));
// The connected store, set per test (null: storage not connected). `mutate`
// runs its fn on the store and counts a version bump on success only, as the
// real StorageContext's does (the bump is what re-lists the shelf).
const storage = vi.hoisted(() => ({ store: null as unknown, bumps: 0 }));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({
    store: storage.store,
    mutate: async <T,>(fn: (s: unknown) => Promise<T>): Promise<T> => {
      if (!storage.store) throw new Error('Storage is not connected');
      const out = await fn(storage.store);
      storage.bumps += 1;
      return out;
    },
  }),
}));
// SubtleCrypto in jsdom rejects a Blob's buffer on the laptop; the hash is not under test.
const H = vi.hoisted(() => 'h'.repeat(64));
vi.mock('@/utils/bundleHash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/bundleHash')>()),
  sha256HexOfBlob: async () => H,
}));

import { createElement, type ReactNode } from 'react';
import { renderHook, act } from '@testing-library/react';
import { openUploadedPdfAction, useSongViewer } from './useSongViewer';
import { InMemoryChartStore } from '@/storage/chartStore';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { DriveError } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import copy from '@/content/offlinePdfs.json';

beforeEach(() => {
  storage.store = null;
  storage.bumps = 0;
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:abc') });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openUploadedPdfAction', () => {
  it('builds an OPEN_PDF action with uploaded metadata and an object URL', async () => {
    const getPdfBlob = vi.fn(async () => ({ blob: new Blob(['%PDF']), lastSaved: false }));
    const song = { title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1' } as never;
    const action = await openUploadedPdfAction(song, getPdfBlob, { from: 'catalog', catalogIndex: 3 }, 3, 10);
    expect(getPdfBlob).toHaveBeenCalledWith('f1');
    expect(action).toMatchObject({
      type: 'OPEN_PDF', pdfUrl: 'blob:abc', concertKey: 'c', catalogIndex: 3, catalogTotal: 10,
      metadata: { songTitle: 'Blue Bossa', songID: 'drv:f1', key: 'c', defaultKey: 'c', uploaded: true, cached: true, generationTimeMs: 0 },
    });
  });

  it('an entry of a PDF with many songs opens that PDF with its page range on the metadata', async () => {
    const getPdfBlob = vi.fn(async () => ({ blob: new Blob(['%PDF']), lastSaved: false }));
    const song = {
      title: 'Second Song', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'col1', song_id: 'drv:col1#p7-12',
      pdf_pages: { first: 7, last: 12 }, collection_id: 'col1', collection_entry_id: 'e2',
    } as never;
    const action = await openUploadedPdfAction(song, getPdfBlob, { from: 'catalog', catalogIndex: 0 });
    expect(getPdfBlob).toHaveBeenCalledWith('col1');
    expect(action.metadata.pageRange).toEqual({ first: 7, last: 12 });
    // Edit details and Delete find the song by these, never by its song id alone.
    expect(action.metadata).toMatchObject({ collectionId: 'col1', collectionEntryId: 'e2' });
  });

  it('a plain uploaded PDF opens with no page range', async () => {
    const getPdfBlob = vi.fn(async () => ({ blob: new Blob(['%PDF']), lastSaved: false }));
    const song = { title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1' } as never;
    const action = await openUploadedPdfAction(song, getPdfBlob, { from: 'catalog', catalogIndex: 0 });
    expect(action.metadata).not.toHaveProperty('pageRange');
    expect(action.metadata).not.toHaveProperty('collectionId');
    expect(action.metadata).not.toHaveProperty('collectionEntryId');
  });

  // Regression coverage for a real bug: every call site originally passed
  // `s.getPdfBlob` (the bare method reference) into this builder. That works
  // against a hand-written test fake (a plain function has no `this`), but
  // `InMemoryChartStore.getPdfBlob` — like the real Drive-backed store — reads
  // `this.blobs`, so calling it detached from its instance throws
  // `TypeError: Cannot read properties of undefined (reading 'blobs')`. Using
  // the real class here (not a fake) is what makes these two tests catch it.
  it('rejects when getPdfBlob is passed detached from its store (this.blobs is undefined)', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa', new Blob(['%PDF']));
    const song = { title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: chart.id, song_id: `drv:${chart.id}` } as never;

    const detached = store.getPdfBlob;
    await expect(openUploadedPdfAction(song, (id) => detached(id).then((blob) => ({ blob, lastSaved: false })), { from: 'catalog', catalogIndex: 0 }))
      .rejects.toThrow();
  });

  it('resolves when getPdfBlob is called through a closure over its store (the pattern every call site uses)', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.uploadPdf('Blue Bossa', new Blob(['%PDF']));
    const song = { title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: chart.id, song_id: `drv:${chart.id}` } as never;

    const action = await openUploadedPdfAction(song, (id) => store.getPdfBlob(id).then((blob) => ({ blob, lastSaved: false })), { from: 'catalog', catalogIndex: 0 });
    expect(action).toMatchObject({ type: 'OPEN_PDF', metadata: { uploaded: true, songTitle: 'Blue Bossa' } });
  });

  it('sets metadata.shownAsLastSaved only when the reader said lastSaved', async () => {
    const song = { title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1' } as never;
    const last = await openUploadedPdfAction(song, async () => ({ blob: new Blob(['%PDF']), lastSaved: true }), { from: 'catalog', catalogIndex: 0 });
    expect(last.metadata.shownAsLastSaved).toBe(true);
    const current = await openUploadedPdfAction(song, async () => ({ blob: new Blob(['%PDF']), lastSaved: false }), { from: 'catalog', catalogIndex: 0 });
    expect(current.metadata).not.toHaveProperty('shownAsLastSaved');
  });
});

describe('useSongViewer: an uploaded PDF opens from the kept copy when Drive cannot be reached (Decision 9)', () => {
  const V = 'v'.repeat(64);
  const song = {
    title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1', chart_sha256: V,
  } as unknown as SongSummary;

  function render(mirror: InMemoryScoreMirror | null) {
    const onOpenError = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(MirrorProvider, { mirror, children });
    const hook = renderHook(() => useSongViewer({
      instrument: { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' },
      catalog: [song],
      navigate: vi.fn() as never,
      location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
      addHistoryEntry: vi.fn(),
      getPreferredKey: () => '',
      setPreferredKey: vi.fn().mockResolvedValue(undefined),
      updateSetlistItem: vi.fn().mockResolvedValue(undefined),
      buildMetadata: vi.fn() as never,
      onOpenError,
    }), { wrapper });
    return { hook, onOpenError };
  }

  async function heldMirror() {
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', version: V, blob: new Blob(['%PDF kept']), lastUsedAt: 1 });
    return mirror;
  }

  it('Browse opens the viewer from the copy when Drive is unreachable', async () => {
    storage.store = { getPdfBlob: vi.fn(async () => { throw new DriveError('network', 'offline'); }) };
    const { hook } = render(await heldMirror());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let opened: boolean | undefined;
    await act(async () => { opened = await hook.result.current.openBrowseSong(song); });
    expect(opened).toBe(true);
    expect(hook.result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { uploaded: true, songTitle: 'Blue Bossa' } });
  });

  it('readUploadedPdf with storage disconnected resolves from the copy', async () => {
    const { hook, onOpenError } = render(await heldMirror());
    const out = await hook.result.current.readUploadedPdf(song);
    expect(out).toMatchObject({ pdfUrl: 'blob:abc', metadata: { uploaded: true } });
    expect(onOpenError).not.toHaveBeenCalled();
  });

  it('readUploadedPdf with neither storage nor a copy rejects with today\'s text', async () => {
    const { hook, onOpenError } = render(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(hook.result.current.readUploadedPdf(song)).rejects.toThrow('Connect your storage to open this chart.');
    expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
  });

  it('readUploadedPdf with neither storage nor a copy, offline, rejects with the not-saved text', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { hook, onOpenError } = render(new InMemoryScoreMirror());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(hook.result.current.readUploadedPdf(song)).rejects.toThrow(copy.viewer.notSaved);
    expect(onOpenError).toHaveBeenCalledWith(copy.viewer.notSaved);
  });

  it('readUploadedPdf with render on device off (no mirror), offline, keeps the connect sentence', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { hook, onOpenError } = render(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(hook.result.current.readUploadedPdf(song)).rejects.toThrow('Connect your storage to open this chart.');
    expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
  });

  it('catalog next onto a PDF that cannot be read reports it and ends the transition', async () => {
    const other = { ...song, title: 'Cherokee', pdf_file_id: 'f2', song_id: 'drv:f2' } as SongSummary;
    const onOpenError = vi.fn();
    const mirror = await heldMirror();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(MirrorProvider, { mirror, children });
    const hook = renderHook(() => useSongViewer({
      instrument: { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' },
      catalog: [song, other],
      navigate: vi.fn() as never,
      location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
      addHistoryEntry: vi.fn(),
      getPreferredKey: () => '',
      setPreferredKey: vi.fn().mockResolvedValue(undefined),
      updateSetlistItem: vi.fn().mockResolvedValue(undefined),
      buildMetadata: vi.fn() as never,
      onOpenError,
    }), { wrapper });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await hook.result.current.openFromCatalog(0); });
    expect(hook.result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songTitle: 'Blue Bossa' } });

    await act(async () => { hook.result.current.navigation!.onNextSong(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
    expect(hook.result.current.isTransitioning).toBe(false);
    expect(hook.result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songTitle: 'Blue Bossa' } });
  });

  it('a failed open from the catalog calls onOpenError with the text', async () => {
    const { hook, onOpenError } = render(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => { await hook.result.current.openFromCatalog(0); });
    expect(onOpenError).toHaveBeenCalledWith('Connect your storage to open this chart.');
    expect(hook.result.current.viewer).toBeNull();
  });
});

describe('useSongViewer: saveUploadedPdfOffline (Save offline on a setlist)', () => {
  const V = 'v'.repeat(64);
  const songOf = (title: string, extra: Partial<SongSummary> = {}) => ({
    title, default_key: 'c', format: 'pdf-upload', pdf_file_id: 'col1', song_id: `drv:col1#${title}`, chart_sha256: V, ...extra,
  }) as unknown as SongSummary;

  function render(mirror: InMemoryScoreMirror | null) {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(MirrorProvider, { mirror, children });
    return renderHook(() => useSongViewer({
      instrument: { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' },
      catalog: [],
      navigate: vi.fn() as never,
      location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
      addHistoryEntry: vi.fn(),
      getPreferredKey: () => '',
      setPreferredKey: vi.fn().mockResolvedValue(undefined),
      updateSetlistItem: vi.fn().mockResolvedValue(undefined),
      buildMetadata: vi.fn() as never,
      onOpenError: vi.fn(),
    }), { wrapper });
  }

  it('saveUploadedPdfOffline for two songs of one PDF at once reads Drive once', async () => {
    const getPdfBlob = vi.fn(async () => new Blob(['%PDF book']));
    storage.store = { getPdfBlob };
    const mirror = new InMemoryScoreMirror();
    const hook = render(mirror);
    let outcomes: string[] = [];
    await act(async () => {
      outcomes = await Promise.all([
        hook.result.current.saveUploadedPdfOffline(songOf('First Song')),
        hook.result.current.saveUploadedPdfOffline(songOf('Second Song')),
      ]);
    });
    expect(outcomes).toEqual(['saved', 'saved']);
    expect(getPdfBlob).toHaveBeenCalledTimes(1);
    expect(getPdfBlob).toHaveBeenCalledWith('col1');
    const heads = await mirror.listPdfHeads();
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatchObject({ fileId: 'col1', version: V });
    expect(heads[0].pinnedAt).toBeDefined();
  });

  it('a PDF opened online is kept under its title, a collection song\'s under the PDF\'s', async () => {
    storage.store = { getPdfBlob: vi.fn(async () => new Blob(['%PDF book'])) };
    const mirror = new InMemoryScoreMirror();
    const hook = render(mirror);
    await act(async () => {
      await hook.result.current.readUploadedPdf(songOf('Second Song', { collection_id: 'col1', collection_title: 'Real Book Vol 1' }));
      await hook.result.current.readUploadedPdf(songOf('Solo', { pdf_file_id: 'f9', song_id: 'drv:f9' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect((await mirror.getPdf('col1'))?.title).toBe('Real Book Vol 1');
    expect((await mirror.getPdf('f9'))?.title).toBe('Solo');
    expect((await mirror.getPdf('f9'))?.pinnedAt).toBeUndefined();
  });

  it('saved offline, then opened with no store: each song opens from the copy kept', async () => {
    const blobs: Record<string, Blob> = { col1: new Blob(['%PDF book']), f9: new Blob(['%PDF solo']) };
    const getPdfBlob = vi.fn(async (id: string) => blobs[id]);
    storage.store = { getPdfBlob };
    const mirror = new InMemoryScoreMirror();
    const hook = render(mirror);
    const first = songOf('First Song', { collection_id: 'col1', collection_title: 'Gig Book' });
    const second = songOf('Second Song', { collection_id: 'col1', collection_title: 'Gig Book' });
    const solo = songOf('Solo', { pdf_file_id: 'f9', song_id: 'drv:f9' });
    let outcomes: string[] = [];
    await act(async () => {
      outcomes = await Promise.all([first, second, solo].map((s) => hook.result.current.saveUploadedPdfOffline(s)));
    });
    expect(outcomes).toEqual(['saved', 'saved', 'saved']);

    storage.store = null;
    hook.rerender();
    const seen = vi.mocked(URL.createObjectURL);
    seen.mockClear();
    for (const s of [first, second, solo]) {
      await act(async () => { await hook.result.current.readUploadedPdf(s); });
    }
    const opened = seen.mock.calls.map(([b]) => b);
    expect(opened).toHaveLength(3);
    // The in-memory mirror holds the very Blob Drive answered with.
    expect(opened[0]).toBe(blobs.col1);
    expect(opened[1]).toBe(blobs.col1);
    expect(opened[2]).toBe(blobs.f9);
    expect(getPdfBlob).toHaveBeenCalledTimes(2);
  });

  it('a collection song is saved under the PDF\'s title', async () => {
    storage.store = { getPdfBlob: vi.fn(async () => new Blob(['%PDF book'])) };
    const mirror = new InMemoryScoreMirror();
    const hook = render(mirror);
    await act(async () => {
      await hook.result.current.saveUploadedPdfOffline(songOf('Second Song', { collection_id: 'col1', collection_title: 'Real Book Vol 1' }));
    });
    const heads = await mirror.listPdfHeads();
    expect(heads[0]?.title).toBe('Real Book Vol 1');
  });
});

describe('useSongViewer: an older PDF with no hash gets one on its first open, and the shelf re-lists once (Decision 7)', () => {
  const song = {
    title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1',
  } as unknown as SongSummary;

  function render() {
    const wrapper = ({ children }: { children: ReactNode }) => createElement(MirrorProvider, { mirror: null, children });
    return renderHook(() => useSongViewer({
      instrument: { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' },
      catalog: [song],
      navigate: vi.fn() as never,
      location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
      addHistoryEntry: vi.fn(),
      getPreferredKey: () => '',
      setPreferredKey: vi.fn().mockResolvedValue(undefined),
      updateSetlistItem: vi.fn().mockResolvedValue(undefined),
      buildMetadata: vi.fn() as never,
      onOpenError: vi.fn(),
    }), { wrapper });
  }

  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  it('records the hash once and bumps the storage version once; a second open does neither', async () => {
    const setChartIdentity = vi.fn(async () => {});
    storage.store = { getPdfBlob: vi.fn(async () => new Blob(['%PDF'])), setChartIdentity };
    const hook = render();

    await act(async () => { await hook.result.current.readUploadedPdf(song); });
    await settle();
    expect(setChartIdentity).toHaveBeenCalledTimes(1);
    expect(setChartIdentity).toHaveBeenCalledWith('f1', { sha256: H });
    expect(storage.bumps).toBe(1);

    await act(async () => { await hook.result.current.readUploadedPdf(song); });
    await settle();
    expect(setChartIdentity).toHaveBeenCalledTimes(1);
    expect(storage.bumps).toBe(1);
  });

  it('a failed backfill is caught, warns with the file id, and does not re-list', async () => {
    const setChartIdentity = vi.fn(async () => { throw new Error('Drive 500'); });
    storage.store = { getPdfBlob: vi.fn(async () => new Blob(['%PDF'])), setChartIdentity };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const hook = render();

    await act(async () => { await hook.result.current.readUploadedPdf(song); });
    await settle();
    expect(setChartIdentity).toHaveBeenCalledTimes(1);
    expect(storage.bumps).toBe(0);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('f1') && !String(c[0]).includes('Blue Bossa'))).toBe(true);
  });
});

// The address after a rename (routes/renameAddressLogic.ts): App moves the address; the hook's half is that taking the
// new title is not an open. No play-history row, no navigation of its own, no second read of the PDF.
describe('useSongViewer: applyPdfDetails renames the open PDF without opening it again', () => {
  const song = { title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1' } as unknown as SongSummary;

  it('adds no play-history row, navigates nowhere and reads no bytes', async () => {
    const getPdfBlob = vi.fn(async () => new Blob(['%PDF']));
    storage.store = { getPdfBlob, setChartIdentity: vi.fn(async () => {}) };
    const navigate = vi.fn();
    const addHistoryEntry = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => createElement(MirrorProvider, { mirror: null, children });
    const hook = renderHook(() => useSongViewer({
      instrument: { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' },
      catalog: [song],
      navigate: navigate as never,
      location: { pathname: '/browse', search: '', hash: '', state: null, key: 'k' } as never,
      addHistoryEntry,
      getPreferredKey: () => '',
      setPreferredKey: vi.fn().mockResolvedValue(undefined),
      updateSetlistItem: vi.fn().mockResolvedValue(undefined),
      buildMetadata: vi.fn() as never,
      onOpenError: vi.fn(),
    }), { wrapper });

    await act(async () => { await hook.result.current.openBrowseSong(song); });
    expect(hook.result.current.viewer).toMatchObject({ kind: 'pdf', metadata: { songTitle: 'Blue Bossa' } });
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
    const navigations = navigate.mock.calls.length;
    const reads = getPdfBlob.mock.calls.length;
    const pdfUrl = (hook.result.current.viewer as { pdfUrl: string }).pdfUrl;

    await act(async () => { hook.result.current.applyPdfDetails('drv:f1', 'Tide', 'g'); });
    expect(hook.result.current.viewer).toMatchObject({ kind: 'pdf', pdfUrl, metadata: { songTitle: 'Tide', key: 'g' } });
    expect(addHistoryEntry).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledTimes(navigations);
    expect(getPdfBlob).toHaveBeenCalledTimes(reads);
  });
});
