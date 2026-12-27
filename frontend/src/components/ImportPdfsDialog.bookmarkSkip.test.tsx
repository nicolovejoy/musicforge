// @vitest-environment jsdom
// A PDF whose bookmarks give its songs, with a hosted catalog: a bookmarked song the catalog already has is left out of
// the import, as a song marked in the contents editor is. The mocks are those of ImportPdfsDialog.collection.test.tsx.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';
import type { SongSummary } from '@/types/catalog';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';
import type { HeldBook } from '@/utils/removeBookLogic';
import type { CatalogStatus } from '@/hooks/catalogStatusLogic';
import copy from '@/content/manySongsPdf.json';

const reading = vi.hoisted(() => ({ results: new Map<string, unknown>() }));
vi.mock('@/services/importGuess', () => ({
  readAndGuess: vi.fn(async (file: File) => {
    const result = reading.results.get(file.name);
    if (!result) throw new Error(`no read for ${file.name}`);
    return result;
  }),
}));

const storage = vi.hoisted(() => ({
  store: null as unknown as import('@/storage/chartStore').InMemoryChartStore,
  mutate: null as unknown as ReturnType<typeof vi.fn>,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ publisher: { slug: 'nico' }, loading: false, error: null }),
}));
vi.mock('@/services/pdfFacts', () => ({
  readPdfFacts: vi.fn(async () => ({ sha256: 'c'.repeat(64), pages: 6 })),
}));

import { readAndGuess } from '@/services/importGuess';
import { ImportPdfsDialog } from './ImportPdfsDialog';

const FILE = 'Country Book.pdf';
const NOTE = 'Left out: the catalog already has this song.';
const leaf = (title: string, page: number): OutlineNode => ({ title, page, children: [] });
const BOOK: OutlineNode[] = [
  leaf('Table of Contents', 1),
  leaf('Act Naturally - E Chords', 2),
  leaf('My Own Tune', 3),
  leaf('Devil in Disguise - E', 4),
  leaf('Devil in Disguise - G', 5),
];
const READ: ReadResult = {
  pages: 6, hasText: false, sha256: '9'.repeat(64),
  guess: { title: { value: 'Country Book', source: 'fileName' } },
  outline: BOOK,
  fileTitle: { value: 'Country Book', source: 'fileName' },
};
const HOSTED = [{ title: 'Act Naturally', song_id: 'act-naturally', format: 'barstock' }] as SongSummary[];

function renderDialog(hostedRows: SongSummary[] = HOSTED, heldBooks: HeldBook[] = []) {
  render(
    <ImportPdfsDialog files={[new File(['%PDF-1.4'], FILE, { type: 'application/pdf' })]} instrument={null} shelf={[]}
      hostedRows={hostedRows} takenChartIds={new Set()}
      makeSetlist={vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})} onClose={vi.fn()}
      heldBooks={heldBooks} onRemoveBook={vi.fn(async () => {})} />,
  );
}

const row = () => screen.getByRole('group', { name: FILE });
const songs = () => within(row()).queryByRole('list', { name: '4 songs found in this PDF' });
const titleOf = (li: HTMLElement) => within(li).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;

