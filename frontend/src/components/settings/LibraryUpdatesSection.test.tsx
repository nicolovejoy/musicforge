// @vitest-environment happy-dom
//
// Render on device, Task 3.2: Settings → Library updates. Check now asks
// GitHub for Eric's latest release; Import fetches the zip in one tap (a fake
// download here) into the one bundle import path. When the download fails,
// or by hand, the release's Download link and a picker for the saved file
// take over. The import here is the real importBundleFile against an
// in-memory Drive.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { InMemoryChartStore } from '@/storage/chartStore';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';
import { buildBundleManifest } from '@/utils/bundle';
import { packBundle } from '@/utils/bundleZip';
import { sha256Hex } from '@/utils/bundleHash';
import type { LatestRelease } from '@/utils/releaseCheckLogic';
import type { LastImportedRelease } from '@/types/userProfile';

const h = vi.hoisted(() => ({
  checkLatestRelease: vi.fn(),
  importSetlist: vi.fn(async () => 'sl-1'),
  setLastImportedRelease: vi.fn(async () => {}),
  profile: { lastImportedRelease: undefined as LastImportedRelease | undefined },
  storage: {
    store: null as unknown,
    mutate: vi.fn(),
    status: 'connected' as string,
    remembered: true as boolean | null,
    hasConnectedBefore: true,
    error: null as string | null,
    connect: vi.fn(async () => {}),
  },
  user: { uid: 'u1', email: 'tester@example.com' } as { uid: string; email: string | null } | null,
  importBundleFile: vi.fn(),
  setlists: [] as { name: string; ownerId: string }[],
  downloadReleaseZip: vi.fn(),
  holdScreenAwake: vi.fn(),
  letScreenSleep: vi.fn(),
}));

vi.mock('@/services/releaseCheck', () => ({ checkLatestRelease: h.checkLatestRelease }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: h.profile, setLastImportedRelease: h.setLastImportedRelease }),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => h.storage }));
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: h.setlists, importSetlist: h.importSetlist }) }));
vi.mock('@/services/releaseDownload', () => ({ downloadReleaseZip: h.downloadReleaseZip }));
vi.mock('@/utils/wakeLock', () => ({ holdScreenAwake: h.holdScreenAwake }));
vi.mock('@/utils/bundleImport', async (orig) => {
  const real = await orig<typeof import('@/utils/bundleImport')>();
  h.importBundleFile.mockImplementation(real.importBundleFile);
  return { ...real, importBundleFile: h.importBundleFile };
});

import { LibraryUpdatesSection } from './LibraryUpdatesSection';

const RELEASE: LatestRelease = {
  tag: 'bundle-12', ordinal: 12, publishedAt: '2026-11-05T00:00:00Z',
  zipUrl: 'https://github.com/neonscribe/lilypond-lead-sheets/releases/download/bundle-12/eric.musicforge.zip', zipBytes: 4096,
};

const BLUE = { chartId: 'neonscribe/blue-bossa', title: 'Blue Bossa', format: 'barstock' as const, text: 'Title: Blue Bossa\n| Cm7 |' };
const AUTUMN = { chartId: 'neonscribe/autumn-leaves', title: 'Autumn Leaves', format: 'barstock' as const, text: 'Title: Autumn Leaves\n| Am7 |' };

/** A release bundle of these charts and setlists; `ordinal` null = a user export (no release). */
async function releaseZip(
  charts: { chartId: string; title: string; format: 'barstock'; text: string }[],
  ordinal: number | null,
  setlistNames: string[] = [],
): Promise<Uint8Array> {
  const withHash = await Promise.all(charts.map(async (c) => {
    const bytes = new TextEncoder().encode(c.text);
    return { ...c, bytes, sha256: await sha256Hex(bytes) };
  }));
  const setlists = setlistNames.map((name) => ({
    title: name,
    json: JSON.stringify({ format: 'musicforge-setlist', version: 3, name, exportedAt: '2026-11-05T00:00:00Z', songs: [] }),
  }));
  const { manifest, setlistPaths } = buildBundleManifest({ charts: withHash, setlists, now: '2026-11-05T00:00:00Z' });
  const chartFiles: Record<string, Uint8Array> = {};
  manifest.charts.forEach((m, i) => { chartFiles[m.path] = withHash[i].bytes; });
  const setlistFiles: Record<string, string> = {};
  setlistPaths.forEach((p, i) => { setlistFiles[p] = setlists[i].json; });
  const files = unzipSync(await packBundle({ manifest, setlists: setlistFiles, charts: chartFiles }));
  const parsed = JSON.parse(strFromU8(files['manifest.json']));
  if (ordinal !== null) parsed.release = { ordinal, tag: `bundle-${ordinal}`, publishedAt: '2026-11-05T00:00:00Z' };
  files['manifest.json'] = strToU8(JSON.stringify(parsed));
  return zipSync(files);
}

