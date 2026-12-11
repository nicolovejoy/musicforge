// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { PdfCacheEntry } from '../pdfCacheStorage';

// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

const store = vi.hoisted(() => ({
  entries: [] as PdfCacheEntry[] | null,
  list: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../pdfCacheStorage', () => ({
  listPdfCacheEntries: store.list,
  deletePdfCacheEntries: store.remove,
}));

import { OfflineChartsSection } from './OfflineChartsSection';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider, useKeptPdfs } from '@/contexts/KeptPdfsContext';

const MB = 1024 * 1024;
const e = (id: string, pinned: boolean, bytes = MB): PdfCacheEntry => ({
  url: `https://www.musicforge.org/__pdf-cache/${id}`, pinned, bytes,
});

beforeEach(() => {
  store.entries = [e('a', true), e('b', false), e('c', true), e('d', false), e('e', false)];
  store.list.mockReset();
  store.list.mockImplementation(async () => (store.entries ? [...store.entries] : null));
  store.remove.mockReset();
  store.remove.mockImplementation(async (urls: string[]) => {
    const gone = new Set(urls);
    store.entries = (store.entries ?? []).filter(x => !gone.has(x.url));
    return urls.length;
  });
});

afterEach(cleanup);

const section = () => screen.getByRole('region', { name: 'Offline charts' });

