// @vitest-environment happy-dom
//
// #1014: Export, Share and Transfer show that they are working. Export holds a
// status line under the title row from the press until the bundle is built (or
// fails, or is cancelled) and cannot be started twice; the Share and Transfer
// sheets hold their button from the press until the write settles. Harness
// follows SetlistViewer.exportBundle.test.tsx, with the bundle build replaced
// by one the test settles by hand.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument } from '@/types/catalog';
import type { SetlistBundleDeps, SetlistBundleOutput } from '@/utils/bundleExport';
import { InMemoryChartStore } from '@/storage/chartStore';

interface PendingBuild {
  deps: SetlistBundleDeps;
  resolve: (out: SetlistBundleOutput) => void;
  reject: (error: unknown) => void;
}

const h = vi.hoisted(() => ({
  uid: 'nico',
  setlist: null as unknown,
  storage: null as { store: unknown; mutate: ReturnType<typeof vi.fn>; relisted: ReturnType<typeof vi.fn> } | null,
  builds: [] as PendingBuild[],
  buildSetlistBundle: vi.fn(),
  downloadSetlist: vi.fn(),
  downloadBlob: vi.fn(),
  navigate: vi.fn(),
  groups: [] as { id: string; name: string }[],
  getMembers: vi.fn(),
  shareSetlistWithGroup: vi.fn(),
  transferSetlist: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: h.setlist, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: h.groups, getMembers: h.getMembers }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: h.uid } }) }));
vi.mock('@/contexts/StorageContext', () => ({ useOptionalStorage: () => h.storage }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: h.shareSetlistWithGroup, transferSetlist: h.transferSetlist }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map([['dana', 'Dana']])) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: { slug: 'nico', displayName: 'Nico' }, loading: false, error: null, claim: vi.fn() }) }));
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
vi.mock('@/utils/bundleExport', async (orig) => ({
  ...(await orig<typeof import('@/utils/bundleExport')>()),
  buildSetlistBundle: h.buildSetlistBundle,
}));

import { SetlistViewer } from './SetlistViewer';
import { ExportCancelledError } from '@/utils/bundleExport';
import { resetExportRunsForTest } from './setlistExportRuns';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

/** A setlist that needs a bundle: its one row plays a Drive chart. */
function driveSetlist(over: Partial<Setlist> = {}): Setlist {
  return {
    id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
    items: [{ id: 'item-1', songTitle: 'Blue', songID: 'drv:abc', position: 0, notes: null, rendition: { title: 'Blue', concertKey: 'c', octaveOffset: 0 } }],
    ...over,
  } as Setlist;
}

function catalogSetlist(over: Partial<Setlist> = {}): Setlist {
  return {
    id: 'sl-1', name: 'Friday Gig', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(),
    items: [{ id: 'item-1', songTitle: 'Blue', songID: 'blue-catalog', position: 0, notes: null, rendition: { title: 'Blue', concertKey: 'c', octaveOffset: 0 } }],
    ...over,
  } as Setlist;
}

/**
 * StorageContext's `mutate`, as the real one: the callback's result, or its
 * rejection. `relisted` stands for the re-list the real one starts once the
 * callback has resolved, and never after a rejection.
 */
function storageFor(store: InMemoryChartStore | null) {
  const relisted = vi.fn();
  const mutate = vi.fn(async (fn: (s: InMemoryChartStore) => Promise<unknown>) => {
    const result = await fn(store as InMemoryChartStore);
    relisted();
    return result;
  });
  return { store, mutate, relisted };
}

function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

