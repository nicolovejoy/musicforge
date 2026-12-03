// @vitest-environment happy-dom
//
// Bundle redesign, Task 6: the one Import button takes a .musicforge.zip as
// well as a .musicforge.json. A zip goes to importBundleFile (charts into the
// user's Drive, setlists created); a JSON file keeps the old path.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, fireEvent, cleanup, screen } from '@testing-library/react';
import { SetlistManager } from './SetlistManager';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';

const h = vi.hoisted(() => ({
  importSetlist: vi.fn(),
  importBundleFile: vi.fn(),
  storage: { store: null as object | null, mutate: vi.fn() },
  profile: null as null | { lastImportedRelease?: { ordinal: number; tag: string; importedAt: string } },
  setLastImportedRelease: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    loading: false,
    createSetlist: vi.fn(),
    updateSetlist: vi.fn(),
    deleteSetlist: vi.fn(),
    duplicateSetlist: vi.fn(),
    importSetlist: h.importSetlist,
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [], loaded: true }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: h.profile, setLastImportedRelease: h.setLastImportedRelease }) }));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => h.storage }));
vi.mock('@/utils/bundleImport', async (orig) => ({
  ...(await orig<typeof import('@/utils/bundleImport')>()),
  importBundleFile: h.importBundleFile,
}));

const STORE = { kind: 'drive-store' };

beforeEach(() => {
  h.storage.store = STORE;
  h.storage.mutate.mockImplementation(async (fn: (s: object) => Promise<unknown>) => fn(STORE));
});

afterEach(() => {
  cleanup();
  h.importSetlist.mockReset();
  h.importBundleFile.mockReset();
  h.storage.mutate.mockReset();
  h.setLastImportedRelease.mockReset();
  h.profile = null;
});

function pick(file: File, shelfReady = true) {
  const onSelectSetlist = vi.fn();
  const { container } = render(<SetlistManager onSelectSetlist={onSelectSetlist} shelf={[]} shelfReady={shelfReady} />);
  const input = screen.getByTestId('setlist-import-input') as HTMLInputElement;
  expect(input.accept).toBe('.json,.musicforge.json,.zip,.musicforge.zip');
  fireEvent.change(input, { target: { files: [file] } });
  return { container, onSelectSetlist };
}

const zipFile = () => new File([new Uint8Array([80, 75, 3, 4])], 'friday.musicforge.zip', { type: 'application/zip' });

