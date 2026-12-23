// @vitest-environment jsdom
// A newer file of a held PDF with many songs in the import list: the same title with other bytes is left out with a
// note, Include is off, and "Remove the older one" asks, removes the held PDF and puts the row in. The reader is mocked
// per file name, the editor is a stub and the store is an InMemoryChartStore, as in ImportPdfsDialog.markSongs.test.tsx.
// Once the new file is saved as its songs, `onFollowBook` is handed the removed PDF's id and songs with the saved one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import { collectionEntryToSummary } from '@/storage/catalogMergeLogic';
import type { CollectionEntry, StoredCollection } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';
import { removeBook } from '@/services/removeBook';
import type { SongSummary } from '@/types/catalog';
import type { Setlist } from '@/types/setlist';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';
import { heldBooksOfShelf, type HeldBook } from '@/utils/removeBookLogic';
import type { ContentsEditorDialogProps } from './ContentsEditorDialog';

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
  mutate: null as unknown as <T>(fn: (s: import('@/storage/chartStore').ChartStore) => Promise<T>) => Promise<T>,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ publisher: { slug: 'nico' }, loading: false, error: null }),
}));
vi.mock('@/services/pdfFacts', () => ({
  readPdfFacts: vi.fn(async () => ({ sha256: 'b'.repeat(64), pages: 6 })),
}));

/** The editor, as the list sees it: a button that finishes with two songs. */
vi.mock('./ContentsEditorDialog', () => ({
  ContentsEditorDialog: (props: ContentsEditorDialogProps) => (
    <div role="dialog" aria-label="Contents editor stub">
      <button
        type="button"
        onClick={() =>
          ((songs: Parameters<ContentsEditorDialogProps['onDone']>[0], pages: number) => props.onDone(songs, pages, songs))(
            [
              { key: 'k1', title: 'Wave', first: 2, last: 3 },
              { key: 'k2', title: 'Corcovado', first: 4, last: 6 },
            ],
            6,
          )}
      >
        Stub done
      </button>
    </div>
  ),
}));

import { ImportPdfsDialog } from './ImportPdfsDialog';

const NEW_FILE = 'Gig Book.pdf';
const OLD_SHA = 'a'.repeat(64);
const NEW_SHA = 'b'.repeat(64);
const OUTLINE: OutlineNode[] = [
  { title: 'All of Me - C', page: 2, children: [] },
  { title: 'Blue Bossa', page: 4, children: [] },
];
/** The newer file: bookmarked, titled "Gig Book" by its name, other bytes than the held one. */
const BOOKMARKED: ReadResult = {
  pages: 6, hasText: true, sha256: NEW_SHA,
  guess: { title: { value: 'Wave', source: 'pageCredit' } },
  outline: OUTLINE,
  fileTitle: { value: 'Gig Book', source: 'fileName' },
};

const NOTE = 'You have an older Gig Book with 3 songs. Remove it to import this one.';
const QUESTION =
  'Remove Gig Book and its 3 songs? The PDF moves to Drive Trash. 1 setlist line that opens its songs will follow the new PDF by song title if you import it now.';

function pdf(name: string): File {
  return new File(['%PDF-1.4'], name, { type: 'application/pdf' });
}

let older: StoredCollection;
let shelf: SongSummary[];
let heldBooks: HeldBook[];
let onRemoveBook: ReturnType<typeof vi.fn<(book: HeldBook) => Promise<void>>>;
let confirmSpy: ReturnType<typeof vi.fn<(text?: string) => boolean>>;
type Follow = { oldCollectionId: string; oldEntries: readonly CollectionEntry[]; saved: StoredCollection };
let onFollowBook: ReturnType<typeof vi.fn<(follow: Follow) => void>>;

function renderDialog(extra: { onRemoveBook?: ((book: HeldBook) => Promise<void>) | null; books?: HeldBook[] } = {}) {
  const remove = extra.onRemoveBook === null ? undefined : extra.onRemoveBook ?? onRemoveBook;
  render(
    <ImportPdfsDialog files={[pdf(NEW_FILE)]} instrument={null} shelf={shelf} hostedRows={[]} takenChartIds={new Set()}
      makeSetlist={vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})} onClose={vi.fn()}
      heldBooks={extra.books ?? heldBooks} onRemoveBook={remove} onFollowBook={onFollowBook} />,
  );
}

const row = () => screen.getByRole('group', { name: NEW_FILE });
const removeButton = () => within(row()).queryByRole('button', { name: 'Remove the older one' });
const includeButton = () => within(row()).queryByRole('button', { name: 'Include this file' }) as HTMLButtonElement | null;
const leaveOutButton = () => within(row()).queryByRole('button', { name: 'Leave this file out' });
const importButton = (count: number) => screen.getByRole('button', { name: `Import ${count}` }) as HTMLButtonElement;

