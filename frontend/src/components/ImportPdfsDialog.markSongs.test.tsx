// @vitest-environment jsdom
// "Mark the songs in this PDF" in the import list: a PDF with no bookmarks gets the button, the contents editor (mocked
// here to a stub) hands back the songs, and the row becomes a PDF with many songs that Import saves as one. The reader
// is mocked per file name and the store is an InMemoryChartStore, as in ImportPdfsDialog.collection.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';
import type { SongSummary } from '@/types/catalog';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';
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
  mutate: null as unknown as ReturnType<typeof vi.fn>,
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ publisher: { slug: 'nico' }, loading: false, error: null }),
}));
vi.mock('@/services/pdfFacts', () => ({
  readPdfFacts: vi.fn(async () => ({ sha256: 'c'.repeat(64), pages: 6 })),
}));

/** The editor, as the list sees it: what it was given, and a button that finishes with two songs. */
const editorProps = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('./ContentsEditorDialog', () => ({
  ContentsEditorDialog: (props: ContentsEditorDialogProps) => {
    editorProps.calls.push(props);
    return (
      <div role="dialog" aria-label="Contents editor stub">
        <p>{`title: ${props.pdfTitle}`}</p>
        <p>{`seeds: ${props.seeds.length}`}</p>
        <p>{`done label: ${props.doneLabel}`}</p>
        <button type="button" onClick={props.onCancel}>Stub cancel</button>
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
    );
  },
}));

import { ImportPdfsDialog } from './ImportPdfsDialog';

const PLAIN = 'Gig Book.pdf';
const BOOKMARKED = 'Standards Vol 1.pdf';
const ONE_PAGE = 'One Page.pdf';
/** The same bytes as PLAIN under another name. */
const COPY = 'Gig Book copy.pdf';

const OUTLINE: OutlineNode[] = [
  { title: 'All of Me - C', page: 2, children: [] },
  { title: 'Blue Bossa', page: 4, children: [] },
];
const NO_OUTLINE: ReadResult = {
  pages: 6, hasText: true, sha256: '8'.repeat(64),
  guess: { title: { value: 'Wave', source: 'pageCredit' } },
  outline: null,
  fileTitle: { value: 'Gig Book', source: 'fileName' },
};

function pdf(name: string): File {
  return new File(['%PDF-1.4'], name, { type: 'application/pdf' });
}

/** A PDF in the person's charts with the same bytes as PLAIN. */
const HELD_SAME_BYTES = {
  title: 'Something Else', format: 'pdf-upload', song_id: 'drv:held', chart_sha256: NO_OUTLINE.sha256,
} as SongSummary;
/** A PDF in the person's charts titled as PLAIN's page 1 reads ("Wave"), with other bytes. */
const HELD_SAME_TITLE = {
  title: 'Wave', format: 'pdf-upload', song_id: 'drv:wave', chart_sha256: 'f'.repeat(64),
} as SongSummary;

function renderDialog(files: File[], extra: { markSongsOnRead?: boolean; shelf?: SongSummary[] } = {}) {
  const { shelf = [], ...rest } = extra;
  render(
    <ImportPdfsDialog files={files} instrument={null} shelf={shelf} hostedRows={[]} takenChartIds={new Set()}
      makeSetlist={vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})} onClose={vi.fn()} {...rest} />,
  );
}

const row = (name: string) => screen.getByRole('group', { name });
const markButton = (name: string) => within(row(name)).queryByRole('button', { name: 'Mark the songs in this PDF' });
const stub = () => screen.queryByRole('dialog', { name: 'Contents editor stub' });
/** Clicks the row's button and finds the editor's stub. */
async function openEditor(name: string) {
  fireEvent.click(markButton(name)!);
  await screen.findByRole('dialog', { name: 'Contents editor stub' });
}

const urls = { created: [] as string[], revoked: [] as string[] };

