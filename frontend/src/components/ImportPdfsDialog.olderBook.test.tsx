// @vitest-environment jsdom
// A file of a held PDF's title in the import list (a PDF with many songs or one chart: ruled 2026-12-22): the same title
// with other bytes is left out with a note, Include is off, and "Remove the older one" asks, removes the held PDF and
// puts the row in. A file that only looks like a held PDF (a copy mark on its title) asks, with "Keep both anyway", and
// a second file of one title in the batch is "Same as" the first. The reader is mocked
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
/** The note on a row imported as one chart: both ways out, another title or removing that PDF. */
const TITLE_HELD = 'You have a PDF called Gig Book with 3 songs. Give this one another title, or remove that PDF first.';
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

function renderDialog(extra: { onRemoveBook?: ((book: HeldBook) => Promise<void>) | null; books?: HeldBook[]; files?: string[] } = {}) {
  const remove = extra.onRemoveBook === null ? undefined : extra.onRemoveBook ?? onRemoveBook;
  render(
    <ImportPdfsDialog files={(extra.files ?? [NEW_FILE]).map(pdf)} instrument={null} shelf={shelf} hostedRows={[]} takenChartIds={new Set()}
      makeSetlist={vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})} onClose={vi.fn()}
      heldBooks={extra.books ?? heldBooks} onRemoveBook={remove} onFollowBook={onFollowBook} />,
  );
}