beforeEach(async () => {
  reading.results = new Map<string, unknown>([[NEW_FILE, BOOKMARKED]]);
  storage.store = new InMemoryChartStore();
  storage.mutate = (fn) => fn(storage.store);
  older = await storage.store.saveCollection({
    title: 'Gig Book', file: new Blob(['old']), sha256: OLD_SHA, pages: 5, writtenFor: 'C',
    entries: [
      { title: 'Jolene', first: 1, last: 2 },
      { title: 'Crazy', first: 3, last: 3 },
      { title: 'Wagon Wheel', first: 4, last: 5 },
    ],
  });
  shelf = older.entries.map((e) => collectionEntryToSummary(older, e, 'me'));
  const setlists = [{
    id: 's1', name: 'Friday', ownerId: 'me', shares: [], createdAt: new Date(0), updatedAt: new Date(0),
    items: [{ id: 'i1', songTitle: 'Crazy', songID: shelf[1].song_id, position: 0, notes: null }],
  }] satisfies Setlist[];
  heldBooks = heldBooksOfShelf(shelf, setlists, 'me');
  onRemoveBook = vi.fn((book: HeldBook) => removeBook({ collectionId: book.id, mutate: storage.mutate }));
  onFollowBook = vi.fn();
  confirmSpy = vi.fn(() => true);
  vi.stubGlobal('confirm', confirmSpy);
  URL.createObjectURL = vi.fn(() => 'blob:test/0');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ImportPdfsDialog: a newer file of a held PDF with many songs', () => {
  it('arrives left out with the note; Include and Import are off', async () => {
    renderDialog();
    await waitFor(() => expect(within(row()).getByText(NOTE)).toBeTruthy());
    expect(includeButton()!.disabled).toBe(true);
    expect(leaveOutButton()).toBeNull();
    expect(importButton(0).disabled).toBe(true);
    expect(removeButton()).not.toBeNull();
  });

  it('"Remove the older one" asks, removes the held PDF, includes the row, and Import saves the new one alone', async () => {
    renderDialog();
    await waitFor(() => expect(removeButton()).not.toBeNull());
    fireEvent.click(removeButton()!);
    expect(confirmSpy).toHaveBeenCalledWith(QUESTION);
    expect(onRemoveBook).toHaveBeenCalledTimes(1);
    expect(onRemoveBook.mock.calls[0][0].id).toBe(older.id);

    // The shelf this test hands the list never changes: the list itself forgets the removed PDF.
    await waitFor(() => expect(leaveOutButton()).not.toBeNull());
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(removeButton()).toBeNull();
    expect((await storage.store.listCollections()).map((c) => c.id)).not.toContain(older.id);

    fireEvent.click(importButton(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ title: 'Gig Book', sha256: NEW_SHA });
    expect(saved[0].entries.map((e) => e.title)).toEqual(['All of Me', 'Blue Bossa']);
  });

  it('a declined question removes nothing and leaves the row out', async () => {
    confirmSpy.mockReturnValue(false);
    renderDialog();
    await waitFor(() => expect(removeButton()).not.toBeNull());
    fireEvent.click(removeButton()!);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onRemoveBook).not.toHaveBeenCalled();
    expect(within(row()).getByText(NOTE)).toBeTruthy();
    expect(includeButton()!.disabled).toBe(true);
  });

  it('a failed remove says why and leaves the row out with its note', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderDialog({ onRemoveBook: vi.fn(async () => { throw new Error('boom'); }) });
    await waitFor(() => expect(removeButton()).not.toBeNull());
    fireEvent.click(removeButton()!);
    await waitFor(() => expect(within(row()).getByRole('alert').textContent).toBe("Couldn't remove the PDF: try again."));
    expect(within(row()).getByText(NOTE)).toBeTruthy();
    expect(includeButton()!.disabled).toBe(true);
    expect((await storage.store.listCollections()).map((c) => c.id)).toEqual([older.id]);
    error.mockRestore();
  });

  it('another title for the row clears the note, and Include works again', async () => {
    renderDialog();
    await waitFor(() => expect(within(row()).getByText(NOTE)).toBeTruthy());
    fireEvent.change(within(row()).getAllByRole('textbox', { name: 'Title' })[0], { target: { value: 'Gig Book 2026' } });
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(removeButton()).toBeNull();
    expect(includeButton()!.disabled).toBe(false);
    fireEvent.click(includeButton()!);
    expect(leaveOutButton()).not.toBeNull();
    expect(importButton(1).disabled).toBe(false);
  });

  it('"Import as one chart" makes it a chart: in, with no note; back as its songs it is left out again', async () => {
    renderDialog();
    await waitFor(() => expect(within(row()).getByText(NOTE)).toBeTruthy());
    const asOne = () => within(row()).getByRole('switch', { name: 'Import as one chart' });
    fireEvent.click(asOne());
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(leaveOutButton()).not.toBeNull();
    fireEvent.click(asOne());
    expect(within(row()).getByText(NOTE)).toBeTruthy();
    expect(includeButton()!.disabled).toBe(true);
  });

  it('a PDF with no bookmarks is one chart until its songs are marked; then the older PDF leaves it out', async () => {
    reading.results.set(NEW_FILE, { ...BOOKMARKED, outline: null });
    renderDialog();
    const mark = () => within(row()).getByRole('button', { name: 'Mark the songs in this PDF' });
    await waitFor(() => expect(mark()).toBeTruthy());
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(leaveOutButton()).not.toBeNull();
    fireEvent.click(mark());
    fireEvent.click(await screen.findByRole('button', { name: 'Stub done' }));
    expect(within(row()).getByText(NOTE)).toBeTruthy();
    expect(includeButton()!.disabled).toBe(true);
    expect(removeButton()).not.toBeNull();
  });

  it('with no held PDF of the title the row is in, as before', async () => {
    renderDialog({ books: [] });
    await waitFor(() => expect(within(row()).getByText('2 songs found in this PDF')).toBeTruthy());
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(leaveOutButton()).not.toBeNull();
  });

  it('shows the note without the button when the parent gives no way to remove', async () => {
    renderDialog({ onRemoveBook: null });
    await waitFor(() => expect(within(row()).getByText(NOTE)).toBeTruthy());
    expect(removeButton()).toBeNull();
  });
});

