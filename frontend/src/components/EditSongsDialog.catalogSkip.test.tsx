// @vitest-environment jsdom
// "Edit songs in this PDF" with the real contents editor and a hosted catalog: a newly marked song the catalog already
// has is shown left out and is not saved; a song already in the PDF's list never is. The mocks are those of
// EditSongsDialog.realEditor.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { SongSummary } from '@/types/catalog';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { __resetDialogStack } from '@/utils/dialogStack';

const h = vi.hoisted(() => ({
  store: null as unknown as import('@/storage/chartStore').InMemoryChartStore | null,
  setlists: [] as import('@/types/setlist').Setlist[],
  rewrite: vi.fn(),
  repoint: vi.fn(),
  loadDoc: vi.fn(),
}));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ store: h.store, mutate: (fn: (s: unknown) => Promise<unknown>) => fn(h.store) }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: h.setlists }) }));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ publisher: { slug: 'nico' }, loading: false, error: null }),
}));
vi.mock('@/services/setlistFirestoreService', () => ({
  rewriteCollectionLines: (...args: unknown[]) => h.rewrite(...args),
  repointCollectionLines: (...args: unknown[]) => h.repoint(...args),
}));
// No row is near the viewport, so no thumbnail is drawn: the marks are what is under test.
vi.mock('@/hooks/useNearViewport', () => ({ useNearViewport: () => false }));
vi.mock('@/services/pdfPageThumb', () => ({
  loadThumbDoc: (...args: unknown[]) => h.loadDoc(...args),
  drawPageThumb: vi.fn(() => ({ done: Promise.resolve(), cancel: () => {} })),
}));

import { EditSongsDialog } from './EditSongsDialog';

const WHOLE_STEP = 'Setlist lines that open this PDF as one chart';

function setlist(id: string, ownerId: string, items: SetlistItem[]): Setlist {
  return { id, name: id, ownerId, shares: [], createdAt: new Date(0), updatedAt: new Date(0), items };
}

const NOTE = 'Left out: the catalog already has this song.';
const ALL = 'The catalog already has every song marked here, so there is nothing to add. Mark a song it does not have.';
const HOSTED = [
  { title: 'Lush Life', song_id: 'lush-life', format: 'standard' },
  { title: 'Act Naturally', song_id: 'act-naturally', format: 'barstock' },
] as SongSummary[];

async function open(row: SongSummary) {
  const onSaved = vi.fn();
  render(<EditSongsDialog chart={row} pdfUrl="blob:whole-pdf" shelf={[row]} hostedRows={HOSTED} takenChartIds={new Set()} onClose={vi.fn()} onSaved={onSaved} />);
  await waitFor(() => expect(document.querySelector('[data-song-key], input[type="search"]')).not.toBeNull());
  await act(async () => { await Promise.resolve(); });
  return { onSaved };
}

/** A 6-page one-chart PDF; `lines` are the owner's setlist lines that open it whole. */
async function oneChart(lines = 0) {
  const chart = await h.store!.uploadPdf('Gig Book', new Blob(['%PDF-1'], { type: 'application/pdf' }), {
    sha256: 'h-one', writtenFor: 'Eb', publisherSlug: 'nico',
  });
  h.setlists = lines === 0 ? [] : [
    setlist('Friday', 'u1', [{ id: 'i1', songTitle: 'Gig Book', songID: `drv:${chart.id}`, position: 0, notes: null }]),
  ];
  return { title: 'Gig Book', format: 'pdf-upload', song_id: `drv:${chart.id}`, pdf_file_id: chart.id } as SongSummary;
}

const titleBox = (n: number) => screen.getByRole('textbox', { name: `Title of the song that starts on page ${n}` }) as HTMLInputElement;
/** The editor's row of the song that starts on page `n`. */
const pageRow = (n: number) => titleBox(n).closest('li') as HTMLElement;
/** Adds a song from the editor's add row. */
const mark = (n: number, title: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Title of the new song' }), { target: { value: title } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Page' }), { target: { value: String(n) } });
  fireEvent.click(screen.getByRole('button', { name: 'Add a song' }));
};
const saveButton = () => screen.getByRole('button', { name: 'Save songs' }) as HTMLButtonElement;

