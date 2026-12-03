// @vitest-environment happy-dom
//
// Chart import Phase 3, Decision 10: a song's link opens the song's preferred
// version, and `?v=<song id>` (a version picked by hand) opens that version
// when the shelf holds it. SongRoute hands App the row, not its title, since
// two versions of one song share a title.

import { describe, it, expect, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null }),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => ({ store: null }) }));

import { SongRoute } from './RouteHandlers';
import type { SongSummary, Instrument } from '@/types/catalog';
import type { SongGroup } from '@/utils/songVersionsLogic';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm' });
const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C' });
const pickPdfC = (group: SongGroup) => group.versions.find((v) => v === pdfC) ?? group.versions[0];
const barstock = row({
  title: 'Autumn Leaves', song_id: 'bs-1', format: 'barstock', default_key: 'gm',
  chart_content: 'Title: Autumn Leaves\nKey: Gm\n\n| Gm |',
});

type OpenSong = Parameters<typeof SongRoute>[0]['onOpenSong'];

async function mountAt(path: string, onOpenSong: OpenSong) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/song/:slug" element={
          <SongRoute
            catalog={[eric, pdfC]}
            instrument={piano}
            preferredOf={pickPdfC}
            onOpenSong={onOpenSong}
            onLoadingChange={() => {}}
            currentTitle={null}
          />
        } />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => { await Promise.resolve(); });
}

describe('SongRoute with two versions of a song', () => {
  it('opens the version the address names', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    await mountAt('/song/autumn-leaves?v=2024-01-01T00%3A00%3A00.000000Z', onOpenSong);
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(eric);
  });

  it('opens the preferred version when the address names none', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    await mountAt('/song/autumn-leaves', onOpenSong);
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(pdfC);
  });

  it('does not swap the open chart when a version the shelf lists late becomes the preferred one', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    const at = (catalog: SongSummary[]) => (
      <MemoryRouter initialEntries={['/song/autumn-leaves']}>
        <Routes>
          <Route path="/song/:slug" element={
            <SongRoute catalog={catalog} instrument={piano} preferredOf={pickPdfC}
              onOpenSong={onOpenSong} onLoadingChange={() => {}} currentTitle={null} shelfReady={false} />
          } />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(at([eric]));
    await act(async () => { await Promise.resolve(); });
    rerender(at([eric, pdfC]));
    await act(async () => { await Promise.resolve(); });
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(eric);
  });
});

describe('SongRoute: a reload of a Drive-held version (the address names it)', () => {
  const at = (path: string, catalog: SongSummary[], shelfReady: boolean, onOpenSong: OpenSong) => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/song/:slug" element={
          <SongRoute catalog={catalog} instrument={piano} preferredOf={pickPdfC}
            onOpenSong={onOpenSong} onLoadingChange={() => {}} currentTitle={null} shelfReady={shelfReady} />
        } />
      </Routes>
    </MemoryRouter>
  );
  const settle = () => act(async () => { await Promise.resolve(); });

  it('waits while only the catalog has landed, then opens the Drive row once the shelf is ready', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    const { rerender } = render(at('/song/autumn-leaves?v=drv%3Aa', [eric], false, onOpenSong));
    await settle();
    expect(onOpenSong).not.toHaveBeenCalled();

    rerender(at('/song/autumn-leaves?v=drv%3Aa', [eric, pdfC], true, onOpenSong));
    await settle();
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(pdfC);
  });

  it('opens the preferred version when the settled shelf does not hold the named chart', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    const { rerender } = render(at('/song/autumn-leaves?v=drv%3Azz', [eric], false, onOpenSong));
    await settle();
    expect(onOpenSong).not.toHaveBeenCalled();

    rerender(at('/song/autumn-leaves?v=drv%3Azz', [eric, pdfC], true, onOpenSong));
    await settle();
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(pdfC);
  });

  it('opens the BarStock version the address names, not the preferred one (a Spin onto it)', async () => {
    const onOpenSong = vi.fn<OpenSong>();
    render(at('/song/autumn-leaves?v=bs-1', [eric, pdfC, barstock], true, onOpenSong));
    await settle();
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong.mock.calls[0][0]).toBe(barstock);
  });
});