describe('ImportPdfsDialog: the kept setlist lines follow the new file once it is saved', () => {
  /** The older PDF's songs as the shelf held them before the remove. */
  const OLD_ENTRIES = [
    { id: 'e1', title: 'Jolene', first: 1, last: 2 },
    { id: 'e2', title: 'Crazy', first: 3, last: 3 },
    { id: 'e3', title: 'Wagon Wheel', first: 4, last: 5 },
  ];
  const doneButton = () => screen.findByRole('button', { name: 'Done' });

  async function removeTheOlder() {
    renderDialog();
    await waitFor(() => expect(removeButton()).not.toBeNull());
    fireEvent.click(removeButton()!);
    await waitFor(() => expect(leaveOutButton()).not.toBeNull());
  }

  it('hands over the removed PDF, its songs as they were, and the saved new PDF, once', async () => {
    expect(older.entries.map(({ id, title, first, last }) => ({ id, title, first, last }))).toEqual(OLD_ENTRIES);
    await removeTheOlder();
    expect(onFollowBook).not.toHaveBeenCalled();
    fireEvent.click(importButton(1));
    await doneButton();
    await waitFor(() => expect(onFollowBook).toHaveBeenCalledTimes(1));
    const [saved] = await storage.store.listCollections();
    expect(saved.sha256).toBe(NEW_SHA);
    expect(onFollowBook).toHaveBeenCalledWith({ oldCollectionId: older.id, oldEntries: OLD_ENTRIES, saved });
  });

  it('is not asked when the row is imported as one chart', async () => {
    await removeTheOlder();
    fireEvent.click(within(row()).getByRole('switch', { name: 'Import as one chart' }));
    fireEvent.click(importButton(1));
    await doneButton();
    expect(await storage.store.listCharts()).toHaveLength(1);
    expect(onFollowBook).not.toHaveBeenCalled();
  });

  it('is not asked when the import of the row fails; a retry that saves it asks then, once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await removeTheOlder();
    const save = vi.spyOn(storage.store, 'saveCollection').mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(importButton(1));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(save).toHaveBeenCalledTimes(1);
    expect(onFollowBook).not.toHaveBeenCalled();

    fireEvent.click(retry);
    await waitFor(() => expect(onFollowBook).toHaveBeenCalledTimes(1));
    const [saved] = await storage.store.listCollections();
    expect(onFollowBook).toHaveBeenCalledWith({ oldCollectionId: older.id, oldEntries: OLD_ENTRIES, saved });
    await doneButton();
    expect(onFollowBook).toHaveBeenCalledTimes(1);
    error.mockRestore();
    warn.mockRestore();
  });

  it('is not asked for a row that had no older PDF removed', async () => {
    renderDialog({ books: [] });
    await waitFor(() => expect(leaveOutButton()).not.toBeNull());
    fireEvent.click(importButton(1));
    await doneButton();
    expect(await storage.store.listCollections()).toHaveLength(2);
    expect(onFollowBook).not.toHaveBeenCalled();
  });
});