beforeEach(() => {
  reading.results = new Map([[FILE, READ]]);
  storage.store = new InMemoryChartStore();
  storage.mutate = vi.fn((fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(storage.store));
});

describe('ImportPdfsDialog: a bookmarked song the catalog already has', () => {
  it('is left out with no way back in, the contents bookmark is no song, and Import takes the rest', async () => {
    renderDialog();
    await waitFor(() => expect(songs()).not.toBeNull());
    const entries = within(songs()!).getAllByRole('listitem');
    expect(entries.map((li) => titleOf(li).value)).toEqual([
      'Act Naturally - E Chords', 'My Own Tune', 'Devil in Disguise - E', 'Devil in Disguise - G',
    ]);
    expect(within(row()).queryByDisplayValue('Table of Contents')).toBeNull();
    expect(within(row()).getByText('1 song is left out: the catalog already has it.')).toBeTruthy();

    const [act, ...kept] = entries;
    expect(within(act).getByText(NOTE)).toBeTruthy();
    expect(titleOf(act).disabled).toBe(true);
    expect((within(act).getByRole('spinbutton', { name: 'From page' }) as HTMLInputElement).disabled).toBe(true);
    expect((within(act).getByRole('spinbutton', { name: 'To page' }) as HTMLInputElement).disabled).toBe(true);
    expect(within(act).queryByRole('button', { name: 'Include this song' })).toBeNull();
    for (const li of kept) {
      expect(within(li).queryByText(NOTE)).toBeNull();
      expect(titleOf(li).disabled).toBe(false);
    }

    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    expect(saved[0].entries.map((e) => [e.title, e.first, e.last])).toEqual([
      ['My Own Tune', 3, 3], ['Devil in Disguise - E', 4, 4], ['Devil in Disguise - G', 5, 6],
    ]);
  });

  it('with every song in the catalog, the PDF is left out, says why, and comes in only as one chart', async () => {
    renderDialog([...HOSTED, ...['My Own Tune', 'Devil in Disguise'].map((title) => ({ title, song_id: title, format: 'standard' }) as SongSummary)]);
    await waitFor(() => expect(songs()).not.toBeNull());
    expect(within(row()).getByText('The catalog already has every song in this PDF, so there is nothing to add.')).toBeTruthy();
    expect(within(row()).getByText('4 songs are left out: the catalog already has them.')).toBeTruthy();
    expect((within(row()).getByRole('button', { name: 'Include this file' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(row()).getByRole('switch', { name: 'Import as one chart' }));
    expect(within(row()).getByRole('button', { name: 'Leave this file out' })).toBeTruthy();
  });

  it('with every song in the catalog and an older PDF of its title held, offers neither Remove nor Keep both', async () => {
    const older: HeldBook = { id: 'old', title: 'Country Book', sha256: 'a'.repeat(64), songCount: 246, lineCount: 0 };
    renderDialog([...HOSTED, ...['My Own Tune', 'Devil in Disguise'].map((title) => ({ title, song_id: title, format: 'standard' }) as SongSummary)], [older]);
    await waitFor(() => expect(songs()).not.toBeNull());
    expect(within(row()).getByText('The catalog already has every song in this PDF, so there is nothing to add.')).toBeTruthy();
    expect(within(row()).queryByRole('button', { name: 'Remove the older one' })).toBeNull();
    expect(within(row()).queryByRole('button', { name: 'Keep both anyway' })).toBeNull();
  });
});


describe('ImportPdfsDialog: the catalog is not live yet', () => {
  const dialog = (hostedRows: SongSummary[], catalogStatus: CatalogStatus, onClose = vi.fn()) => (
    <ImportPdfsDialog files={[new File(['%PDF-1.4'], FILE, { type: 'application/pdf' })]} instrument={null} shelf={[]}
      hostedRows={hostedRows} catalogStatus={catalogStatus} takenChartIds={new Set()}
      makeSetlist={vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})} onClose={onClose}
      heldBooks={[]} onRemoveBook={vi.fn(async () => {})} />
  );

  beforeEach(() => { vi.mocked(readAndGuess).mockClear(); });

  it('holds the read while the catalog loads with no rows, then reads once and leaves a catalog song out', async () => {
    const { rerender } = render(dialog([], 'loading'));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(within(row()).getByText('Reading…')).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(readAndGuess).not.toHaveBeenCalled();
    expect(within(row()).getByText('Reading…')).toBeTruthy();

    rerender(dialog(HOSTED, 'live'));
    await waitFor(() => expect(songs()).not.toBeNull());
    expect(readAndGuess).toHaveBeenCalledTimes(1);
    expect(within(row()).getByText('1 song is left out: the catalog already has it.')).toBeTruthy();
    expect(screen.queryByText(copy.catalogUnavailable)).toBeNull();

    rerender(dialog(HOSTED, 'live'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(readAndGuess).toHaveBeenCalledTimes(1);
  });

  it('reads at once from a saved copy of the catalog, though the load goes on', async () => {
    render(dialog(HOSTED, 'loading'));
    await waitFor(() => expect(songs()).not.toBeNull());
    expect(readAndGuess).toHaveBeenCalledTimes(1);
    expect(within(row()).getByText('1 song is left out: the catalog already has it.')).toBeTruthy();
  });

  it('reads without the skip when the load ended with no rows, and says so', async () => {
    render(dialog([], 'unavailable'));
    await waitFor(() => expect(songs()).not.toBeNull());
    expect(readAndGuess).toHaveBeenCalledTimes(1);
    expect(within(songs()!).getAllByRole('listitem')).toHaveLength(4);
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(screen.getByText(copy.catalogUnavailable)).toBeTruthy();
  });

  it('closed before the catalog arrives, nothing is read', async () => {
    const onClose = vi.fn();
    const { unmount } = render(dialog([], 'loading', onClose));
    unmount();
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(readAndGuess).not.toHaveBeenCalled();
  });
});
