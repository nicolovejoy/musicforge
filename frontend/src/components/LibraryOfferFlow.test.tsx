// @vitest-environment happy-dom
//
// The flow renders nothing off the render switch. Its ready step shows the
// file fallback (Download link, picker) only after a download or an import
// has failed; it has no "Not now" and no "Done" button (those were the
// on-load banner's, which is gone).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';
import type { LatestRelease } from '@/utils/releaseCheckLogic';

const h = vi.hoisted(() => ({
  importBundle: vi.fn(),
  downloadReleaseZip: vi.fn(),
}));

vi.mock('@/hooks/useBundleImport', () => ({ useBundleImport: () => h.importBundle }));
vi.mock('@/services/releaseDownload', () => ({ downloadReleaseZip: h.downloadReleaseZip }));
vi.mock('@/utils/wakeLock', () => ({ holdScreenAwake: () => () => {} }));

import { LibraryOfferFlow } from './LibraryOfferFlow';

const RELEASE: LatestRelease = { tag: 'bundle-12', ordinal: 12, publishedAt: 'p', zipUrl: 'https://example.com/e.musicforge.zip', zipBytes: 1 };

/** What a finished import hands back: two charts added, nothing else. */
const RUN = {
  result: { added: 2, revised: 0, setlistsKept: [] as string[], missing: [] as string[] },
  setlistNames: [] as string[],
};

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function renderFlow() {
  return render(
    <RenderSwitchContext.Provider value>
      <LibraryOfferFlow release={RELEASE} shelf={[]} shelfReady />
    </RenderSwitchContext.Provider>,
  );
}

describe('LibraryOfferFlow switch guard', () => {
  it('renders nothing off the switch', () => {
    const { container } = render(
      <RenderSwitchContext.Provider value={false}>
        <LibraryOfferFlow release={RELEASE} shelf={[]} shelfReady />
      </RenderSwitchContext.Provider>,
    );
    expect(container.textContent).toBe('');
  });

  it('renders the offer on the switch', () => {
    const { container } = render(
      <RenderSwitchContext.Provider value>
        <LibraryOfferFlow release={RELEASE} shelf={[]} shelfReady />
      </RenderSwitchContext.Provider>,
    );
    expect(container.textContent).toContain('Eric released bundle-12');
  });
});

describe('LibraryOfferFlow file fallback', () => {
  it('shows only the offer and Import before any failure: no Download link, no picker, no way to open them', () => {
    const { container } = renderFlow();
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Download' })).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.queryByLabelText('Downloaded library file')).toBeNull();
    expect(screen.queryByText(/choose a (downloaded )?file/i)).toBeNull();
    expect(screen.queryByText(/Download, then choose/)).toBeNull();
  });

  it('a failed download shows the error line, the Download link and the file input', async () => {
    h.downloadReleaseZip.mockRejectedValueOnce(new Error('Release zip URL refused: 404'));
    renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(await screen.findByText("Couldn't download it here. Download it, then choose the file.")).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Download' }) as HTMLAnchorElement;
    expect(link.href).toBe(RELEASE.zipUrl);
    expect(screen.getByLabelText('Downloaded library file')).toBeTruthy();
    expect(h.importBundle).not.toHaveBeenCalled();
  });

  it('a failed import that is not the bundle\'s own refusal shows the fallback too', async () => {
    h.downloadReleaseZip.mockResolvedValueOnce(new Uint8Array([1]));
    h.importBundle.mockRejectedValueOnce(new Error('QuotaExceededError: internal detail'));
    renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));

    expect(await screen.findByText("Couldn't import Eric's library. Try again.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Download' })).toBeTruthy();
    expect(screen.getByLabelText('Downloaded library file')).toBeTruthy();
  });
});

describe('LibraryOfferFlow has no dismiss button', () => {
  it('the ready step has Import and nothing to dismiss', () => {
    renderFlow();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Import']);
    expect(screen.queryByText('Not now')).toBeNull();
  });

  it('no button while downloading', async () => {
    h.downloadReleaseZip.mockReturnValueOnce(new Promise(() => {}));
    renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(screen.getByText("Downloading Eric's library…")).toBeTruthy());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the done state shows the outcome lines and no button', async () => {
    h.downloadReleaseZip.mockResolvedValueOnce(new Uint8Array([1]));
    h.importBundle.mockResolvedValueOnce(RUN);
    renderFlow();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText('Eric added 2 charts to your library.');
    expect(screen.getByText('Your library is up to date.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Done')).toBeNull();
  });
});