function viewer() {
  return (
    <SetlistViewer
      setlist={h.setlist as Setlist}
      instrument={piano}
      catalog={[]}
      providers={undefined}
      onOpenPdfUrl={vi.fn()}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
}

function renderViewer() {
  return render(viewer());
}

const exportButton = () => screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement;
const statusLine = () => document.querySelector('[data-export-status]') as HTMLElement | null;
/** The export's own status line; dnd-kit keeps a live region of its own on the page. */
const statusText = () => within(statusLine()!).getByRole('status').textContent;
const ZIP: SetlistBundleOutput = { zip: new Uint8Array([80, 75, 3, 4]), fileName: 'friday-gig.musicforge.zip' };

/** Press Export and wait for the build the viewer starts. */
async function startExport(): Promise<PendingBuild> {
  const before = h.builds.length;
  await act(async () => { fireEvent.click(exportButton()); });
  await waitFor(() => expect(h.builds.length).toBe(before + 1));
  return h.builds[before];
}

const originalWidth = window.innerWidth;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  h.builds = [];
  h.uid = 'nico';
  h.buildSetlistBundle.mockImplementation((_setlist: Setlist, deps: SetlistBundleDeps) => new Promise<SetlistBundleOutput>((resolve, reject) => {
    h.builds.push({ deps, resolve, reject });
  }));
  h.setlist = driveSetlist();
  h.storage = storageFor(new InMemoryChartStore());
  h.groups = [];
  h.getMembers.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  // A build a test left unsettled must not hold Export in the next test.
  resetExportRunsForTest();
  setWidth(originalWidth);
  vi.restoreAllMocks();
  for (const mock of [h.buildSetlistBundle, h.downloadSetlist, h.downloadBlob, h.navigate, h.getMembers, h.shareSetlistWithGroup, h.transferSetlist]) mock.mockReset();
});