let store: InMemoryChartStore;

beforeEach(() => {
  store = new InMemoryChartStore();
  h.storage.store = store;
  Object.assign(h.storage, { status: 'connected', remembered: true, hasConnectedBefore: true, error: null });
  h.user = { uid: 'u1', email: 'tester@example.com' };
  h.storage.mutate.mockImplementation(async (fn: (s: unknown) => Promise<unknown>) => fn(store));
  h.profile.lastImportedRelease = undefined;
  h.setlists = [];
  h.holdScreenAwake.mockReturnValue(h.letScreenSleep);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const section = () => screen.getByRole('region', { name: 'Library updates' });

function renderSection(opts: { switchOn?: boolean } = {}) {
  return render(
    <RenderSwitchContext.Provider value={opts.switchOn ?? true}>
      <LibraryUpdatesSection shelf={[]} shelfReady />
    </RenderSwitchContext.Provider>,
  );
}

/**
 * The fallback shows only after a failure: when it is not already up, tap
 * Import with a download that fails (the 404 / CORS case) to bring it up.
 */
async function openFallback() {
  const importButton = await within(section()).findByRole('button', { name: 'Import' });
  if (within(section()).queryByLabelText('Downloaded library file')) return;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  h.downloadReleaseZip.mockRejectedValueOnce(new Error('Release zip URL refused: 404'));
  fireEvent.click(importButton);
  await within(section()).findByLabelText('Downloaded library file');
}

async function chooseZip(bytes: Uint8Array) {
  await openFallback();
  const input = await within(section()).findByLabelText('Downloaded library file') as HTMLInputElement;
  expect(input.accept).toBe('.zip,.musicforge.zip');
  fireEvent.change(input, { target: { files: [new File([bytes as BlobPart], 'eric.musicforge.zip', { type: 'application/zip' })] } });
}

describe('LibraryUpdatesSection (render on device, Task 3.2)', () => {
  it('is not there off the switch: a user not on the switch sees today\'s Settings', () => {
    renderSection({ switchOn: false });
    expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
  });

  // Device library Phase 3, Task 1: with no Drive there is no block. Nothing
  // asks a person to connect Drive for Eric's release; the Storage block above
  // this one has the Connect button.
  describe('Drive not connected', () => {
    function noDrive() {
      Object.assign(h.storage, { store: null, status: 'disconnected', remembered: false, hasConnectedBefore: false });
    }

    it('any signed-in account on the switch with no Drive: no block, no Check now, no Connect button', () => {
      noDrive();
      h.user = { uid: 'u2', email: 'someone@example.com' };
      renderSection();
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Connect Google Drive' })).toBeNull();
      expect(h.checkLatestRelease).not.toHaveBeenCalled();
    });

    it('a connect in flight or a failed connect: still no block', () => {
      noDrive();
      h.storage.status = 'connecting';
      const { rerender } = renderSection();
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
      h.storage.status = 'error';
      rerender(
        <RenderSwitchContext.Provider value>
          <LibraryUpdatesSection shelf={[]} shelfReady />
        </RenderSwitchContext.Provider>,
      );
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
    });

    it('once Drive connects the block is there, and Check now shows the import offer', async () => {
      noDrive();
      h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
      const { rerender } = renderSection();
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();

      Object.assign(h.storage, { store, status: 'connected', remembered: true, hasConnectedBefore: true });
      rerender(
        <RenderSwitchContext.Provider value>
          <LibraryUpdatesSection shelf={[]} shelfReady />
        </RenderSwitchContext.Provider>,
      );
      fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
      expect(await within(section()).findByText('Eric released bundle-12. Update your library?')).toBeTruthy();
      expect(within(section()).getByRole('button', { name: 'Import' })).toBeTruthy();
      expect(within(section()).queryByRole('button', { name: 'Connect Google Drive' })).toBeNull();
    });

    it('an account with no email (some Apple sign-ins): no block without Drive, the block with it', () => {
      noDrive();
      h.user = { uid: 'u3', email: null };
      const { unmount } = renderSection();
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
      unmount();

      Object.assign(h.storage, { store, status: 'connected', remembered: true, hasConnectedBefore: true });
      renderSection();
      expect(screen.getByRole('region', { name: 'Library updates' })).toBeTruthy();
    });

    it('signed out: no block', () => {
      noDrive();
      h.user = null;
      renderSection();
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
    });

    it('a grant still being restored: no block until it settles', () => {
      Object.assign(h.storage, { store: null, status: 'connecting', remembered: null, hasConnectedBefore: false });
      renderSection();
      expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
    });
  });

  it('Check now calls the release check and shows up to date or the offer', async () => {
    h.profile.lastImportedRelease = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-05T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    expect(await within(section()).findByText('Your library is up to date.')).toBeTruthy();
    expect(h.checkLatestRelease).toHaveBeenCalledTimes(1);

    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    expect(await within(section()).findByText('Eric released bundle-12. Update your library?')).toBeTruthy();
    expect(within(section()).getByRole('button', { name: 'Import' })).toBeTruthy();
    // Every press asks GitHub: no stored check stands in for it.
    expect(h.checkLatestRelease).toHaveBeenCalledTimes(2);
    // No failure yet: no fallback, and nothing to open it by hand.
    expect(within(section()).queryByRole('link', { name: 'Download' })).toBeNull();
    expect(within(section()).queryByLabelText('Downloaded library file')).toBeNull();
    expect(within(section()).queryByRole('button', { name: /choose a/i })).toBeNull();
  });

  it('an offer on screen goes away once the profile holds that release (imported elsewhere), without Check now', async () => {
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    const view = renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    expect(await within(section()).findByText('Eric released bundle-12. Update your library?')).toBeTruthy();

    // The setlist file picker (or another device) imports bundle-12; the profile now holds it.
    h.profile.lastImportedRelease = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-11T00:00:00.000Z' };
    view.rerender(
      <RenderSwitchContext.Provider value>
        <LibraryUpdatesSection shelf={[]} shelfReady />
      </RenderSwitchContext.Provider>,
    );

    expect(within(section()).queryByText('Eric released bundle-12. Update your library?')).toBeNull();
    expect(within(section()).queryByRole('button', { name: 'Import' })).toBeNull();
    expect(within(section()).getByText('Your library is up to date.')).toBeTruthy();
    // Check now stays.
    expect(within(section()).getByRole('button', { name: 'Check now' })).toBeTruthy();
  });

  it('an import started here keeps its outcome on screen after the profile records the release', async () => {
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.setLastImportedRelease.mockImplementationOnce(async () => {
      h.profile.lastImportedRelease = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-11T00:00:00.000Z' };
    });
    h.downloadReleaseZip.mockResolvedValueOnce(await releaseZip([BLUE], 12));
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    const view = renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    fireEvent.click(await within(section()).findByRole('button', { name: 'Import' }));
    expect(await within(section()).findByText('Eric added 1 chart to your library.')).toBeTruthy();

    view.rerender(
      <RenderSwitchContext.Provider value>
        <LibraryUpdatesSection shelf={[]} shelfReady />
      </RenderSwitchContext.Provider>,
    );
    expect(within(section()).getByText('Eric added 1 chart to your library.')).toBeTruthy();
    expect(within(section()).queryByRole('button', { name: 'Import' })).toBeNull();
  });

  const rerenderSection = (view: ReturnType<typeof renderSection>) => view.rerender(
    <RenderSwitchContext.Provider value>
      <LibraryUpdatesSection shelf={[]} shelfReady />
    </RenderSwitchContext.Provider>,
  );

  it('a failed import leaves the offer, and it goes once the release is imported elsewhere', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    const view = renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    h.downloadReleaseZip.mockRejectedValueOnce(new Error('Release zip URL refused: 404'));
    fireEvent.click(await within(section()).findByRole('button', { name: 'Import' }));

    expect(await within(section()).findByText("Couldn't download it here. Download it, then choose the file.")).toBeTruthy();
    expect(within(section()).getByText('Eric released bundle-12. Update your library?')).toBeTruthy();
    expect(within(section()).getByRole('button', { name: 'Import' })).toBeTruthy();

    // Another device imports bundle-12; the failed attempt here must not hold the offer up.
    h.profile.lastImportedRelease = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-11T00:00:00.000Z' };
    rerenderSection(view);
    expect(within(section()).queryByText('Eric released bundle-12. Update your library?')).toBeNull();
    expect(within(section()).queryByRole('button', { name: 'Import' })).toBeNull();
    expect(within(section()).getByText('Your library is up to date.')).toBeTruthy();
  });

  it('a failed picked file leaves the offer, and it goes once the release is imported elsewhere', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    const view = renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 10));
    expect(await within(section()).findByText('That file is not the bundle-12 release.')).toBeTruthy();

    h.profile.lastImportedRelease = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-11T00:00:00.000Z' };
    rerenderSection(view);
    expect(within(section()).queryByText('Eric released bundle-12. Update your library?')).toBeNull();
    expect(within(section()).getByText('Your library is up to date.')).toBeTruthy();
  });

  it('tapping the Download link does not hold the offer up once the release is imported elsewhere', async () => {
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    const view = renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await openFallback();
    fireEvent.click(within(section()).getByRole('link', { name: 'Download' }));
    expect(within(section()).getByText('Eric released bundle-12. Update your library?')).toBeTruthy();

    h.profile.lastImportedRelease = { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-11T00:00:00.000Z' };
    rerenderSection(view);
    expect(within(section()).queryByText('Eric released bundle-12. Update your library?')).toBeNull();
    expect(within(section()).queryByRole('link', { name: 'Download' })).toBeNull();
    expect(within(section()).getByText('Your library is up to date.')).toBeTruthy();
  });

  it('a failed check says so plainly and offers nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.checkLatestRelease.mockRejectedValueOnce(new Error('GitHub answered 403'));
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    expect(await within(section()).findByText("Couldn't check for a new release. Try again later.")).toBeTruthy();
    expect(within(section()).queryByRole('button', { name: 'Import' })).toBeNull();
  });

  it('after a failed download the fallback shows the link, then the chosen zip plans, confirms with N, imports with writeHosted from the switch, records the release', async () => {
    // Held: Blue Bossa from release 11. Release 12 revises it and adds nothing new.
    const old = new TextEncoder().encode('Title: Blue Bossa\n| Cm6 |');
    await store.saveImportedChart({ title: 'Blue Bossa', format: 'barstock', bytes: old, identity: { chartId: BLUE.chartId, sha256: await sha256Hex(old) } });
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection({ switchOn: true });
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));

    await openFallback();
    const link = within(section()).getByRole('link', { name: 'Download' }) as HTMLAnchorElement;
    expect(link.href).toBe(RELEASE.zipUrl);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener');
    // The picker shows with the link, and the link stays after a tap, for a lost download.
    expect(within(section()).getByText('Download, then choose the file to import.')).toBeTruthy();
    expect(within(section()).getByLabelText('Downloaded library file')).toBeTruthy();
    fireEvent.click(link);
    expect(within(section()).getByRole('link', { name: 'Download' })).toBeTruthy();

    await chooseZip(await releaseZip([BLUE], 12));

    expect(await within(section()).findByText('Eric updated 1 chart.')).toBeTruthy();
    expect(within(section()).getByText('Your library is up to date.')).toBeTruthy();
    const deps = h.importBundleFile.mock.calls[0][1];
    expect(deps.writeHosted).toBe(true);
    expect(deps.heldRelease).toBe(11);
    const held = await store.listCharts();
    expect(held).toHaveLength(1);
    expect(await store.getChartText(held[0].id)).toBe(BLUE.text);
    expect(h.setLastImportedRelease).toHaveBeenCalledWith({ ordinal: 12, tag: 'bundle-12', importedAt: expect.any(String) });
  });

  it('shows the keep-open line under the Drive progress while importing, and not before or after', async () => {
    const KEEP = 'Keep this tab open and your device awake until the import finishes.';
    let finish: (v: unknown) => void = () => {};
    h.importBundleFile.mockImplementationOnce(async (_b: Uint8Array, deps: { onProgress?: (d: number, t: number, p: string) => void }) => {
      deps.onProgress?.(1, 2, 'drive');
      return new Promise((resolve) => { finish = resolve; });
    });
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 12));

    expect(await within(section()).findByText('Saving to your Google Drive: 1 of 2')).toBeTruthy();
    expect(within(section()).getByText(KEEP)).toBeTruthy();
    finish({ added: 1, revised: 0, skipped: 0, setlistIds: [], missing: [], setlistNames: [], keptSetlists: [] });
    await waitFor(() => expect(within(section()).queryByText(KEEP)).toBeNull());
  });

  it('copies to this device first, then says the charts are ready while Drive saving runs', async () => {
    const KEEP = 'Keep this tab open and your device awake until the import finishes.';
    const READY = 'Your charts are ready to open now. Keep this tab open until saving finishes.';
    let tick: (d: number, t: number, p: string) => void = () => {};
    let finish: (v: unknown) => void = () => {};
    h.importBundleFile.mockImplementationOnce(async (_b: Uint8Array, deps: { onProgress?: (d: number, t: number, p: string) => void }) => {
      tick = (d, t, p) => deps.onProgress?.(d, t, p);
      return new Promise((resolve) => { finish = resolve; });
    });
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 12));
    await waitFor(() => expect(h.importBundleFile).toHaveBeenCalled());

    act(() => tick(50, 850, 'device'));
    expect(within(section()).getByText('Copying to this device: 50 of 850')).toBeTruthy();
    expect(within(section()).getByText(KEEP)).toBeTruthy();
    act(() => tick(850, 850, 'device'));
    act(() => tick(3, 851, 'drive'));
    expect(within(section()).getByText('Saving to your Google Drive: 3 of 851')).toBeTruthy();
    expect(within(section()).getByText(READY)).toBeTruthy();
    expect(within(section()).queryByText(KEEP)).toBeNull();
    finish({ added: 1, revised: 0, skipped: 0, setlistIds: [], missing: [], setlistNames: [], keptSetlists: [] });
    await waitFor(() => expect(within(section()).queryByText(READY)).toBeNull());
  });

  it('a first import confirms with the count it added (the zip already saved: straight to the picker)', async () => {
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE, AUTUMN], 12));

    expect(await within(section()).findByText('Eric added 2 charts to your library.')).toBeTruthy();
    expect(h.importBundleFile.mock.calls[0][1].writeHosted).toBe(true);
    expect(h.importBundleFile.mock.calls[0][1].heldRelease).toBeNull();
    expect(h.importBundleFile.mock.calls[0][1].expectedReleaseTag).toBe('bundle-12');
  });

  it('a copy the user edited (no version) is not revised', async () => {
    const old = new TextEncoder().encode('Title: Blue Bossa\n| Cm6 |');
    const saved = await store.saveImportedChart({ title: 'Blue Bossa', format: 'barstock', bytes: old, identity: { chartId: BLUE.chartId, sha256: await sha256Hex(old) } });
    // The user's edit drops the hash: the copy is theirs now.
    await store.saveBarstockChart('Blue Bossa', 'Title: Blue Bossa\n| Cm6 | F7 |', saved.id);
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 12));

    // Nothing revised: Eric's revision lands beside the edited copy.
    expect(await within(section()).findByText('Eric added 1 chart to your library.')).toBeTruthy();
    expect(await store.getChartText(saved.id)).toBe('Title: Blue Bossa\n| Cm6 | F7 |');
    const held = await store.listCharts();
    expect(held).toHaveLength(2);
    expect(held.find((c) => c.id !== saved.id)?.title).toBe('Blue Bossa (2)');
  });

  it('an older release than the one offered is refused before any write, and nothing is recorded', async () => {
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 10));

    expect(await within(section()).findByText('That file is not the bundle-12 release.')).toBeTruthy();
    expect(await store.listCharts()).toEqual([]);
    expect(h.setLastImportedRelease).not.toHaveBeenCalled();
    // The picker stays, for the right file.
    expect(within(section()).getByLabelText('Downloaded library file')).toBeTruthy();
  });

  it('re-importing the release already held says only that the library is up to date', async () => {
    const same = new TextEncoder().encode(BLUE.text);
    await store.saveImportedChart({ title: 'Blue Bossa', format: 'barstock', bytes: same, identity: { chartId: BLUE.chartId, sha256: await sha256Hex(same) } });
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 12));

    const line = await within(section()).findByText('Your library is up to date.');
    // The done step says only that: never "Eric updated 0 charts."
    expect(line.closest('[role="status"]')?.textContent).toBe('Your library is up to date.');
    expect(within(section()).queryByText(/Eric (added|updated)/)).toBeNull();
  });

  it('a release import keeps a setlist the user owns by that name and says so', async () => {
    h.setlists = [{ name: 'standards book', ownerId: 'u1' }, { name: 'Gig', ownerId: 'someone-else' }];
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 12, ['Standards Book', 'Gig']));

    expect(await within(section()).findByText('Your setlist Standards Book was kept as it is.')).toBeTruthy();
    expect(within(section()).getByText('New setlist: Gig.')).toBeTruthy();
    expect(h.importSetlist).toHaveBeenCalledTimes(1);
    expect(h.importSetlist).toHaveBeenCalledWith('Gig', []);
  });

  it('a picked file that is not the offered release is not confirmed, and the offer stays open', async () => {
    h.profile.lastImportedRelease = { ordinal: 11, tag: 'bundle-11', importedAt: '2026-11-01T00:00:00.000Z' };
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], null));

    expect(await within(section()).findByText('That file is not the bundle-12 release.')).toBeTruthy();
    expect(within(section()).queryByText(/Eric (added|updated)/)).toBeNull();
    expect(within(section()).getByLabelText('Downloaded library file')).toBeTruthy();
    expect(within(section()).getByRole('link', { name: 'Download' })).toBeTruthy();
    // Refused before any write.
    expect(await store.listCharts()).toEqual([]);
    expect(h.importSetlist).not.toHaveBeenCalled();
    expect(h.setLastImportedRelease).not.toHaveBeenCalled();
  });

  it('an error that is not the bundle\'s own shows a plain line, not its message', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.storage.mutate.mockRejectedValueOnce(new Error('QuotaExceededError: internal detail'));
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    await chooseZip(await releaseZip([BLUE], 12));

    expect(await within(section()).findByText("Couldn't import that file. Try again.")).toBeTruthy();
    expect(within(section()).queryByText(/internal detail/)).toBeNull();
  });
  it('a one-tap download whose import then fails does not mention a file the user never chose', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.downloadReleaseZip.mockResolvedValueOnce(await releaseZip([BLUE], 12));
    h.storage.mutate.mockRejectedValueOnce(new Error('QuotaExceededError: internal detail'));
    h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
    renderSection();
    fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
    fireEvent.click(await within(section()).findByRole('button', { name: 'Import' }));

    expect(await within(section()).findByText("Couldn't import Eric's library. Try again.")).toBeTruthy();
    expect(within(section()).queryByText("Couldn't import that file. Try again.")).toBeNull();
  });

  describe('one-tap Import', () => {
    const DOWNLOADING = "Downloading Eric's library…";
    const FAILED = "Couldn't download it here. Download it, then choose the file.";
    const KEEP = 'Keep this tab open and your device awake until the import finishes.';

    async function openOffer() {
      h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
      renderSection();
      fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
      return within(section()).findByRole('button', { name: 'Import' });
    }

    it('downloads the offered release and imports it as today, the screen held awake throughout', async () => {
      const zip = await releaseZip([BLUE, AUTUMN], 12);
      let deliver: (bytes: Uint8Array) => void = () => {};
      h.downloadReleaseZip.mockImplementationOnce(() => new Promise((resolve) => { deliver = resolve; }));
      fireEvent.click(await openOffer());

      expect(h.downloadReleaseZip).toHaveBeenCalledWith('bundle-12');
      expect(within(section()).getByText(DOWNLOADING)).toBeTruthy();
      expect(within(section()).getByText(KEEP)).toBeTruthy();
      expect(h.holdScreenAwake).toHaveBeenCalledTimes(1);
      expect(h.letScreenSleep).not.toHaveBeenCalled();
      // No dismissing mid-download, and no picker to race it.
      expect(within(section()).queryByLabelText('Downloaded library file')).toBeNull();

      deliver(zip);
      expect(await within(section()).findByText('Eric added 2 charts to your library.')).toBeTruthy();
      expect(within(section()).getByText('Your library is up to date.')).toBeTruthy();
      const deps = h.importBundleFile.mock.calls[0][1];
      expect(deps.expectedReleaseTag).toBe('bundle-12');
      expect(deps.writeHosted).toBe(true);
      expect(await store.listCharts()).toHaveLength(2);
      expect(h.setLastImportedRelease).toHaveBeenCalledWith({ ordinal: 12, tag: 'bundle-12', importedAt: expect.any(String) });
      expect(h.letScreenSleep).toHaveBeenCalledTimes(1);
    });

    it('a 404 (not uploaded) returns to the offer with the reason, the Download link and the picker', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      h.downloadReleaseZip.mockRejectedValueOnce(new Error('Release zip URL refused: 404'));
      fireEvent.click(await openOffer());

      expect(await within(section()).findByText(FAILED)).toBeTruthy();
      expect(within(section()).getByRole('button', { name: 'Import' })).toBeTruthy();
      expect(within(section()).getByRole('link', { name: 'Download' })).toBeTruthy();
      expect(within(section()).getByLabelText('Downloaded library file')).toBeTruthy();
      expect(h.importBundleFile).not.toHaveBeenCalled();
      expect(h.setLastImportedRelease).not.toHaveBeenCalled();
      expect(h.letScreenSleep).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('Library download failed:', 'Release zip URL refused: 404');

      // The revealed picker then imports the saved file, the screen held again.
      await chooseZip(await releaseZip([BLUE], 12));
      expect(await within(section()).findByText('Eric added 1 chart to your library.')).toBeTruthy();
      expect(h.holdScreenAwake).toHaveBeenCalledTimes(2);
      expect(h.letScreenSleep).toHaveBeenCalledTimes(2);
    });

    it('a network failure (CORS, offline) falls back the same way', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      h.downloadReleaseZip.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      fireEvent.click(await openOffer());

      expect(await within(section()).findByText(FAILED)).toBeTruthy();
      expect(within(section()).getByRole('link', { name: 'Download' })).toBeTruthy();
      expect(within(section()).getByLabelText('Downloaded library file')).toBeTruthy();
      expect(h.letScreenSleep).toHaveBeenCalledTimes(1);
    });

    it('a downloaded zip that is not the offered release is refused, and the picker is revealed', async () => {
      h.downloadReleaseZip.mockResolvedValueOnce(await releaseZip([BLUE], 11));
      fireEvent.click(await openOffer());

      expect(await within(section()).findByText('That file is not the bundle-12 release.')).toBeTruthy();
      expect(within(section()).getByLabelText('Downloaded library file')).toBeTruthy();
      expect(await store.listCharts()).toEqual([]);
      expect(h.letScreenSleep).toHaveBeenCalledTimes(1);
    });

    it('the picker holds the screen awake until its import ends', async () => {
      h.checkLatestRelease.mockResolvedValueOnce(RELEASE);
      renderSection();
      fireEvent.click(within(section()).getByRole('button', { name: 'Check now' }));
      // The failed download that brings the picker up holds and releases the screen once.
      await chooseZip(await releaseZip([BLUE], 12));
      expect(h.holdScreenAwake).toHaveBeenCalledTimes(2);
      expect(await within(section()).findByText('Eric added 1 chart to your library.')).toBeTruthy();
      expect(h.letScreenSleep).toHaveBeenCalledTimes(2);
      expect(h.downloadReleaseZip).toHaveBeenCalledTimes(1);
    });
  });
});
