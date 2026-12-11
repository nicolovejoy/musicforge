// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { LibraryStorageSheet } from './LibraryStorageSheet';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';
import { __resetDialogStack } from '@/utils/dialogStack';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider } from '@/contexts/KeptPdfsContext';

const storage = vi.hoisted(() => ({
  status: 'disconnected' as string, store: null as object | null, error: null, remembered: null as boolean | null, hasConnectedBefore: false,
  connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
  restore: vi.fn(async () => false),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

let mockUser: { uid?: string; displayName?: string | null; email?: string | null } | null = {
  displayName: 'Nico',
  email: 'owner@example.com',
};
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, signOut: vi.fn() }),
}));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null, setLastImportedRelease: vi.fn() }),
}));
// The Library updates block imports through useBundleImport, whose setlist
// writer reaches ../firebase.
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ importSetlist: vi.fn() }) }));

// The in-flight tests drive a real Check now -> Import with an import that
// hangs until the test finishes it.
const h = vi.hoisted(() => ({
  checkLatestRelease: vi.fn(),
  downloadReleaseZip: vi.fn(),
  importBundle: vi.fn(),
}));
vi.mock('@/services/releaseCheck', () => ({ checkLatestRelease: h.checkLatestRelease }));
vi.mock('@/services/releaseDownload', () => ({ downloadReleaseZip: h.downloadReleaseZip }));
vi.mock('@/hooks/useBundleImport', () => ({ useBundleImport: () => h.importBundle }));
vi.mock('@/utils/wakeLock', () => ({ holdScreenAwake: () => () => {} }));

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

beforeEach(() => {
  mockUser = { displayName: 'Nico', email: 'owner@example.com' };
  storage.status = 'disconnected';
  storage.store = null;
  storage.remembered = null;
  storage.hasConnectedBefore = false;
});

function renderSheet(switchOn = false, onClose = vi.fn(), shelfReady = false) {
  render(
    <RenderSwitchContext.Provider value={switchOn}>
      <BrowserRouter><LibraryStorageSheet onClose={onClose} catalog={[]} shelfReady={shelfReady} /></BrowserRouter>
    </RenderSwitchContext.Provider>,
  );
  return onClose;
}