beforeEach(() => {
  reading.results = new Map<string, unknown>([
    [PLAIN, NO_OUTLINE],
    [BOOKMARKED, { ...NO_OUTLINE, outline: OUTLINE, fileTitle: { value: 'Standards Vol 1', source: 'fileName' } }],
    [ONE_PAGE, { ...NO_OUTLINE, pages: 1 }],
    [COPY, NO_OUTLINE],
  ]);
  storage.store = new InMemoryChartStore();
  storage.mutate = vi.fn((fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(storage.store));
  editorProps.calls = [];
  urls.created = [];
  urls.revoked = [];
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:test/${urls.created.length}`;
    urls.created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => { urls.revoked.push(url); });
});

afterEach(() => {
  cleanup();
});

describe('ImportPdfsDialog: marking the songs of a PDF', () => {
  it('offers the button on a read PDF with no bookmarks and on no other row', async () => {
    renderDialog([pdf(PLAIN), pdf(BOOKMARKED), pdf(ONE_PAGE)]);
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    await waitFor(() => expect(within(row(BOOKMARKED)).queryByRole('switch', { name: 'Import as one chart' })).not.toBeNull());
    await waitFor(() => expect(within(row(ONE_PAGE)).getByText('1 page')).toBeTruthy());
    expect(markButton(BOOKMARKED)).toBeNull();
    expect(markButton(ONE_PAGE)).toBeNull();
  });

  it('opens the editor on a blob URL of the file, with the row title and no seeds; done makes the songs the row', async () => {
    renderDialog([pdf(PLAIN)]);
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    await openEditor(PLAIN);

    const props = editorProps.calls[editorProps.calls.length - 1] as ContentsEditorDialogProps;
    expect(props.pdfUrl).toMatch(/^blob:/);
    expect(urls.created).toEqual([props.pdfUrl]);
    expect(screen.getByText('title: Wave')).toBeTruthy();
    expect(screen.getByText('seeds: 0')).toBeTruthy();
    expect(screen.getByText('done label: Use these songs')).toBeTruthy();
    expect(urls.revoked).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Stub done' }));
    expect(stub()).toBeNull();
    expect(urls.revoked).toEqual([props.pdfUrl]);

    const g = row(PLAIN);
    expect(within(g).getByText('2 songs marked in this PDF')).toBeTruthy();
    const entries = within(within(g).getByRole('list', { name: '2 songs marked in this PDF' })).getAllByRole('listitem');
    expect(entries).toHaveLength(2);
    expect((within(entries[0]).getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Wave');
    expect((within(entries[1]).getByRole('spinbutton', { name: 'To page' }) as HTMLInputElement).value).toBe('6');
    expect(within(g).getByRole('switch', { name: 'Import as one chart' })).toBeTruthy();
    // The row is titled by its file, not by page 1.
    expect((within(g).getAllByRole('textbox', { name: 'Title' })[0] as HTMLInputElement).value).toBe('Gig Book');
  });

  it('cancelling revokes the URL and leaves the row as it was', async () => {
    renderDialog([pdf(PLAIN)]);
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    await openEditor(PLAIN);
    const props = editorProps.calls[editorProps.calls.length - 1] as ContentsEditorDialogProps;
    fireEvent.click(screen.getByRole('button', { name: 'Stub cancel' }));
    expect(stub()).toBeNull();
    expect(urls.revoked).toEqual([props.pdfUrl]);
    expect(within(row(PLAIN)).queryByText(/songs marked/)).toBeNull();
    expect(markButton(PLAIN)).not.toBeNull();
  });

  it('the button again opens the editor with the marked songs as seeds', async () => {
    renderDialog([pdf(PLAIN)]);
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    await openEditor(PLAIN);
    fireEvent.click(screen.getByRole('button', { name: 'Stub done' }));
    await openEditor(PLAIN);
    expect(screen.getByText('seeds: 2')).toBeTruthy();
    expect(urls.created).toHaveLength(2);
    const last = editorProps.calls[editorProps.calls.length - 1] as ContentsEditorDialogProps;
    expect(last.seeds).toEqual([
      { entryId: 'e0', title: 'Wave', first: 2, last: 3 },
      { entryId: 'e1', title: 'Corcovado', first: 4, last: 6 },
    ]);
  });

  it('revokes the URL when the dialog goes away with the editor open', async () => {
    renderDialog([pdf(PLAIN)]);
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    await openEditor(PLAIN);
    cleanup();
    expect(urls.revoked).toEqual(urls.created);
  });

  it('Import saves one collection of the marked songs and no chart', async () => {
    renderDialog([pdf(PLAIN)]);
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    await openEditor(PLAIN);
    fireEvent.click(screen.getByRole('button', { name: 'Stub done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe('Gig Book');
    expect(saved[0].entries.map((e) => [e.title, e.first, e.last])).toEqual([['Wave', 2, 3], ['Corcovado', 4, 6]]);
    expect(await storage.store.listCharts()).toEqual([]);
  });

  it('markSongsOnRead opens the editor by itself once the row is read, and only once', async () => {
    renderDialog([pdf(PLAIN)], { markSongsOnRead: true });
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(screen.getByText('title: Wave')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stub cancel' }));
    expect(stub()).toBeNull();
    // Let any effect that would reopen it run.
    await waitFor(() => expect(markButton(PLAIN)).not.toBeNull());
    expect(stub()).toBeNull();
    expect(urls.created).toHaveLength(1);
  });

  it('offers no button on a PDF already held, left out or included again', async () => {
    renderDialog([pdf(PLAIN)], { shelf: [HELD_SAME_BYTES] });
    await waitFor(() => expect(within(row(PLAIN)).getByText('Already in your charts')).toBeTruthy());
    expect(markButton(PLAIN)).toBeNull();
    fireEvent.click(within(row(PLAIN)).getByRole('button', { name: 'Include this file' }));
    expect(within(row(PLAIN)).getByText('Already in your charts')).toBeTruthy();
    expect(markButton(PLAIN)).toBeNull();
  });

  it('offers no button on the second of two copies of one file', async () => {
    renderDialog([pdf(PLAIN), pdf(COPY)]);
    await waitFor(() => expect(within(row(COPY)).getByText(`Same file as ${PLAIN}`)).toBeTruthy());
    expect(markButton(PLAIN)).not.toBeNull();
    expect(markButton(COPY)).toBeNull();
    fireEvent.click(within(row(COPY)).getByRole('button', { name: 'Include this file' }));
    expect(markButton(COPY)).toBeNull();
  });

  it('keeps the button on a PDF whose guessed title is a chart already held, and markSongsOnRead opens it', async () => {
    renderDialog([pdf(PLAIN)], { shelf: [HELD_SAME_TITLE] });
    await waitFor(() => expect(within(row(PLAIN)).getByText('Already in your charts')).toBeTruthy());
    expect(markButton(PLAIN)).not.toBeNull();
    cleanup();
    renderDialog([pdf(PLAIN)], { markSongsOnRead: true, shelf: [HELD_SAME_TITLE] });
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(screen.getByText('title: Wave')).toBeTruthy();
  });

  it('a PDF left out for its title is imported as its marked songs, with no Include this file press', async () => {
    renderDialog([pdf(PLAIN)], { shelf: [HELD_SAME_TITLE] });
    await waitFor(() => expect(within(row(PLAIN)).getByText('Already in your charts')).toBeTruthy());
    expect(within(row(PLAIN)).getByRole('button', { name: 'Include this file' })).toBeTruthy();
    await openEditor(PLAIN);
    fireEvent.click(screen.getByRole('button', { name: 'Stub done' }));
    expect(within(row(PLAIN)).queryByRole('button', { name: 'Include this file' })).toBeNull();
    expect(within(row(PLAIN)).queryByText('Already in your charts')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    expect(saved[0].entries.map((e) => [e.title, e.first, e.last])).toEqual([['Wave', 2, 3], ['Corcovado', 4, 6]]);
  });

  it('the same when markSongsOnRead opens the editor by itself', async () => {
    renderDialog([pdf(PLAIN)], { markSongsOnRead: true, shelf: [HELD_SAME_TITLE] });
    await waitFor(() => expect(stub()).not.toBeNull());
    // The read left the row out for its title before the editor is done.
    expect(within(row(PLAIN)).getByText('Already in your charts')).toBeTruthy();
    expect(within(row(PLAIN)).getByRole('button', { name: 'Include this file', hidden: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stub done' }));
    expect(within(row(PLAIN)).queryByRole('button', { name: 'Include this file' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    expect(await storage.store.listCollections()).toHaveLength(1);
  });

  it('markSongsOnRead leaves a PDF already held alone', async () => {
    renderDialog([pdf(PLAIN)], { markSongsOnRead: true, shelf: [HELD_SAME_BYTES] });
    await waitFor(() => expect(within(row(PLAIN)).getByText('Already in your charts')).toBeTruthy());
    expect(stub()).toBeNull();
    expect(urls.created).toEqual([]);
  });

  it('markSongsOnRead leaves a file with bookmarks alone', async () => {
    renderDialog([pdf(BOOKMARKED)], { markSongsOnRead: true });
    await waitFor(() => expect(within(row(BOOKMARKED)).queryByRole('switch', { name: 'Import as one chart' })).not.toBeNull());
    expect(stub()).toBeNull();
    expect(urls.created).toEqual([]);
  });
});
