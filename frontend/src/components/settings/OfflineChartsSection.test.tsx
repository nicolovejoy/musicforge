// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import type { PdfCacheEntry } from '../pdfCacheStorage';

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