const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('LibraryStorageSheet', () => {
  it('is a dialog titled "Library and storage"', () => {
    renderSheet();
    expect(screen.getByRole('dialog', { name: 'Library and storage' })).toBeTruthy();
  });

  it('shows Google Drive, then Library updates, then Offline charts', async () => {
    storage.status = 'connected';
    storage.store = {};
    renderSheet(true);
    const drive = screen.getByText('Google Drive connected');
    const updates = screen.getByRole('region', { name: 'Library updates' });
    const offline = screen.getByRole('region', { name: 'Offline charts' });
    expect(follows(drive, updates)).toBe(true);
    expect(follows(updates, offline)).toBe(true);
    // Settle the panel's cache read before the test ends.
    await waitFor(() => expect(offline.textContent).not.toContain('Checking this device'));
  });

  // The Drive allowlist is gone: an account that was never on it, off the
  // render switch, gets the Google Drive block with Connect.
  it('shows Google Drive with Connect, then Offline charts, for any signed-in account off the render switch', async () => {
    mockUser = { displayName: 'Dana', email: 'dana@example.com' };
    storage.remembered = false;
    renderSheet(false);
    expect(screen.getByText('Storage')).toBeTruthy();
    const connectButton = screen.getByRole('button', { name: 'Connect Google Drive' });
    expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
    expect(follows(connectButton, screen.getByRole('region', { name: 'Offline charts' }))).toBe(true);
    fireEvent.click(connectButton);
    expect(storage.connect).toHaveBeenCalledTimes(1);
    const offline = screen.getByRole('region', { name: 'Offline charts' });
    await waitFor(() => expect(offline.textContent).not.toContain('Checking this device'));
  });

  it('shows the Kept PDFs part in the Offline charts panel when the device has a mirror', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', blob: new Blob(['%PDF']), lastUsedAt: 1, pinnedAt: 2, title: 'Fake Book', bytes: 1024 * 1024 });
    render(
      <RenderSwitchContext.Provider value={false}>
        <MirrorProvider mirror={mirror}>
          <KeptPdfsProvider source="kept">
            <BrowserRouter><LibraryStorageSheet onClose={vi.fn()} catalog={[]} shelfReady={false} /></BrowserRouter>
          </KeptPdfsProvider>
        </MirrorProvider>
      </RenderSwitchContext.Provider>,
    );
    const offline = screen.getByRole('region', { name: 'Offline charts' });
    expect(await within(offline).findByRole('heading', { name: 'Kept PDFs' })).toBeTruthy();
    expect(within(offline).getByText('Fake Book')).toBeTruthy();
    await waitFor(() => expect(offline.textContent).not.toContain('Checking this device'));
  });

  it('closes from its Close button', async () => {
    const onClose = renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Offline charts' }).textContent).not.toContain('Checking this device'));
  });

  // A library import runs for minutes and reports into the sheet; closing the
  // sheet would drop its progress and let a second Import start over it.
  describe('while a library import runs', () => {
    const RELEASE = { tag: 'bundle-12', ordinal: 12, publishedAt: 'p', zipUrl: 'https://example.com/e.zip', zipBytes: 1 };
    let finishImport: (run: unknown) => void;

    /** Open the sheet on the switch with Drive connected, check, and tap Import; the import then hangs. */
    async function startImport(onClose = vi.fn()) {
      storage.status = 'connected';
      storage.store = {};
      h.checkLatestRelease.mockResolvedValue(RELEASE);
      h.downloadReleaseZip.mockResolvedValue(new Uint8Array());
      h.importBundle.mockImplementation(() => new Promise((resolve) => { finishImport = resolve; }));
      renderSheet(true, onClose, true);
      fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Import' }));
      await waitFor(() => expect(h.importBundle).toHaveBeenCalledTimes(1));
      return onClose;
    }

    async function settle() {
      finishImport({ result: { added: 1, revised: 0, setlistsKept: [], missing: [] }, setlistNames: [] });
      await waitFor(() => expect(screen.queryByText(/Keep this tab open/)).toBeNull());
      // The busy report reaches the sheet one effect after the step changes.
      await waitFor(() => expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(false));
    }

    it('Escape leaves the sheet up', async () => {
      const onClose = await startImport();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Library and storage' })).toBeTruthy();
      await settle();
    });

    it('the Close button leaves the sheet up', async () => {
      const onClose = await startImport();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(onClose).not.toHaveBeenCalled();
      await settle();
    });

    it('a backdrop click leaves the sheet up', async () => {
      const onClose = await startImport();
      fireEvent.click(screen.getByTestId('settings-sheet-backdrop'));
      expect(onClose).not.toHaveBeenCalled();
      await settle();
    });

    it('Check now cannot start over the run', async () => {
      await startImport();
      expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(true);
      await settle();
    });

    it('closes again once the import has finished', async () => {
      const onClose = await startImport();
      await settle();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('closes by Escape and backdrop when no import is running', async () => {
      storage.status = 'connected';
      storage.store = {};
      const onClose = renderSheet(true);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId('settings-sheet-backdrop'));
      expect(onClose).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(screen.getByRole('region', { name: 'Offline charts' }).textContent).not.toContain('Checking this device'));
    });
  });

  // Moved from SettingsPage.test.tsx: the block was a page section, now it is a sheet section.
  describe('Library updates block (render on device, Task 3.2)', () => {
    it('shows no Library updates block off the switch, even signed in with Drive connected', () => {
      storage.status = 'connected';
      storage.store = {};
      renderSheet(false);
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    });

    it('shows the block on the switch, signed in with Drive connected', () => {
      storage.status = 'connected';
      storage.store = {};
      renderSheet(true);
      expect(screen.getByRole('region', { name: 'Library updates' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Check now' })).toBeTruthy();
    });

    // Device library Phase 3, Task 1: with no Drive the sheet has the Storage
    // block's Connect button and no Library updates block.
    it('on the switch with no Drive: Connect Google Drive in Storage, and no Library updates block', async () => {
      storage.remembered = false;
      renderSheet(true);
      expect(screen.getAllByRole('button', { name: 'Connect Google Drive' })).toHaveLength(1);
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
      const offline = screen.getByRole('region', { name: 'Offline charts' });
      await waitFor(() => expect(offline.textContent).not.toContain('Checking this device'));
    });
  });
});