describe('OfflineChartsSection (#528)', () => {
  it('shows the count, the saved-offline count, the approximate size, and what the count covers', async () => {
    render(<OfflineChartsSection />);
    expect(await within(section()).findByText('5 charts cached · 2 saved offline · about 5.0 MB')).toBeTruthy();
    expect(within(section()).getByText(/Charts you have opened in a setlist or saved offline/)).toBeTruthy();
    expect(within(section()).getByText(/song list and the app itself are not counted/)).toBeTruthy();
  });

  it('a plain Clear names what goes and what stays, and removes only the unpinned charts', async () => {
    render(<OfflineChartsSection />);
    await within(section()).findByText(/5 charts cached/);
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));

    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    expect(within(dialog).getByText('Remove 3 cached charts from this device? 2 saved-offline charts stay.')).toBeTruthy();
    const box = within(dialog).getByRole('checkbox', { name: 'Also remove saved-offline charts' }) as HTMLInputElement;
    expect(box.checked).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.remove).toHaveBeenCalledWith([e('b', false).url, e('d', false).url, e('e', false).url], { includePinned: false });
    // The counts update without a reload: the section re-reads the cache.
    expect(await within(section()).findByText('2 charts cached · 2 saved offline · about 2.0 MB')).toBeTruthy();
  });

  it('with "Also remove saved-offline charts" ticked, the wording warns about Save offline and every chart goes', async () => {
    render(<OfflineChartsSection />);
    await within(section()).findByText(/5 charts cached/);
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Also remove saved-offline charts' }));

    expect(within(dialog).getByText(
      'Remove all 5 cached charts from this device, including 2 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.',
    )).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.remove).toHaveBeenCalledWith([e('a', true), e('b', false), e('c', true), e('d', false), e('e', false)].map(x => x.url), { includePinned: true });
    expect(await within(section()).findByText('No charts are cached on this device.')).toBeTruthy();
  });

  // Review, Blocking 1: the list read at mount can be stale by the time Clear
  // is tapped (Save offline still running, a second tab). Clear re-reads it.
  it('re-reads the cache when Clear is tapped, so the confirm and the plan are current', async () => {
    render(<OfflineChartsSection />);
    await within(section()).findByText(/5 charts cached/);
    // Since the mount, 'b' was pinned and 'f' was opened.
    store.entries = [e('a', true), e('b', true), e('c', true), e('d', false), e('e', false), e('f', false)];
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));

    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    expect(within(dialog).getByText('Remove 3 cached charts from this device? 3 saved-offline charts stay.')).toBeTruthy();
    expect(within(section()).getByText('6 charts cached · 3 saved offline · about 6.0 MB')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.remove).toHaveBeenCalledWith([e('d', false).url, e('e', false).url, e('f', false).url], { includePinned: false });
  });

  it('Cancel removes nothing', async () => {
    render(<OfflineChartsSection />);
    await within(section()).findByText(/5 charts cached/);
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('keeps the confirm disabled when every chart is saved offline and the box is not ticked', async () => {
    store.entries = [e('a', true), e('c', true)];
    render(<OfflineChartsSection />);
    await within(section()).findByText(/2 charts cached/);
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('No cached charts to remove. 2 saved-offline charts stay.')).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: 'Clear' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Also remove saved-offline charts' }));
    expect(confirm.disabled).toBe(false);
  });

  it('has no saved-offline box when nothing is saved offline', async () => {
    store.entries = [e('b', false)];
    render(<OfflineChartsSection />);
    await within(section()).findByText(/1 chart cached/);
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Remove 1 cached chart from this device? No charts are saved offline.')).toBeTruthy();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
  });

  it('disables Clear on an empty cache', async () => {
    store.entries = [];
    render(<OfflineChartsSection />);
    expect(await within(section()).findByText('No charts are cached on this device.')).toBeTruthy();
    expect((within(section()).getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so and offers nothing when the Cache API is unavailable', async () => {
    store.entries = null;
    render(<OfflineChartsSection />);
    expect(await within(section()).findByText(/does not let MusicForge keep charts on this device/)).toBeTruthy();
    expect(within(section()).queryByRole('button')).toBeNull();
  });
});

// Phase 2: the PDFs "Save offline" and opening keep in the device's PDF store.
describe('OfflineChartsSection, Kept PDFs part', () => {
  const pdfBlob = new Blob(['%PDF']);
  async function mirrorWithPdfs() {
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', blob: pdfBlob, lastUsedAt: 10, pinnedAt: 20, title: 'Fake Book', bytes: 2 * MB });
    await mirror.putPdf({ fileId: 'f2', blob: pdfBlob, lastUsedAt: 5, bytes: 512 * 1024 });
    return mirror;
  }
  const renderWith = (mirror: InMemoryScoreMirror | null) => render(
    <MirrorProvider mirror={mirror}><OfflineChartsSection /></MirrorProvider>,
  );
  const keptPart = () => within(section()).getByRole('heading', { name: 'Kept PDFs', level: 4 });

  it('lists each kept PDF under a sub-heading, with the saved mark and the untitled wording', async () => {
    renderWith(await mirrorWithPdfs());
    expect(await within(section()).findByRole('heading', { name: 'Kept PDFs', level: 4 })).toBeTruthy();
    expect(within(section()).getByText('2 PDFs kept · 1 saved offline · about 2.5 MB')).toBeTruthy();
    const lines = within(within(section()).getByRole('list')).getAllByRole('listitem');
    expect(lines).toHaveLength(2);
    expect(within(lines[0]).getByText('Fake Book')).toBeTruthy();
    expect(within(lines[0]).getByText('Saved offline')).toBeTruthy();
    expect(within(lines[1]).getByText('Untitled PDF')).toBeTruthy();
    expect(within(lines[1]).queryByText('Saved offline')).toBeNull();
  });

  it('with no mirror there is no Kept PDFs part', async () => {
    renderWith(null);
    await within(section()).findByText(/5 charts cached/);
    expect(screen.queryByText('Kept PDFs')).toBeNull();
    expect(within(section()).queryByRole('list')).toBeNull();
  });

  it('Clear with no charts cached is enabled, names the PDFs, and removes the unsaved one only', async () => {
    store.entries = [];
    renderWith(await mirrorWithPdfs());
    await within(section()).findByRole('heading', { name: 'Kept PDFs' });
    const clear = within(section()).getByRole('button', { name: 'Clear' }) as HTMLButtonElement;
    await waitFor(() => expect(clear.disabled).toBe(false));
    fireEvent.click(clear);
    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    expect(within(dialog).getByText('Remove 1 kept PDF from this device? No charts are saved offline. 1 saved-offline PDF stays.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(within(section()).getByText('1 PDF kept · 1 saved offline · about 2.0 MB')).toBeTruthy());
    const left = within(within(section()).getByRole('list')).getAllByRole('listitem');
    expect(left).toHaveLength(1);
    expect(within(left[0]).getByText('Fake Book')).toBeTruthy();
    expect(store.remove).toHaveBeenCalledWith([], { includePinned: false });
  });

  it('ticking the saved-offline box removes the saved PDF too', async () => {
    store.entries = [];
    renderWith(await mirrorWithPdfs());
    await within(section()).findByRole('heading', { name: 'Kept PDFs' });
    const clear = within(section()).getByRole('button', { name: 'Clear' }) as HTMLButtonElement;
    await waitFor(() => expect(clear.disabled).toBe(false));
    fireEvent.click(clear);
    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Also remove saved-offline charts' }));
    expect(within(dialog).queryByText(/saved-offline PDFs? stays?\./)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await within(section()).findByText('No PDFs are kept on this device.')).toBeTruthy();
  });

  it('still clears the charts with the charts plan, and the PDFs with theirs', async () => {
    const mirror = await mirrorWithPdfs();
    renderWith(mirror);
    await within(section()).findByRole('heading', { name: 'Kept PDFs' });
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    expect(within(dialog).getByText(/^Remove 3 cached charts and 1 kept PDF from this device\? /)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.remove).toHaveBeenCalledWith([e('b', false).url, e('d', false).url, e('e', false).url], { includePinned: false });
    expect((await mirror.listPdfHeads()).map(h => h.fileId)).toEqual(['f1']);
  });

  it('a plain Clear keeps a PDF that was saved offline after the confirm opened', async () => {
    store.entries = [];
    const mirror = await mirrorWithPdfs();
    renderWith(mirror);
    await within(section()).findByRole('heading', { name: 'Kept PDFs' });
    const clear = within(section()).getByRole('button', { name: 'Clear' }) as HTMLButtonElement;
    await waitFor(() => expect(clear.disabled).toBe(false));
    fireEvent.click(clear);
    const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
    // The confirm counted the second PDF as unsaved; now it is saved for a gig.
    await mirror.pinPdf('f2', 'Gig Chart', 99);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await within(section()).findByText('2 PDFs kept · 2 saved offline · about 2.5 MB')).toBeTruthy();
    expect(within(within(section()).getByRole('list')).getByText('Gig Chart')).toBeTruthy();
    expect((await mirror.listPdfHeads()).map(h => h.fileId).sort()).toEqual(['f1', 'f2']);
  });

  it('keeps the confirm disabled when nothing of either part would go', async () => {
    store.entries = [e('a', true)];
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', blob: pdfBlob, lastUsedAt: 1, pinnedAt: 2, title: 'Fake Book', bytes: MB });
    renderWith(mirror);
    await within(section()).findByRole('heading', { name: 'Kept PDFs' });
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Clear' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Also remove saved-offline charts' }));
    expect(confirm.disabled).toBe(false);
  });

  it('with the Cache API unavailable the PDFs still show, and there is no Clear', async () => {
    store.entries = null;
    renderWith(await mirrorWithPdfs());
    expect(await within(section()).findByText(/does not let MusicForge keep charts on this device/)).toBeTruthy();
    expect(await within(section()).findByRole('heading', { name: 'Kept PDFs' })).toBeTruthy();
    expect(within(section()).queryByRole('button')).toBeNull();
  });

  it('after a Clear the context is told to re-read, so rows elsewhere follow', async () => {
    const mirror = await mirrorWithPdfs();
    function Rows() {
      const { heads } = useKeptPdfs();
      return <p data-testid="rows">{heads.map(h => h.fileId).join(',')}</p>;
    }
    render(
      <MirrorProvider mirror={mirror}>
        <KeptPdfsProvider source="kept"><Rows /><OfflineChartsSection /></KeptPdfsProvider>
      </MirrorProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('rows').textContent).toBe('f1,f2'));
    await within(section()).findByRole('heading', { name: 'Kept PDFs' });
    fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(screen.getByTestId('rows').textContent).toBe('f1'));
  });

  describe('when the PDF store cannot be read', () => {
    it('shows no Kept PDFs part (never a false "none kept"), and the charts part works as before', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const mirror = await mirrorWithPdfs();
        mirror.listPdfHeads = async () => { throw new Error('idb down'); };
        render(
          <MirrorProvider mirror={mirror}>
            <KeptPdfsProvider source="kept"><OfflineChartsSection /></KeptPdfsProvider>
          </MirrorProvider>,
        );
        expect(await within(section()).findByText('5 charts cached · 2 saved offline · about 5.0 MB')).toBeTruthy();
        expect(screen.queryByText('Kept PDFs')).toBeNull();
        expect(screen.queryByText('No PDFs are kept on this device.')).toBeNull();

        fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
        const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
        expect(within(dialog).getByText('Remove 3 cached charts from this device? 2 saved-offline charts stay.')).toBeTruthy();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(store.remove).toHaveBeenCalledWith([e('b', false).url, e('d', false).url, e('e', false).url], { includePinned: false });
        expect(await within(section()).findByText('2 charts cached · 2 saved offline · about 2.0 MB')).toBeTruthy();
        expect(screen.queryByText('Kept PDFs')).toBeNull();
      } finally {
        warn.mockRestore();
      }
    });

    it('a read that fails after a good one keeps the list shown, and the Clear leaves the PDFs alone', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const mirror = await mirrorWithPdfs();
        const real = mirror.listPdfHeads.bind(mirror);
        const deletePdfs = vi.spyOn(mirror, 'deletePdfs');
        renderWith(mirror);
        await within(section()).findByRole('heading', { name: 'Kept PDFs' });
        mirror.listPdfHeads = async () => { throw new Error('idb down'); };
        fireEvent.click(within(section()).getByRole('button', { name: 'Clear' }));
        const dialog = await screen.findByRole('dialog', { name: 'Clear offline charts?' });
        expect(within(dialog).getByText('Remove 3 cached charts from this device? 2 saved-offline charts stay.')).toBeTruthy();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(deletePdfs).not.toHaveBeenCalled();
        expect(keptPart()).toBeTruthy();
        expect((await real()).map(h => h.fileId).sort()).toEqual(['f1', 'f2']);
      } finally {
        warn.mockRestore();
      }
    });
  });
});