describe('SetlistViewer Export runs are held per account (#1035)', () => {
  it('another account signed in mid-export sees no status line and cannot cancel; the first account still sees its run', async () => {
    const { rerender } = renderViewer();
    const build = await startExport();
    expect(statusText()).toBe('Preparing the export…');

    // Signed out, then in as another account, on the same setlist page.
    h.uid = 'dana';
    rerender(viewer());
    expect(statusLine()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel export' })).toBeNull();
    expect(build.deps.signal!.aborted).toBe(false);

    h.uid = 'nico';
    rerender(viewer());
    expect(statusText()).toBe('Preparing the export…');
    expect(exportButton().disabled).toBe(true);

    await act(async () => { build.resolve(ZIP); });
    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    expect(statusLine()).toBeNull();
  });
});

describe('SetlistViewer Export shows that it is working (#1014)', () => {
  it('shows a status line at once and disables Export while the bundle is being built', async () => {
    renderViewer();
    expect(statusLine()).toBeNull();

    await startExport();

    expect(statusText()).toBe('Preparing the export…');
    expect(exportButton().disabled).toBe(true);
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('a second press does not start a second build', async () => {
    renderViewer();
    await startExport();

    await act(async () => { fireEvent.click(exportButton()); });

    expect(h.buildSetlistBundle).toHaveBeenCalledTimes(1);
    expect(h.storage!.mutate).toHaveBeenCalledTimes(1);
  });

  it('two presses in one tick start one build', async () => {
    renderViewer();
    const button = exportButton();

    await act(async () => { fireEvent.click(button); fireEvent.click(button); });

    await waitFor(() => expect(h.buildSetlistBundle).toHaveBeenCalledTimes(1));
    expect(h.storage!.mutate).toHaveBeenCalledTimes(1);
  });

  it('counts the charts as they are read', async () => {
    renderViewer();
    const build = await startExport();

    act(() => build.deps.onProgress!(1, 3));
    expect(statusText()).toBe('Reading chart 1 of 3…');
    act(() => build.deps.onProgress!(2, 3));
    expect(statusText()).toBe('Reading chart 2 of 3…');
    act(() => build.deps.onProgress!(3, 3));
    expect(statusText()).toBe('Reading chart 3 of 3…');
  });

  it('when the build resolves the line clears, the file downloads once, Export is usable again and the file is named', async () => {
    renderViewer();
    const build = await startExport();

    await act(async () => { build.resolve(ZIP); });

    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe('application/zip');
    expect(fileName).toBe('friday-gig.musicforge.zip');
    expect(statusLine()).toBeNull();
    expect(exportButton().disabled).toBe(false);
    expect(screen.getByText('Exported friday-gig.musicforge.zip')).toBeTruthy();
  });

  it('a build that rejects shows its error, clears the line and re-enables Export', async () => {
    renderViewer();
    const build = await startExport();

    await act(async () => { build.reject(new Error('Drive said no')); });

    expect(await screen.findByText('Drive said no')).toBeTruthy();
    expect(statusLine()).toBeNull();
    expect(exportButton().disabled).toBe(false);
    expect(h.downloadBlob).not.toHaveBeenCalled();

    // And a new run can start.
    await startExport();
    expect(h.buildSetlistBundle).toHaveBeenCalledTimes(2);
  });

  it('Cancel aborts the build: nothing downloads, no error is logged or shown, and the line says so then clears', async () => {
    renderViewer();
    const build = await startExport();
    expect(build.deps.signal!.aborted).toBe(false);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })); });

    expect(build.deps.signal!.aborted).toBe(true);
    expect(statusText()).toBe('Export cancelled.');
    expect(screen.queryByRole('button', { name: 'Cancel export' })).toBeNull();
    // The build is still unwinding: a second run cannot start yet.
    expect(exportButton().disabled).toBe(true);

    await act(async () => { build.reject(new ExportCancelledError()); });

    await waitFor(() => expect(exportButton().disabled).toBe(false));
    expect(h.downloadBlob).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(screen.queryByText('Export failed')).toBeNull();
    await waitFor(() => expect(statusLine()).toBeNull(), { timeout: 4000 });
  });

  it('a cancelled run through Drive still lets storage.mutate finish, so chart ids already written reach the shelf', async () => {
    renderViewer();
    const build = await startExport();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })); });
    await act(async () => { build.reject(new ExportCancelledError()); });

    await waitFor(() => expect(exportButton().disabled).toBe(false));
    // A cancelled build answers null, not a rejection and not a bundle: that
    // is what lets `mutate` go on to its re-list.
    await expect(h.storage!.mutate.mock.results[0].value).resolves.toBeNull();
    expect(h.storage!.relisted).toHaveBeenCalledTimes(1);
  });

  it('a build that resolves after Cancel downloads nothing', async () => {
    renderViewer();
    const build = await startExport();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })); });
    await act(async () => { build.resolve(ZIP); });

    await waitFor(() => expect(exportButton().disabled).toBe(false));
    expect(h.downloadBlob).not.toHaveBeenCalled();
    expect(screen.queryByText('Exported friday-gig.musicforge.zip')).toBeNull();
  });

  it('a new export after a cancelled one is not cleared by the old run’s timer', async () => {
    renderViewer();
    const first = await startExport();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })); });
    await act(async () => { first.reject(new ExportCancelledError()); });
    await waitFor(() => expect(exportButton().disabled).toBe(false));

    await startExport();
    expect(statusText()).toBe('Preparing the export…');
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(statusText()).toBe('Preparing the export…');
    expect(exportButton().disabled).toBe(true);
  });

  it('a viewer mounted again while the build still runs shows the line, keeps Export disabled, and the one file still downloads', async () => {
    const first = renderViewer();
    const build = await startExport();
    act(() => build.deps.onProgress!(1, 3));

    // The person leaves the setlist page and comes back: the build goes on.
    first.unmount();
    renderViewer();

    expect(statusText()).toBe('Reading chart 1 of 3…');
    expect(exportButton().disabled).toBe(true);
    await act(async () => { fireEvent.click(exportButton()); });
    expect(h.buildSetlistBundle).toHaveBeenCalledTimes(1);

    act(() => build.deps.onProgress!(2, 3));
    expect(statusText()).toBe('Reading chart 2 of 3…');

    await act(async () => { build.resolve(ZIP); });

    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    expect(statusLine()).toBeNull();
    expect(exportButton().disabled).toBe(false);
  });

  it('a viewer mounted again can cancel the run the earlier one started', async () => {
    const first = renderViewer();
    const build = await startExport();
    first.unmount();
    renderViewer();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })); });
    expect(build.deps.signal!.aborted).toBe(true);
    await act(async () => { build.resolve(ZIP); });

    await waitFor(() => expect(exportButton().disabled).toBe(false));
    expect(h.downloadBlob).not.toHaveBeenCalled();
  });

  it('an export running on one setlist does not hold Export, or show its line, on another', async () => {
    const first = renderViewer();
    await startExport();
    first.unmount();

    h.setlist = driveSetlist({ id: 'sl-2', name: 'Saturday Gig' });
    renderViewer();

    expect(statusLine()).toBeNull();
    expect(exportButton().disabled).toBe(false);
    await startExport();
    expect(h.buildSetlistBundle).toHaveBeenCalledTimes(2);
  });

  it('a catalog-only setlist downloads in the same tick and shows no status line', async () => {
    h.setlist = catalogSetlist();
    renderViewer();

    await act(async () => { fireEvent.click(exportButton()); });

    expect(h.downloadSetlist).toHaveBeenCalledTimes(1);
    expect(h.buildSetlistBundle).not.toHaveBeenCalled();
    expect(statusLine()).toBeNull();
    expect(exportButton().disabled).toBe(false);
  });

  it('below sm, where the ⋯ menu closes on the press, the status line and Cancel still show', async () => {
    setWidth(390);
    renderViewer();
    fireEvent.click(screen.getByRole('button', { name: 'Setlist actions' }));
    const menu = document.querySelector('[data-setlist-actions-menu]') as HTMLElement;

    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Export' })); });
    await waitFor(() => expect(h.builds.length).toBe(1));

    expect(document.querySelector('[data-setlist-actions-menu]')).toBeNull();
    expect(statusText()).toBe('Preparing the export…');
    expect(screen.getByRole('button', { name: 'Cancel export' })).toBeTruthy();

    // Reopened, the menu's Export row is disabled while the run goes on.
    fireEvent.click(screen.getByRole('button', { name: 'Setlist actions' }));
    const reopened = document.querySelector('[data-setlist-actions-menu]') as HTMLElement;
    expect((within(reopened).getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// #1035: the viewer against the real builder, with a Drive read that never
// settles. Before, the build could not end, so the run stayed `exporting` and
// Export stayed disabled until a reload.
describe('SetlistViewer Export with a Drive read that never settles (#1035)', () => {
  /** The store holding the setlist's one Drive chart, its text read hung until `release()`. */
  async function hungStore() {
    const actual = await vi.importActual<typeof import('@/utils/bundleExport')>('@/utils/bundleExport');
    h.buildSetlistBundle.mockImplementation(actual.buildSetlistBundle);
    const at = '2026-11-21T00:00:00.000Z';
    const store = new InMemoryChartStore({ charts: [{ id: 'abc', title: 'Blue', format: 'barstock', content: 'Title: Blue\n| C |', createdAt: at, updatedAt: at }] });
    h.storage = storageFor(store);
    const read = store.getChartText.bind(store);
    const signals: (AbortSignal | undefined)[] = [];
    const readSpy = vi.spyOn(store, 'getChartText').mockImplementation((_id, opts) => {
      signals.push(opts?.signal);
      return new Promise<string>(() => {});
    });
    return { readSpy, signals, release: () => readSpy.mockImplementation((id) => read(id)) };
  }

  afterEach(() => { vi.useRealTimers(); });

  it('Cancel ends the hung read and frees Export with no reload; a second Export then downloads', async () => {
    const { readSpy, signals, release } = await hungStore();
    renderViewer();

    await act(async () => { fireEvent.click(exportButton()); });
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(1));
    expect(statusText()).toBe('Preparing the export…');
    expect(exportButton().disabled).toBe(true);
    expect(signals[0]!.aborted).toBe(false);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })); });

    expect(signals[0]!.aborted).toBe(true);
    await waitFor(() => expect(exportButton().disabled).toBe(false));
    expect(statusText()).toBe('Export cancelled.');
    expect(h.downloadBlob).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(screen.queryByText('Export failed')).toBeNull();
    await expect(h.storage!.mutate.mock.results[0].value).resolves.toBeNull();

    // No reload, no remount: the same viewer exports again.
    release();
    await act(async () => { fireEvent.click(exportButton()); });

    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
    const [blob, fileName] = h.downloadBlob.mock.calls[0] as [Blob, string];
    expect(blob.type).toBe('application/zip');
    expect(fileName).toBe('friday-gig.musicforge.zip');
    expect(readSpy).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(exportButton().disabled).toBe(false));
    expect(statusLine()).toBeNull();
  });

  it('never cancelled, the read is still going at one minute and ends by itself after 5 minutes: "Export failed" shows and Export is usable again', async () => {
    const { readSpy, signals, release } = await hungStore();
    // Only the timers are the test's; everything else runs as it does.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const realTick = () => new Promise<void>((resolve) => setImmediate(resolve));
    renderViewer();
    await act(async () => { fireEvent.click(exportButton()); });
    while (readSpy.mock.calls.length < 1) await act(async () => { await realTick(); });

    // One minute in, a slow read has not failed (ruled 2026-11-21).
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(exportButton().disabled).toBe(true);
    expect(screen.queryByText('Export failed')).toBeNull();
    expect(signals[0]!.aborted).toBe(false);
    expect(statusText()).toBe('Preparing the export…');

    await act(async () => { await vi.advanceTimersByTimeAsync(4 * 60_000 - 1); });
    expect(exportButton().disabled).toBe(true);
    expect(screen.queryByText('Export failed')).toBeNull();
    expect(signals[0]!.aborted).toBe(false);

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { await realTick(); });

    expect(signals[0]!.aborted).toBe(true);
    expect(screen.getByText('Export failed')).toBeTruthy();
    expect(exportButton().disabled).toBe(false);
    expect(statusLine()).toBeNull();
    expect(h.downloadBlob).not.toHaveBeenCalled();
    // A failed build is not a re-list: `mutate` rejected.
    expect(h.storage!.relisted).not.toHaveBeenCalled();

    vi.useRealTimers();
    release();
    await act(async () => { fireEvent.click(exportButton()); });
    await waitFor(() => expect(h.downloadBlob).toHaveBeenCalledTimes(1));
  });
});