const rowOf = (name: string) => screen.getByRole('group', { name });
const row = () => rowOf(NEW_FILE);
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
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy(), { timeout: 5000 });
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

  it('"Import as one chart" does not free it: still left out with the note and the remove (ruled 2026-12-22)', async () => {
    renderDialog();
    await waitFor(() => expect(within(row()).getByText(NOTE)).toBeTruthy());
    const asOne = () => within(row()).getByRole('switch', { name: 'Import as one chart' });
    fireEvent.click(asOne());
    // As one chart the note gives both ways out; the remove stays.
    expect(within(row()).getByText(TITLE_HELD)).toBeTruthy();
    expect(within(row()).queryByText(NOTE)).toBeNull();
    expect(includeButton()!.disabled).toBe(true);
    expect(leaveOutButton()).toBeNull();
    expect(removeButton()).not.toBeNull();
    expect(importButton(0).disabled).toBe(true);
    fireEvent.click(asOne());
    expect(within(row()).getByText(NOTE)).toBeTruthy();
    expect(includeButton()!.disabled).toBe(true);
  });

  it('a plain one-chart file of the held title is held back too, and its confirm says the lines will show as missing', async () => {
    reading.results.set(NEW_FILE, { pages: 1, hasText: true, sha256: NEW_SHA, guess: { title: { value: 'Gig Book', source: 'properties' } }, outline: null });
    renderDialog();
    await waitFor(() => expect(within(row()).getByText(TITLE_HELD)).toBeTruthy());
    expect(removeButton()).not.toBeNull();
    expect(includeButton()!.disabled).toBe(true);
    fireEvent.click(removeButton()!);
    expect(confirmSpy).toHaveBeenCalledWith(
      'Remove Gig Book and its 3 songs? The PDF moves to Drive Trash. 1 setlist line that opens its songs will show as missing.',
    );
    await waitFor(() => expect(leaveOutButton()).not.toBeNull());
    expect(within(row()).queryByText(TITLE_HELD)).toBeNull();
  });

  it('as one chart, "Remove the older one" asks with the lines showing as missing, then the row is in', async () => {
    renderDialog();
    await waitFor(() => expect(removeButton()).not.toBeNull());
    fireEvent.click(within(row()).getByRole('switch', { name: 'Import as one chart' }));
    fireEvent.click(removeButton()!);
    expect(confirmSpy).toHaveBeenCalledWith(
      'Remove Gig Book and its 3 songs? The PDF moves to Drive Trash. 1 setlist line that opens its songs will show as missing.',
    );
    await waitFor(() => expect(leaveOutButton()).not.toBeNull());
    expect(importButton(1).disabled).toBe(false);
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

describe('ImportPdfsDialog: a file that looks like a held PDF with many songs', () => {
  const NEAR_FILE = 'Gig Book (1).pdf';
  const LOOKS_LIKE = 'This looks like Gig Book, which you already have with 3 songs. Remove the older one to import this one.';
  const nearRow = () => rowOf(NEAR_FILE);
  const keepBothButton = () => within(nearRow()).queryByRole('button', { name: 'Keep both anyway' });
  const removeNear = () => within(nearRow()).queryByRole('button', { name: 'Remove the older one' });
  const includeNear = () => within(nearRow()).queryByRole('button', { name: 'Include this file' }) as HTMLButtonElement | null;

  beforeEach(() => {
    reading.results.set(NEAR_FILE, { ...BOOKMARKED, fileTitle: { value: 'Gig Book (1)', source: 'fileName' } });
  });

  it('is left out with the sentence, the remove and "Keep both anyway"; Include and Import are off', async () => {
    renderDialog({ files: [NEAR_FILE] });
    await waitFor(() => expect(within(nearRow()).getByText(LOOKS_LIKE)).toBeTruthy());
    expect(removeNear()).not.toBeNull();
    expect(keepBothButton()).not.toBeNull();
    expect(includeNear()!.disabled).toBe(true);
    expect(importButton(0).disabled).toBe(true);
  });

  it('an exact title never offers "Keep both anyway"', async () => {
    renderDialog();
    await waitFor(() => expect(within(row()).getByText(NOTE)).toBeTruthy());
    expect(within(row()).queryByRole('button', { name: 'Keep both anyway' })).toBeNull();
  });

  it('"Keep both anyway" includes the row, clears the note, and Import saves it beside the older PDF', async () => {
    renderDialog({ files: [NEAR_FILE] });
    await waitFor(() => expect(keepBothButton()).not.toBeNull());
    fireEvent.click(keepBothButton()!);
    expect(within(nearRow()).queryByText(LOOKS_LIKE)).toBeNull();
    expect(keepBothButton()).toBeNull();
    expect(within(nearRow()).getByRole('button', { name: 'Leave this file out' })).toBeTruthy();
    expect(onRemoveBook).not.toHaveBeenCalled();
    fireEvent.click(importButton(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy(), { timeout: 5000 });
    const saved = await storage.store.listCollections();
    expect(saved.map((c) => c.title).sort()).toEqual(['Gig Book', 'Gig Book (1)']);
  });

  it('"Remove the older one" asks, removes it, includes the row, and the kept lines still follow the import', async () => {
    renderDialog({ files: [NEAR_FILE] });
    await waitFor(() => expect(removeNear()).not.toBeNull());
    fireEvent.click(removeNear()!);
    expect(confirmSpy).toHaveBeenCalledWith(QUESTION);
    await waitFor(() => expect(within(nearRow()).getByRole('button', { name: 'Leave this file out' })).toBeTruthy());
    expect(within(nearRow()).queryByText(LOOKS_LIKE)).toBeNull();
    fireEvent.click(importButton(1));
    await screen.findByRole('button', { name: 'Done' }, { timeout: 5000 });
    await waitFor(() => expect(onFollowBook).toHaveBeenCalledTimes(1));
    expect(onFollowBook.mock.calls[0][0].oldCollectionId).toBe(older.id);
  });

  it('another title clears the hold, and Include works again', async () => {
    renderDialog({ files: [NEAR_FILE] });
    await waitFor(() => expect(within(nearRow()).getByText(LOOKS_LIKE)).toBeTruthy());
    fireEvent.change(within(nearRow()).getAllByRole('textbox', { name: 'Title' })[0], { target: { value: 'Gig Book 2026' } });
    expect(within(nearRow()).queryByText(LOOKS_LIKE)).toBeNull();
    expect(keepBothButton()).toBeNull();
    expect(includeNear()!.disabled).toBe(false);
    fireEvent.click(includeNear()!);
    expect(importButton(1).disabled).toBe(false);
  });

  it('a held PDF of an unlike title is no question', async () => {
    renderDialog({ files: [NEAR_FILE], books: [{ ...heldBooks[0], title: 'Other Book' }] });
    await waitFor(() => expect(within(nearRow()).getByText('2 songs found in this PDF')).toBeTruthy());
    expect(within(nearRow()).queryByText(LOOKS_LIKE)).toBeNull();
  });
});

describe('ImportPdfsDialog: a file held only by its songs', () => {
  const TEN = ['Jolene', 'Crazy', 'Wagon Wheel', 'Wave', 'Corcovado', 'Blue Bossa', 'All of Me', 'Misty', 'Ipanema', 'Autumn Leaves'];
  const REAL: HeldBook = {
    id: 'real', title: 'Real Book', sha256: OLD_SHA, songCount: 10, lineCount: 0, songTitleKeys: TEN.map((t) => t.toLowerCase()),
  };
  const FAKES = 'My Fakes.pdf';
  const LOOKS_LIKE_REAL = 'This looks like Real Book, which you already have with 10 songs. Remove the older one to import this one.';

  beforeEach(() => {
    reading.results.set(FAKES, {
      pages: 12, hasText: true, sha256: NEW_SHA, guess: {},
      outline: TEN.slice(0, 8).map((title, i): OutlineNode => ({ title, page: i + 2, children: [] })),
      fileTitle: { value: 'My Fakes', source: 'fileName' },
    });
  });

  it('turned into one chart it is put back in with no note; as its songs again it is held again', async () => {
    renderDialog({ files: [FAKES], books: [REAL] });
    const fakes = () => rowOf(FAKES);
    await waitFor(() => expect(within(fakes()).getByText(LOOKS_LIKE_REAL)).toBeTruthy());
    expect(importButton(0).disabled).toBe(true);
    const asOne = () => within(fakes()).getByRole('switch', { name: 'Import as one chart' });
    fireEvent.click(asOne());
    expect(within(fakes()).queryByText(LOOKS_LIKE_REAL)).toBeNull();
    expect(within(fakes()).getByRole('button', { name: 'Leave this file out' })).toBeTruthy();
    expect(importButton(1).disabled).toBe(false);
    fireEvent.click(asOne());
    expect(within(fakes()).getByText(LOOKS_LIKE_REAL)).toBeTruthy();
    expect(importButton(0).disabled).toBe(true);
  });
});

describe('ImportPdfsDialog: "Remove the older one" on one of two rows held by one PDF', () => {
  const NEAR_FILE = 'Gig Book (1).pdf';

  it('frees the other row too: both are in and Import takes both', async () => {
    reading.results.set(NEAR_FILE, { ...BOOKMARKED, sha256: 'c'.repeat(64), fileTitle: { value: 'Gig Book (1)', source: 'fileName' } });
    renderDialog({ files: [NEW_FILE, NEAR_FILE] });
    const nearRow = () => rowOf(NEAR_FILE);
    await waitFor(() => expect(within(nearRow()).getByRole('button', { name: 'Keep both anyway' })).toBeTruthy());
    expect(removeButton()).not.toBeNull();
    fireEvent.click(removeButton()!);
    await waitFor(() => expect(leaveOutButton()).not.toBeNull());
    expect(within(nearRow()).getByRole('button', { name: 'Leave this file out' })).toBeTruthy();
    expect(within(nearRow()).queryByRole('button', { name: 'Include this file' })).toBeNull();
    expect(importButton(2).disabled).toBe(false);
  });
});

describe('ImportPdfsDialog: two files of one title in the batch', () => {
  const FIRST = 'Standards.pdf';
  const SECOND = 'Standards Again.pdf';
  const SAME_AS = 'Same as Standards.pdf';
  const standards = (sha: string): ReadResult => ({
    pages: 6, hasText: true, sha256: sha, guess: {}, outline: OUTLINE, fileTitle: { value: 'Standards', source: 'fileName' },
  });

  beforeEach(() => {
    reading.results.set(FIRST, standards('c'.repeat(64)));
    reading.results.set(SECOND, standards('d'.repeat(64)));
  });

  it('the second shows "Same as" and is left out; only the first is imported', async () => {
    renderDialog({ files: [FIRST, SECOND], books: [] });
    await waitFor(() => expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy());
    expect(within(rowOf(FIRST)).queryByText(SAME_AS, { exact: false })).toBeNull();
    expect(within(rowOf(SECOND)).getByRole('button', { name: 'Include this file' })).toBeTruthy();
    fireEvent.click(importButton(1));
    await screen.findByRole('button', { name: 'Done' }, { timeout: 5000 });
    // The held Gig Book is there already; of the two Standards files only the first was saved.
    expect((await storage.store.listCollections()).map((c) => c.title).sort()).toEqual(['Gig Book', 'Standards']);
  });

  it('leaving out the first frees the second', async () => {
    renderDialog({ files: [FIRST, SECOND], books: [] });
    await waitFor(() => expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy());
    fireEvent.click(within(rowOf(FIRST)).getByRole('button', { name: 'Leave this file out' }));
    expect(within(rowOf(SECOND)).queryByText(SAME_AS, { exact: false })).toBeNull();
    fireEvent.click(within(rowOf(SECOND)).getByRole('button', { name: 'Include this file' }));
    expect(importButton(1).disabled).toBe(false);
  });

  it('another title for the second clears the note', async () => {
    renderDialog({ files: [FIRST, SECOND], books: [] });
    await waitFor(() => expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy());
    fireEvent.change(within(rowOf(SECOND)).getAllByRole('textbox', { name: 'Title' })[0], { target: { value: 'Standards Two' } });
    expect(within(rowOf(SECOND)).queryByText(SAME_AS, { exact: false })).toBeNull();
  });

  it('"Import as one chart" on and off on the second leaves it out with "Same as" showing; Import stays on the first', async () => {
    renderDialog({ files: [FIRST, SECOND], books: [] });
    await waitFor(() => expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy());
    const asOne = () => within(rowOf(SECOND)).getByRole('switch', { name: 'Import as one chart' });
    for (let times = 0; times < 2; times += 1) {
      fireEvent.click(asOne());
      expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy();
      expect(within(rowOf(SECOND)).getByRole('button', { name: 'Include this file' })).toBeTruthy();
      expect(within(rowOf(SECOND)).queryByRole('button', { name: 'Leave this file out' })).toBeNull();
      expect(importButton(1).disabled).toBe(false);
    }
  });

  it('marking the songs of a second file with no bookmarks leaves it out with "Same as" showing', async () => {
    reading.results.set(SECOND, {
      pages: 6, hasText: true, sha256: 'd'.repeat(64), guess: { title: { value: 'Standards', source: 'properties' } }, outline: null, fileTitle: { value: 'Standards', source: 'fileName' },
    });
    renderDialog({ files: [FIRST, SECOND], books: [] });
    await waitFor(() => expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy());
    fireEvent.click(within(rowOf(SECOND)).getByRole('button', { name: 'Mark the songs in this PDF' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stub done' }));
    expect(within(rowOf(SECOND)).getByText(SAME_AS, { exact: false })).toBeTruthy();
    expect(within(rowOf(SECOND)).getByRole('button', { name: 'Include this file' })).toBeTruthy();
    expect(importButton(1).disabled).toBe(false);
  });
});

describe('ImportPdfsDialog: the kept setlist lines follow the new file once it is saved', () => {
  /** The older PDF's songs as the shelf held them before the remove. */
  const OLD_ENTRIES = [
    { id: 'e1', title: 'Jolene', first: 1, last: 2 },
    { id: 'e2', title: 'Crazy', first: 3, last: 3 },
    { id: 'e3', title: 'Wagon Wheel', first: 4, last: 5 },
  ];
  const doneButton = () => screen.findByRole('button', { name: 'Done' }, { timeout: 5000 });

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
    // With no held PDF the row is in from the first render, while its file is still being read, and Import is off
    // until the read lands. "Leave this file out" showing says nothing of the read: wait for Import itself.
    await waitFor(() => expect(importButton(1).disabled).toBe(false));
    fireEvent.click(importButton(1));
    await doneButton();
    expect(await storage.store.listCollections()).toHaveLength(2);
    expect(onFollowBook).not.toHaveBeenCalled();
  });
});