describe('SetlistManager import — bundle zip', () => {
  it('sends a .zip to importBundleFile with the Drive store and opens the first created setlist', async () => {
    h.importBundleFile.mockImplementation(async (_bytes: Uint8Array, deps: { importSetlist: (n: string, i: unknown[]) => Promise<string> }) => {
      const id = await deps.importSetlist('Friday', []);
      return { added: 1, revised: 0, skipped: 0, setlistIds: [id], missing: [] };
    });
    h.importSetlist.mockResolvedValue('sl-9');
    const { onSelectSetlist } = pick(zipFile());

    await vi.waitFor(() => expect(onSelectSetlist).toHaveBeenCalledWith(expect.objectContaining({ id: 'sl-9', name: 'Friday' })));
    const [bytes, deps] = h.importBundleFile.mock.calls[0];
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes as Uint8Array)).toEqual([80, 75, 3, 4]);
    expect(deps.store).toBe(STORE);
    expect(h.importSetlist).toHaveBeenCalledWith('Friday', []);
  });

  it('shows the keep-open line under the progress line only while a zip imports', async () => {
    const KEEP = 'Keep this tab open and your device awake until the import finishes.';
    let finish: (v: unknown) => void = () => {};
    h.importBundleFile.mockImplementation(async (_b: Uint8Array, deps: { onProgress?: (d: number, t: number) => void }) => {
      deps.onProgress?.(1, 3);
      return new Promise((resolve) => { finish = resolve; });
    });
    pick(zipFile());
    expect((await screen.findByRole('status')).textContent).toContain('Importing 1 of 3…');
    expect(screen.getByText(KEEP)).toBeTruthy();
    finish({ added: 2, revised: 0, skipped: 0, setlistIds: [], missing: [] });
    await vi.waitFor(() => expect(screen.queryByText(KEEP)).toBeNull());
    expect(screen.getByRole('status').textContent).toBe('Imported 2 charts (0 updated, 0 already there).');
  });

  it('counts the Drive steps only: a device tick (on the render switch) never shows', async () => {
    let finish: (v: unknown) => void = () => {};
    let tick: (d: number, t: number, p: string) => void = () => {};
    h.importBundleFile.mockImplementation(async (_b: Uint8Array, deps: { onProgress?: (d: number, t: number, p: string) => void }) => {
      tick = (d, t, p) => deps.onProgress?.(d, t, p);
      return new Promise((resolve) => { finish = resolve; });
    });
    pick(zipFile());
    await vi.waitFor(() => expect(h.importBundleFile).toHaveBeenCalled());
    act(() => tick(50, 850, 'device'));
    expect(screen.queryByText(/50 of 850/)).toBeNull();
    act(() => tick(2, 851, 'drive'));
    expect(screen.getByRole('status').textContent).toContain('Importing 2 of 851…');
    finish({ added: 2, revised: 0, skipped: 0, setlistIds: [], missing: [] });
    await vi.waitFor(() => expect(screen.getByRole('status').textContent).toBe('Imported 2 charts (0 updated, 0 already there).'));
  });

  it('a zip with no setlists shows a one-line summary instead of opening anything', async () => {
    h.importBundleFile.mockResolvedValue({ added: 2, revised: 1, skipped: 0, setlistIds: [], missing: [] });
    const { onSelectSetlist } = pick(zipFile());

    expect((await screen.findByRole('status')).textContent).toBe('Imported 3 charts (1 updated, 0 already there).');
    expect(onSelectSetlist).not.toHaveBeenCalled();
  });

  it('when a setlist names charts the bundle lacked it stays on the list and names them', async () => {
    h.importBundleFile.mockResolvedValue({ added: 1, revised: 0, skipped: 0, setlistIds: ['sl-1'], missing: ['eric/ghost'] });
    const { onSelectSetlist } = pick(zipFile());

    expect((await screen.findByRole('status')).textContent)
      .toBe('Imported 1 chart (0 updated, 0 already there). 1 chart in the setlist is not in the bundle: eric/ghost.');
    expect(onSelectSetlist).not.toHaveBeenCalled();
  });

  it('with no Drive connected it says so and imports nothing', async () => {
    h.storage.store = null;
    pick(zipFile());

    expect(await screen.findByText(/Connect Google Drive in Settings to import charts\./)).toBeTruthy();
    expect(h.importBundleFile).not.toHaveBeenCalled();
  });

  it('a bundle error lands in the import error banner', async () => {
    h.importBundleFile.mockRejectedValue(new Error('That file is not a MusicForge bundle.'));
    pick(zipFile());

    expect(await screen.findByText('Import failed: That file is not a MusicForge bundle.')).toBeTruthy();
  });

  it('holds a zip while the catalog is not freshly loaded: says why, imports nothing', async () => {
    // An empty or stale shelf would miss hosted charts and copy them into Drive.
    const { onSelectSetlist } = pick(zipFile(), false);

    expect((await screen.findByRole('status')).textContent).toMatch(/^Waiting for the catalog/);
    expect(screen.getAllByText(/Waiting for the catalog/).length).toBeGreaterThan(0);
    expect(h.importBundleFile).not.toHaveBeenCalled();
    expect(h.storage.mutate).not.toHaveBeenCalled();
    expect(onSelectSetlist).not.toHaveBeenCalled();
  });

  it('a .json file imports while the catalog is not ready (it does not read the shelf)', async () => {
    h.importSetlist.mockResolvedValue('sl-json');
    const json = JSON.stringify({ format: 'musicforge-setlist', version: 1, name: 'Plain', exportedAt: '', songs: ['All of Me'] });
    const { onSelectSetlist } = pick(new File([json], 'plain.musicforge.json', { type: 'application/json' }), false);

    await vi.waitFor(() => expect(onSelectSetlist).toHaveBeenCalledWith(expect.objectContaining({ id: 'sl-json' })));
  });

  it('writeHosted follows the render switch: off by default', async () => {
    h.importBundleFile.mockResolvedValue({ added: 0, revised: 0, skipped: 0, setlistIds: [], missing: [] });
    pick(zipFile());
    await vi.waitFor(() => expect(h.importBundleFile).toHaveBeenCalled());
    expect(h.importBundleFile.mock.calls[0][1].writeHosted).toBe(false);
  });

  it('writeHosted follows the render switch: on writes hosted charts to Drive', async () => {
    h.importBundleFile.mockResolvedValue({ added: 0, revised: 0, skipped: 0, setlistIds: [], missing: [] });
    render(
      <RenderSwitchContext.Provider value>
        <SetlistManager onSelectSetlist={vi.fn()} shelf={[]} shelfReady />
      </RenderSwitchContext.Provider>,
    );
    fireEvent.change(screen.getByTestId('setlist-import-input'), { target: { files: [zipFile()] } });
    await vi.waitFor(() => expect(h.importBundleFile).toHaveBeenCalled());
    expect(h.importBundleFile.mock.calls[0][1].writeHosted).toBe(true);
  });

  it('a .json file still takes the plain setlist path', async () => {
    h.importSetlist.mockResolvedValue('sl-json');
    const json = JSON.stringify({ format: 'musicforge-setlist', version: 1, name: 'Plain', exportedAt: '', songs: ['All of Me'] });
    const { onSelectSetlist } = pick(new File([json], 'plain.musicforge.json', { type: 'application/json' }));

    await vi.waitFor(() => expect(onSelectSetlist).toHaveBeenCalledWith(expect.objectContaining({ id: 'sl-json', name: 'Plain' })));
    expect(h.importBundleFile).not.toHaveBeenCalled();
  });

  it('the held release comes from the profile, and on the switch a release bundle records its manifest release', async () => {
    h.profile = { lastImportedRelease: { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' } };
    h.importBundleFile.mockResolvedValue({
      added: 0, revised: 2, skipped: 0, setlistIds: [], missing: [],
      release: { ordinal: 12, tag: 'bundle-12', publishedAt: '2026-11-05T00:00:00Z' },
    });
    render(
      <RenderSwitchContext.Provider value>
        <SetlistManager onSelectSetlist={vi.fn()} shelf={[]} shelfReady />
      </RenderSwitchContext.Provider>,
    );
    fireEvent.change(screen.getByTestId('setlist-import-input'), { target: { files: [zipFile()] } });
    await vi.waitFor(() => expect(h.setLastImportedRelease).toHaveBeenCalled());
    expect(h.importBundleFile.mock.calls[0][1].heldRelease).toBe(11);
    expect(h.setLastImportedRelease).toHaveBeenCalledWith({ ordinal: 12, tag: 'bundle-12', importedAt: expect.any(String) });
  });

  it('an off-switch release import records nothing on the profile', async () => {
    h.importBundleFile.mockResolvedValue({
      added: 2, revised: 0, skipped: 0, setlistIds: [], setlistsKept: [], missing: [],
      release: { ordinal: 12, tag: 'bundle-12', publishedAt: '2026-11-05T00:00:00Z' },
    });
    pick(zipFile());
    await screen.findByRole('status');
    expect(h.importBundleFile.mock.calls[0][1].writeHosted).toBe(false);
    expect(h.setLastImportedRelease).not.toHaveBeenCalled();
  });

  it('a user export (no release) records nothing', async () => {
    h.importBundleFile.mockResolvedValue({ added: 1, revised: 0, skipped: 0, setlistIds: [], missing: [] });
    pick(zipFile());
    await screen.findByRole('status');
    expect(h.importBundleFile.mock.calls[0][1].heldRelease).toBeNull();
    expect(h.setLastImportedRelease).not.toHaveBeenCalled();
  });
});