describe('SetlistViewer Share and Transfer show that they are working (#1014)', () => {
  const sheet = () => within(screen.getByRole('dialog'));

  it('the sheet’s Share button is disabled and reads "Sharing…" until the write settles; a second press makes no second call', async () => {
    h.setlist = catalogSetlist();
    h.groups = [{ id: 'band-1', name: 'The Band' }];
    let settle!: () => void;
    h.shareSetlistWithGroup.mockImplementation(() => new Promise<void>((resolve) => { settle = resolve; }));
    renderViewer();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    const share = sheet().getByRole('button', { name: 'Share' }) as HTMLButtonElement;
    expect(share.disabled).toBe(false);

    await act(async () => { fireEvent.click(share); fireEvent.click(share); });

    const busy = sheet().getByRole('button', { name: 'Sharing…' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await act(async () => { fireEvent.click(busy); });
    expect(h.shareSetlistWithGroup).toHaveBeenCalledTimes(1);
    expect(h.shareSetlistWithGroup).toHaveBeenCalledWith('sl-1', 'band-1');

    await act(async () => { settle(); });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Setlist shared')).toBeTruthy();
  });

  it('a failed share re-enables the button with its own label', async () => {
    h.setlist = catalogSetlist();
    h.groups = [{ id: 'band-1', name: 'The Band' }];
    h.shareSetlistWithGroup.mockRejectedValue(new Error('No permission'));
    renderViewer();
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    await act(async () => { fireEvent.click(sheet().getByRole('button', { name: 'Share' })); });

    expect(await screen.findByText('No permission')).toBeTruthy();
    expect((sheet().getByRole('button', { name: 'Share' }) as HTMLButtonElement).disabled).toBe(false);

    // Reopened after a failure, the sheet is ready for another try.
    await act(async () => { fireEvent.click(sheet().getByRole('button', { name: 'Share' })); });
    expect(h.shareSetlistWithGroup).toHaveBeenCalledTimes(2);
  });

  it('Transfer is disabled and reads "Transferring…" until the write settles; a second press makes no second call', async () => {
    h.setlist = catalogSetlist({ shares: [{ kind: 'group', id: 'band-1' }] } as Partial<Setlist>);
    h.groups = [{ id: 'band-1', name: 'The Band' }];
    h.getMembers.mockResolvedValue([{ userId: 'nico', role: 'admin', joinedAt: new Date() }, { userId: 'dana', role: 'member', joinedAt: new Date() }]);
    vi.stubGlobal('confirm', vi.fn(() => true));
    let settle!: () => void;
    h.transferSetlist.mockImplementation(() => new Promise<void>((resolve) => { settle = resolve; }));
    renderViewer();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Transfer' })); });
    const transfer = await waitFor(() => sheet().getByRole('button', { name: 'Transfer ownership' }) as HTMLButtonElement);

    await act(async () => { fireEvent.click(transfer); fireEvent.click(transfer); });

    const busy = sheet().getByRole('button', { name: 'Transferring…' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    await act(async () => { fireEvent.click(busy); });
    expect(h.transferSetlist).toHaveBeenCalledTimes(1);
    expect(h.transferSetlist).toHaveBeenCalledWith('sl-1', 'dana', 'nico');

    await act(async () => { settle(); });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Ownership transferred')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
