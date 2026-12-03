// @vitest-environment happy-dom
//
// Bundle redesign, Task 7: the viewer's Export keeps the plain JSON for a
// catalog-only setlist and goes through buildSetlistBundle when the setlist
// holds Drive charts. With no claimed publisher (Task 11) that path stops at
// the "claim a publisher" message; with one it downloads the zip. Harness follows
// SetlistViewer.uploadedPdfGuard.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import { InMemoryChartStore } from '@/storage/chartStore';
import { createDriveClient } from '@/storage/driveClient';
import { createDriveChartStore } from '@/storage/driveChartStore';
import { EXPORT_CONNECTION_LOST_MESSAGE } from '@/utils/bundleExport';
import { mergeCatalog } from '@/storage/catalogMergeLogic';

const h = vi.hoisted(() => ({
  setlist: null as unknown,
  storage: null as { store: unknown; mutate: ReturnType<typeof vi.fn> } | null,
  downloadSetlist: vi.fn(),
  downloadBlob: vi.fn(),
  startExportRun: vi.fn(),
  navigate: vi.fn(),
  publisher: { publisher: null as { slug: string; displayName?: string } | null, loading: false, error: null as string | null },
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: h.setlist, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/contexts/StorageContext', () => ({ useOptionalStorage: () => h.storage }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ ...h.publisher, claim: vi.fn() }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => h.navigate }));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF: vi.fn(), getCachedKeys: vi.fn() } }));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));
vi.mock('@/utils/setlistInterchange', async (orig) => ({
  ...(await orig<typeof import('@/utils/setlistInterchange')>()),
  downloadSetlist: h.downloadSetlist,
  downloadBlob: h.downloadBlob,
}));
// The real export runs, with a spy on each start (#1043).
vi.mock('./setlistExportRuns', async (orig) => {
  const real = await orig<typeof import('./setlistExportRuns')>();
  return {
    ...real,
    startExportRun: (id: string) => {
      h.startExportRun(id);
      return real.startExportRun(id);
    },
  };
});

import { SetlistViewer } from './SetlistViewer';
import { resetExportRunsForTest } from './setlistExportRuns';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

function makeSetlist(songID: string): Setlist {
  return {
    id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
    items: [{ id: 'item-1', songTitle: 'Blue', songID, position: 0, notes: null, rendition: { title: 'Blue', concertKey: 'c', octaveOffset: 0 } }],
  } as Setlist;
}

// StorageContext's shape for these tests: `mutate` runs the callback against
// the store, as the real one does before bumping the list version.
function storageFor(store: InMemoryChartStore | null) {
  return { store, mutate: vi.fn(async (fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(store as InMemoryChartStore)) };
}

function viewerElement({ catalog = [] as SongSummary[], driveListed, reconnectNeeded, noDriveGrant }: { catalog?: SongSummary[]; driveListed?: boolean; reconnectNeeded?: boolean; noDriveGrant?: boolean } = {}) {
  return (
    <SetlistViewer
      setlist={h.setlist as Setlist}
      instrument={piano}
      catalog={catalog}
      driveListed={driveListed}
      reconnectNeeded={reconnectNeeded}
      noDriveGrant={noDriveGrant}
      providers={undefined}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
}

function renderViewer({ click = true, ...props }: { click?: boolean; catalog?: SongSummary[]; driveListed?: boolean; reconnectNeeded?: boolean; noDriveGrant?: boolean } = {}) {
  const view = render(viewerElement(props));
  if (click) fireEvent.click(screen.getByRole('button', { name: /export/i }));
  return view;
}

beforeEach(() => {
  vi.stubGlobal('alert', vi.fn());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  // A run still settling must not hold Export in the next test.
  resetExportRunsForTest();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  h.startExportRun.mockReset();
  h.downloadSetlist.mockReset();
  h.downloadBlob.mockReset();
  h.navigate.mockReset();
  h.publisher = { publisher: null, loading: false, error: null };
});

describe('SetlistViewer Export — bundles', () => {
  it('a catalog-only setlist downloads the plain JSON as before', async () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    renderViewer();

    expect(h.downloadSetlist).toHaveBeenCalledWith(h.setlist, undefined, undefined, []);
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('a setlist holding a Drive chart asks for a publisher name until one is claimed', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    renderViewer();

    expect(await screen.findByText('Claim a publisher name in Settings before exporting charts.')).toBeTruthy();
    expect(h.downloadSetlist).not.toHaveBeenCalled();
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('a setlist whose only special row names a chart nobody holds downloads a bundle zip, with no Drive or publisher', async () => {
    h.setlist = {
      id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
      items: [{ id: 'item-1', songTitle: 'Ghost', chartId: 'eric/ghost', position: 0, notes: null, rendition: { title: 'Ghost', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    h.storage = storageFor(null);
    renderViewer();

    await vi.waitFor(() => expect(h.downloadBlob).toHaveBeenCalled());
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(fileName).toBe('friday-gig.musicforge.zip');
    expect(blob.type).toBe('application/zip');
    expect(h.downloadSetlist).not.toHaveBeenCalled();
  });

  // #1043: nothing was ever going to be read, so nothing says "Preparing".
  it('with no publisher name, a setlist holding one of my Drive charts is refused at once: no status line, no run', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    renderViewer({ catalog: mergeCatalog([], await store.listCharts(), 'nico') });

    // No await since the press: the message is there within the tick.
    expect(screen.getByText('Claim a publisher name in Settings before exporting charts.')).toBeTruthy();
    expect(document.querySelector('[data-export-status]')).toBeNull();
    expect(h.startExportRun).not.toHaveBeenCalled();

    // And nothing starts later either.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.querySelector('[data-export-status]')).toBeNull();
    expect(h.startExportRun).not.toHaveBeenCalled();
    expect(h.downloadBlob).not.toHaveBeenCalled();
    expect(h.downloadSetlist).not.toHaveBeenCalled();
  });

  // The early refusal reads the shelf, the last Drive listing. A chart deleted
  // in Drive since then would be refused on every press, so the refusal asks
  // for a fresh listing: nothing is read or written on the way.
  it('a refusal for no publisher name asks for a fresh Drive listing, so a stale shelf corrects itself and the next press exports', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    const staleShelf = mergeCatalog([], await store.listCharts(), 'nico');
    await store.deleteChart(chart.id);
    const reads = [vi.spyOn(store, 'getChartText'), vi.spyOn(store, 'getPdfBlob'), vi.spyOn(store, 'setChartIdentity')];
    const view = renderViewer({ catalog: staleShelf });

    // The toast is there within the tick; it does not wait for the listing.
    expect(screen.getByText('Claim a publisher name in Settings before exporting charts.')).toBeTruthy();
    expect(h.startExportRun).not.toHaveBeenCalled();
    // `mutate` is what re-lists (useCatalog lists again on its version bump).
    await waitFor(() => expect(h.storage!.mutate).toHaveBeenCalledTimes(1));
    for (const spy of reads) expect(spy).not.toHaveBeenCalled();

    // The fresh listing arrives: the chart is gone, so no name is needed.
    view.rerender(viewerElement({ catalog: mergeCatalog([], await store.listCharts(), 'nico') }));
    fireEvent.click(screen.getByRole('button', { name: /export/i }));

    await vi.waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    expect(h.startExportRun).toHaveBeenCalledTimes(1);
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe('application/json');
    expect(fileName).toMatch(/\.musicforge\.json$/);
  });

  it('a refusal for no publisher name still shows when the fresh listing cannot be asked for', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    h.storage.mutate.mockRejectedValue(new Error('Storage is not connected'));
    renderViewer({ catalog: mergeCatalog([], await store.listCharts(), 'nico') });

    expect(screen.getByText('Claim a publisher name in Settings before exporting charts.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText('Claim a publisher name in Settings before exporting charts.')).toBeTruthy();
    expect(h.startExportRun).not.toHaveBeenCalled();
  });

  it('a held Drive chart on the shelf with no Drive connected says to connect it, not to claim a name', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(null);
    renderViewer({ catalog: mergeCatalog([], await store.listCharts(), 'nico') });

    expect(await screen.findByText('Connect Google Drive in Settings to export charts.')).toBeTruthy();
    expect(screen.queryByText('Claim a publisher name in Settings before exporting charts.')).toBeNull();
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('a held Drive chart on the shelf whose publisher read failed says so, not "claim one"', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    h.publisher = { publisher: null, loading: false, error: "Couldn't load your publisher name." };
    renderViewer({ catalog: mergeCatalog([], await store.listCharts(), 'nico') });

    expect(screen.getByText("Couldn't load your publisher name.")).toBeTruthy();
    expect(screen.queryByText('Claim a publisher name in Settings before exporting charts.')).toBeNull();
    expect(h.startExportRun).not.toHaveBeenCalled();
    expect(h.storage.mutate).not.toHaveBeenCalled();
  });

  it('with no publisher name, a setlist with only a missing-chart row and a Drive file I do not hold still downloads', async () => {
    const store = new InMemoryChartStore();
    await store.saveBarstockChart('Other', 'Title: Other\n| C |');
    h.setlist = {
      id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
      items: [
        { id: 'item-1', songTitle: 'Ghost', chartId: 'eric/ghost', position: 0, notes: null, rendition: { title: 'Ghost', concertKey: 'c', octaveOffset: 0 } },
        { id: 'item-2', songTitle: 'Gone', songID: 'drv:gone', position: 1, notes: null, rendition: { title: 'Gone', concertKey: 'c', octaveOffset: 0 } },
      ],
    } as Setlist;
    h.storage = storageFor(store);
    renderViewer({ catalog: mergeCatalog([], await store.listCharts(), 'nico') });

    await vi.waitFor(() => expect(h.downloadBlob).toHaveBeenCalled());
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(fileName).toBe('friday-gig.musicforge.zip');
    expect(blob.type).toBe('application/zip');
    expect(h.startExportRun).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Claim a publisher name in Settings before exporting charts.')).toBeNull();
  });

  it('a setlist holding a Drive chart with no Drive connected says to connect it', async () => {
    h.setlist = makeSetlist('drv:abc');
    h.storage = storageFor(null);
    renderViewer();

    expect(await screen.findByText('Connect Google Drive in Settings to export charts.')).toBeTruthy();
    expect(h.downloadSetlist).not.toHaveBeenCalled();
  });

  it('a setlist holding a Drive chart exports a zip under the claimed publisher', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    h.publisher = { publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null };
    renderViewer();

    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe('application/zip');
    expect(fileName).toMatch(/\.zip$/);
    expect(screen.queryByText('Claim a publisher name in Settings before exporting charts.')).toBeNull();
  });

  it('a Drive export goes through storage.mutate, so the chart ids it writes back reach the shelf without a reload (#716 smoke)', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    h.publisher = { publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null };
    renderViewer();

    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    expect(h.storage.mutate).toHaveBeenCalledTimes(1);
    expect((await store.listCharts())[0].chartId).toMatch(/^nico\//);
  });

  it('a catalog-only export does not go through Drive', async () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    renderViewer();

    expect(h.downloadSetlist).toHaveBeenCalledTimes(1);
    expect(h.storage.mutate).not.toHaveBeenCalled();
  });

  it('disables Export for a Drive-held setlist while the publisher is still loading', async () => {
    h.setlist = makeSetlist('drv:abc');
    h.storage = storageFor(new InMemoryChartStore());
    h.publisher = { publisher: null, loading: true, error: null };
    renderViewer({ click: false });

    const button = screen.getByRole('button', { name: /export/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('keeps Export enabled for a catalog-only setlist while the publisher is loading', async () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    h.publisher = { publisher: null, loading: true, error: null };
    renderViewer({ click: false });

    const button = screen.getByRole('button', { name: /export/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it('a Drive-held setlist whose publisher read failed says so, not "claim one"', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue', 'Title: Blue');
    h.setlist = makeSetlist(`drv:${chart.id}`);
    h.storage = storageFor(store);
    h.publisher = { publisher: null, loading: false, error: "Couldn't load your publisher name." };
    renderViewer();

    expect(await screen.findByText("Couldn't load your publisher name.")).toBeTruthy();
    expect(screen.queryByText('Claim a publisher name in Settings before exporting charts.')).toBeNull();
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('a hand-built setlist whose title-only row is one of my Drive charts exports a zip (the bug that started stage 1)', async () => {
    const store = new InMemoryChartStore();
    await store.saveBarstockChart('Blue', 'Title: Blue\n| C |');
    h.setlist = {
      id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
      items: [{ id: 'item-1', songTitle: 'Blue', position: 0, notes: null, rendition: { title: 'Blue', concertKey: 'c', octaveOffset: 0 } }],
    } as Setlist;
    h.storage = storageFor(store);
    h.publisher = { publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null };
    renderViewer({ catalog: mergeCatalog([], await store.listCharts(), 'nico') });

    await vi.waitFor(() => expect(h.downloadBlob).toHaveBeenCalled());
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(fileName).toBe('friday-gig.musicforge.zip');
    expect(blob.type).toBe('application/zip');
    expect(h.downloadSetlist).not.toHaveBeenCalled();
  });

  it('disables Export while this device has not listed its Drive files yet', async () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    renderViewer({ click: false, driveListed: false });

    const button = screen.getByRole('button', { name: /export/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(h.downloadSetlist).not.toHaveBeenCalled();
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('enables Export once the Drive list has come back', async () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    renderViewer({ click: false, driveListed: true });

    const button = screen.getByRole('button', { name: /export/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it('says why Export is held while the Drive list is loading', () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    renderViewer({ click: false, driveListed: false });

    expect(screen.getByText('Waiting for your Google Drive list')).toBeTruthy();
    expect(screen.queryByText('Reconnect Google Drive to export')).toBeNull();
  });

  it('says to reconnect Google Drive, with a way to Home where the reconnect stripe is, when the held list needs a reconnect', () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(null);
    renderViewer({ click: false, driveListed: false, reconnectNeeded: true });

    expect(screen.queryByText('Waiting for your Google Drive list')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect Google Drive to export' }));
    expect(h.navigate).toHaveBeenCalledWith('/');
  });

  it('shows no explanation once the Drive list has come back', () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(new InMemoryChartStore());
    renderViewer({ click: false, driveListed: true, reconnectNeeded: true });

    expect(screen.queryByText('Waiting for your Google Drive list')).toBeNull();
    expect(screen.queryByText('Reconnect Google Drive to export')).toBeNull();
  });

  // #1096: offline, an account that never connected Drive has no list to wait
  // for. Its Export stays held (it cannot be told apart from a connected
  // account on a new device), but the line that blames a Drive list is gone.
  it('shows no Drive line for an owner whose account has no Drive grant, and keeps Export held', () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(null);
    renderViewer({ click: false, driveListed: false, noDriveGrant: true });

    expect(screen.queryByText('Waiting for your Google Drive list')).toBeNull();
    expect(screen.queryByText('Reconnect Google Drive to export')).toBeNull();
    expect((screen.getByRole('button', { name: /export/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('still says it is waiting when the account may have Drive (no sign it has none)', () => {
    h.setlist = makeSetlist('blue-catalog');
    h.storage = storageFor(null);
    renderViewer({ click: false, driveListed: false, noDriveGrant: false });

    expect(screen.getByText('Waiting for your Google Drive list')).toBeTruthy();
  });
});

// #1035: a Drive read that breaks at the network level in the middle of an
// export. The store is the real Drive store over the real Drive client; only
// `fetch` is fake: Drive's lists answer, and the media read breaks.
describe('SetlistViewer Export — a Drive read that breaks mid-export (#1035)', () => {
  const FOLDER = { id: 'root-1', name: 'MusicForge', mimeType: 'application/vnd.google-apps.folder', createdTime: '2026-01-01T00:00:00Z' };
  const PDF = { id: 'pdf-1', name: 'Blue', modifiedTime: '2026-01-01T00:00:00Z', createdTime: '2026-01-01T00:00:00Z', appProperties: { mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: 'Blue' } };

  function brokenDrive(media: () => Promise<Response>) {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('alt=media')) return media();
      const q = new URL(url).searchParams.get('q') ?? '';
      return new Response(JSON.stringify({ files: q.includes("key='mfRoot'") ? [FOLDER] : [PDF] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const store = createDriveChartStore(createDriveClient(async () => 'token', fetchImpl, { sleep: async () => {} }), { sleep: async () => {} });
    return { store, mutate: vi.fn(async (fn: (s: typeof store) => Promise<unknown>) => fn(store)) };
  }

  async function exportAgainstBrokenDrive(media: () => Promise<Response>) {
    h.setlist = makeSetlist('drv:pdf-1');
    h.storage = brokenDrive(media);
    h.publisher = { publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null };
    renderViewer();
  }

  it.each([
    ['a fetch that rejects', async () => { throw new TypeError('Failed to fetch'); }],
    ['a body that breaks after the headers', async () => new Response(new ReadableStream({ pull(controller) { controller.error(new TypeError('network error')); } }), { status: 200 })],
  ])('%s: the toast says the connection to Google Drive was lost, and Export works again at once', async (_name, media) => {
    await exportAgainstBrokenDrive(media as () => Promise<Response>);

    expect(await screen.findByText('Export failed: the connection to Google Drive was lost. Try again.')).toBeTruthy();
    expect(EXPORT_CONNECTION_LOST_MESSAGE).toBe('Export failed: the connection to Google Drive was lost. Try again.');
    expect(screen.queryByText('Failed to fetch')).toBeNull();
    // Nothing is stuck: no status line, and Export can be pressed again.
    expect(document.querySelector('[data-export-status]')).toBeNull();
    const exportButton = screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(false);
    expect(h.downloadBlob).not.toHaveBeenCalled();
    fireEvent.click(exportButton);
    await waitFor(() => expect(h.startExportRun).toHaveBeenCalledTimes(2));
  });

  it('a Drive HTTP error keeps what Drive said', async () => {
    await exportAgainstBrokenDrive(async () => new Response(JSON.stringify({ error: { message: 'File not found: pdf-1' } }), { status: 404 }));

    expect(await screen.findByText('File not found: pdf-1')).toBeTruthy();
    expect(screen.queryByText(EXPORT_CONNECTION_LOST_MESSAGE)).toBeNull();
  });
});
