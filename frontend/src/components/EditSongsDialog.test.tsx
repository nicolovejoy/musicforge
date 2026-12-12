// @vitest-environment jsdom
// "Edit songs in this PDF" at its parent: the dialog App mounts beside Edit details. The contents editor is a stub that
// shows what it was given and finishes with the songs a button names; the store is an InMemoryChartStore; the setlist
// rewrite is a spy, since the real one is a Firestore transaction.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SongSummary } from '@/types/catalog';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { ContentsEditorDialogProps } from './ContentsEditorDialog';

const h = vi.hoisted(() => ({
  store: null as unknown as import('@/storage/chartStore').InMemoryChartStore | null,
  setlists: [] as import('@/types/setlist').Setlist[],
  rewrite: vi.fn(),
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
}));

const editorProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('./ContentsEditorDialog', () => ({
  ContentsEditorDialog: (props: ContentsEditorDialogProps) => {
    editorProps.last = props;
    return (
      <div role="dialog" aria-label="Contents editor stub">
        <p>{`title: ${props.pdfTitle}`}</p>
        <p>{`seeds: ${props.seeds.map((s) => `${s.entryId} ${s.title} ${s.first}-${s.last}`).join(', ')}`}</p>
        <p>{`done label: ${props.doneLabel}`}</p>
        <p>{`busy: ${String(props.busy ?? false)}`}</p>
        <p>{`pdf url: ${props.pdfUrl}`}</p>
        <div data-testid="notice">{props.notice}</div>
        <button type="button" onClick={props.onCancel}>Stub cancel</button>
        <button
          type="button"
          onClick={() => props.onDone(
            [
              { key: 'k1', entryId: 'e1', title: 'All of Me', first: 2, last: 3 },
              { key: 'k2', entryId: 'e2', title: 'Wave', first: 8, last: 12 },
            ],
            12,
          )}
        >
          Stub done, collection
        </button>
        <button
          type="button"
          onClick={() => props.onDone(
            [{ key: 'k1', title: 'Wave', first: 2, last: 3 }, { key: 'k2', title: 'Corcovado', first: 4, last: 6 }],
            6,
          )}
        >
          Stub done, split
        </button>
      </div>
    );
  },
}));

import { EditSongsDialog } from './EditSongsDialog';

function line(id: string, songTitle: string, songID: string, pdfPages?: string): SetlistItem {
  return { id, songTitle, songID, ...(pdfPages ? { pdfPages } : {}), position: 0, notes: null };
}
function setlist(id: string, ownerId: string, items: SetlistItem[]): Setlist {
  return { id, name: id, ownerId, shares: [], createdAt: new Date(0), updatedAt: new Date(0), items };
}

async function heldCollection(): Promise<{ collection: StoredCollection; row: SongSummary }> {
  const store = h.store!;
  const collection = await store.saveCollection({
    title: 'Real Book', file: new Blob(['%PDF-many'], { type: 'application/pdf' }), sha256: 'h-many', pages: 12,
    writtenFor: 'Bb', publisherSlug: 'nico',
    entries: [{ title: 'All of Me', first: 2, last: 3, key: 'c' }, { title: 'Wave', first: 7, last: 12 }],
  });
  const row = {
    title: 'Wave', format: 'pdf-upload', song_id: `drv:${collection.id}#p7-12.e2`, pdf_file_id: collection.id,
    pdf_pages: { first: 7, last: 12 }, collection_id: collection.id, collection_title: 'Real Book', collection_entry_id: 'e2',
  } as SongSummary;
  return { collection, row };
}

async function heldOneChart(): Promise<{ id: string; row: SongSummary }> {
  const chart = await h.store!.uploadPdf('Gig Book', new Blob(['%PDF-1'], { type: 'application/pdf' }), {
    sha256: 'h-one', writtenFor: 'Eb', publisherSlug: 'nico',
  });
  const row = { title: 'Gig Book', format: 'pdf-upload', song_id: `drv:${chart.id}`, pdf_file_id: chart.id } as SongSummary;
  return { id: chart.id, row };
}