beforeEach(() => {
  h.store = new InMemoryChartStore();
  h.setlists = [];
  h.rewrite.mockReset();
  h.rewrite.mockResolvedValue(undefined);
  h.repoint.mockReset();
  h.repoint.mockResolvedValue(undefined);
  h.loadDoc.mockReset();
  h.loadDoc.mockResolvedValue({
    numPages: 6,
    pageSize: async () => ({ widthPt: 612, heightPt: 792 }),
    destroy: async () => {},
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); __resetDialogStack(); });

describe('EditSongsDialog: a marked song the catalog already has', () => {
  it('splitting a one-chart PDF, shows it left out and saves only the other songs', async () => {
    const { onSaved } = await open(await oneChart());
    mark(1, 'Lush Life - Db Chords');
    mark(3, 'My Own Tune');
    mark(5, 'Desafinado');
    expect(within(pageRow(1)).getByText(NOTE)).toBeTruthy();
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    expect(screen.getByText('1 song is left out: the catalog already has it.')).toBeTruthy();

    fireEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const saved = await h.store!.listCollections();
    expect(saved).toHaveLength(1);
    // The left-out song is in no list; the songs after it keep their own pages.
    expect(saved[0].entries.map((e) => [e.title, e.first, e.last])).toEqual([['My Own Tune', 3, 4], ['Desafinado', 5, 6]]);
  });

  it('is not a choice for the setlist lines that opened the PDF whole', async () => {
    const { onSaved } = await open(await oneChart(1));
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    mark(2, 'Lush Life - Db Chords');
    mark(4, 'My Own Tune');
    fireEvent.click(saveButton());

    expect(await screen.findByRole('heading', { name: WHOLE_STEP })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'My Own Tune pp. 4–6' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /Lush Life/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'My Own Tune pp. 4–6' }));
    fireEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(split.mock.calls[0][1]).toEqual([{ title: 'My Own Tune', first: 4, last: 6 }]);
  });

  it('with every marked song in the catalog, does not offer "Save songs" and says why', async () => {
    await open(await oneChart());
    mark(1, 'Lush Life - Db Chords');
    mark(4, 'Act Naturally - E Chords');
    expect(screen.getByText('2 songs are left out: the catalog already has them.')).toBeTruthy();
    expect(screen.getByText(ALL)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it('never leaves out a song already saved in the PDF\'s list; a new one beside it is left out and still bounds it', async () => {
    const collection = await h.store!.saveCollection({
      title: 'Real Book', file: new Blob(['%PDF-many'], { type: 'application/pdf' }), sha256: 'h-many', pages: 6,
      writtenFor: 'Bb', publisherSlug: 'nico',
      entries: [{ title: 'Lush Life', first: 1, last: 3 }, { title: 'Wave', first: 4, last: 6 }],
    });
    const [lush, wave] = collection.entries;
    const row = {
      title: 'Wave', format: 'pdf-upload', song_id: `drv:${collection.id}#p4-6.${wave.id}`, pdf_file_id: collection.id,
      pdf_pages: { first: 4, last: 6 }, collection_id: collection.id, collection_title: 'Real Book', collection_entry_id: wave.id,
    } as SongSummary;
    const { onSaved } = await open(row);
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(screen.queryByText(/left out/)).toBeNull();

    mark(3, 'Act Naturally - E Chords');
    expect(within(pageRow(3)).getByText(NOTE)).toBeTruthy();
    expect(within(pageRow(1)).queryByText(NOTE)).toBeNull();
    expect(screen.getByText('1 song is left out: the catalog already has it.')).toBeTruthy();

    fireEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const after = (await h.store!.listCollections())[0];
    expect(after.entries.map((e) => [e.id, e.title, e.first, e.last])).toEqual([
      [lush.id, 'Lush Life', 1, 2], [wave.id, 'Wave', 4, 6],
    ]);
  });
});