function renderDialog(row: SongSummary, takenChartIds: ReadonlySet<string> = new Set()) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(<EditSongsDialog chart={row} pdfUrl="blob:whole-pdf" takenChartIds={takenChartIds} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

const editor = () => screen.findByRole('dialog', { name: 'Contents editor stub' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  h.store = new InMemoryChartStore();
  h.setlists = [];
  h.rewrite.mockReset();
  h.rewrite.mockResolvedValue(undefined);
  editorProps.last = null;
  // A setlist that fails to rewrite is logged by the save; the cases that make one fail expect it.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('EditSongsDialog, a song of a PDF with many songs', () => {
  it('opens the editor on the PDF\'s title, one seed per entry, and the Save songs label', async () => {
    const { row } = await heldCollection();
    renderDialog(row);
    await editor();
    expect(screen.getByText('title: Real Book')).toBeTruthy();
    expect(screen.getByText('seeds: e1 All of Me 2-3, e2 Wave 7-12')).toBeTruthy();
    expect(screen.getByText('done label: Save songs')).toBeTruthy();
    expect(screen.getByText('pdf url: blob:whole-pdf')).toBeTruthy();
    expect(screen.getByTestId('notice').textContent).toBe('');
  });

  it('done writes the contents file, rewrites the owner\'s line to the new pages, and calls onSaved once', async () => {
    const { collection, row } = await heldCollection();
    h.setlists = [
      setlist('mine', 'u1', [line('i1', 'Wave', `drv:${collection.id}#p7-12.e2`, '7-12')]),
      setlist('theirs', 'u2', [line('i2', 'Wave', `drv:${collection.id}#p7-12.e2`, '7-12')]),
    ];
    const { onSaved } = renderDialog(row, new Set(['nico/wave-9']));
    await editor();
    press('Stub done, collection');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const stored = (await h.store!.listCollections())[0];
    expect(stored.entries.find((e) => e.id === 'e2')).toMatchObject({ first: 8, last: 12 });
    expect(h.rewrite).toHaveBeenCalledTimes(1);
    expect(h.rewrite).toHaveBeenCalledWith(
      'mine', collection.id, collection.entries,
      [{ entryId: 'e2', from: { first: 7, last: 12 }, to: { first: 8, last: 12 } }],
    );
  });

  it('busy is true while the save runs, and the editor stays open', async () => {
    const { row } = await heldCollection();
    let release: (c: StoredCollection) => void = () => {};
    vi.spyOn(h.store!, 'replaceCollectionEntries').mockReturnValue(new Promise<StoredCollection>((resolve) => { release = resolve; }));
    const { onSaved } = renderDialog(row);
    await editor();
    expect(screen.getByText('busy: false')).toBeTruthy();
    press('Stub done, collection');
    await waitFor(() => expect(screen.getByText('busy: true')).toBeTruthy());
    expect(onSaved).not.toHaveBeenCalled();
    release((await h.store!.listCollections())[0]);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('a store that rejects keeps the editor open with the failed line, and does not call onSaved', async () => {
    const { row } = await heldCollection();
    h.setlists = [setlist('mine', 'u1', [line('i1', 'Wave', `drv:${row.collection_id}#p7-12.e2`, '7-12')])];
    vi.spyOn(h.store!, 'replaceCollectionEntries').mockRejectedValue(new Error('drive down'));
    const { onSaved } = renderDialog(row);
    await editor();
    press('Stub done, collection');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("Couldn't save the songs: drive down"));
    expect(screen.getByRole('dialog', { name: 'Contents editor stub' })).toBeTruthy();
    expect(screen.getByText('busy: false')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(h.rewrite).not.toHaveBeenCalled();
  });

  it('a failed line rewrite says the songs are saved; Try again rewrites that setlist only, and Close calls onSaved', async () => {
    const { collection, row } = await heldCollection();
    const wave = (id: string) => line(id, 'Wave', `drv:${collection.id}#p7-12.e2`, '7-12');
    h.setlists = [setlist('ok', 'u1', [wave('i1')]), setlist('bad', 'u1', [wave('i2')])];
    h.rewrite.mockImplementation(async (id: string) => { if (id === 'bad') throw new Error('contention'); });
    const replace = vi.spyOn(h.store!, 'replaceCollectionEntries');
    const { onSaved } = renderDialog(row);
    await editor();
    press('Stub done, collection');
    expect(await screen.findByText('The songs are saved. 1 setlist could not be updated.')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(h.rewrite).toHaveBeenCalledTimes(2);

    h.rewrite.mockClear();
    press('Try again');
    await waitFor(() => expect(h.rewrite).toHaveBeenCalledTimes(1));
    expect(h.rewrite.mock.calls[0][0]).toBe('bad');
    expect(await screen.findByText('The songs are saved. 1 setlist could not be updated.')).toBeTruthy();
    expect(replace).toHaveBeenCalledTimes(1);

    press('Close');
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('a retry that works calls onSaved', async () => {
    const { collection, row } = await heldCollection();
    h.setlists = [setlist('bad', 'u1', [line('i2', 'Wave', `drv:${collection.id}#p7-12.e2`, '7-12')])];
    h.rewrite.mockRejectedValueOnce(new Error('contention'));
    const { onSaved } = renderDialog(row);
    await editor();
    press('Stub done, collection');
    await screen.findByText('The songs are saved. 1 setlist could not be updated.');
    press('Try again');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(h.rewrite).toHaveBeenCalledTimes(2);
  });

  it('says so, and opens no editor, when the PDF is not in the store', async () => {
    const { row } = await heldCollection();
    renderDialog({ ...row, collection_id: 'gone' } as SongSummary);
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save the songs: not found");
    expect(screen.queryByRole('dialog', { name: 'Contents editor stub' })).toBeNull();
  });
});

describe('EditSongsDialog, a one-chart PDF', () => {
  it('opens the editor with no seeds and the split note, without a warning when no line opens the PDF whole', async () => {
    const { row } = await heldOneChart();
    renderDialog(row);
    await editor();
    expect(screen.getByText('title: Gig Book')).toBeTruthy();
    expect(screen.getByText('seeds:')).toBeTruthy();
    const notice = screen.getByTestId('notice').textContent!;
    expect(notice).toContain('Saving turns this PDF into its songs. It will no longer open as one chart.');
    expect(notice).not.toContain('setlist line');
  });

  it('counts the owner\'s lines that open the PDF as one chart', async () => {
    const { id, row } = await heldOneChart();
    h.setlists = [
      setlist('a', 'u1', [line('i1', 'Gig Book', `drv:${id}`), line('i2', 'Gig Book', `drv:${id}`)]),
      setlist('b', 'u2', [line('i3', 'Gig Book', `drv:${id}`)]),
    ];
    renderDialog(row);
    await editor();
    expect(screen.getByTestId('notice').textContent).toContain(
      '2 setlist lines open this PDF as one chart. After you save, they will show as missing.',
    );
  });

  it('names a single line in the singular', async () => {
    const { id, row } = await heldOneChart();
    h.setlists = [setlist('a', 'u1', [line('i1', 'Gig Book', `drv:${id}`)])];
    renderDialog(row);
    await editor();
    expect(screen.getByTestId('notice').textContent).toContain(
      '1 setlist line opens this PDF as one chart. After you save, it will show as missing.',
    );
  });

  it('done splits the PDF with the editor\'s page count and calls onSaved once', async () => {
    const { id, row } = await heldOneChart();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    const taken = new Set(['nico/wave']);
    const { onSaved } = renderDialog(row, taken);
    await editor();
    press('Stub done, split');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(split).toHaveBeenCalledWith(
      id,
      [{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }],
      { publisherSlug: 'nico', takenChartIds: taken, pages: 6 },
    );
    expect((await h.store!.listCollections())[0].entries.map((e) => e.title)).toEqual(['Wave', 'Corcovado']);
    expect(h.rewrite).not.toHaveBeenCalled();
  });
});
