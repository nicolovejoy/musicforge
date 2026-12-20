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
  repoint: vi.fn(),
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

const editorProps = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('./ContentsEditorDialog', async () => {
  const { useState } = await import('react');
  return {
    ContentsEditorDialog: (props: ContentsEditorDialogProps) => {
      editorProps.last = props;
      // What the person has marked: state of the editor itself, so a test can tell a kept editor from a reseeded one.
      const [marked, setMarked] = useState(0);
      return (
        <div role="dialog" aria-label="Contents editor stub">
          <p>{`title: ${props.pdfTitle}`}</p>
          <p>{`seeds: ${props.seeds.map((s) => `${s.entryId} ${s.title} ${s.first}-${s.last}`).join(', ')}`}</p>
          <p>{`done label: ${props.doneLabel}`}</p>
          <p>{`busy: ${String(props.busy ?? false)}`}</p>
          <p>{`pdf url: ${props.pdfUrl}`}</p>
          <p>{`marked: ${marked}`}</p>
          <button type="button" onClick={() => setMarked((n) => n + 1)}>Stub mark a song</button>
          <div data-testid="notice">{props.notice}</div>
          <button type="button" onClick={props.onCancel}>Stub cancel</button>
          <button
            type="button"
            onClick={() => ((songs: Parameters<ContentsEditorDialogProps['onDone']>[0], pages: number) => props.onDone(songs, pages, songs))(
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
            onClick={() => ((songs: Parameters<ContentsEditorDialogProps['onDone']>[0], pages: number) => props.onDone(songs, pages, songs))(
              [{ key: 'k1', title: 'Wave', first: 2, last: 3 }, { key: 'k2', title: 'Corcovado', first: 4, last: 6 }],
              6,
            )}
          >
            Stub done, split
          </button>
          <button
            type="button"
            onClick={() => ((songs: Parameters<ContentsEditorDialogProps['onDone']>[0], pages: number) => props.onDone(songs, pages, songs))(
              [
                { key: 'k1', entryId: 'e1', title: 'Wave', first: 2, last: 3 },
                { key: 'k2', entryId: 'e2', title: 'Corcovado', first: 4, last: 6 },
              ],
              6,
            )}
          >
            Stub done, split with entry ids
          </button>
        </div>
      );
    },
  };
});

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

function renderDialog(row: SongSummary, takenChartIds: ReadonlySet<string> = new Set(), shelf: readonly SongSummary[] = [row]) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(<EditSongsDialog chart={row} pdfUrl="blob:whole-pdf" shelf={shelf} hostedRows={[]} takenChartIds={takenChartIds} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

const editor = () => screen.findByRole('dialog', { name: 'Contents editor stub' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  h.store = new InMemoryChartStore();
  h.setlists = [];
  h.rewrite.mockReset();
  h.rewrite.mockResolvedValue(undefined);
  h.repoint.mockReset();
  h.repoint.mockResolvedValue(undefined);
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

  it('shows a save failure\'s own words as they are, replacement patterns included', async () => {
    const { row } = await heldCollection();
    vi.spyOn(h.store!, 'replaceCollectionEntries').mockRejectedValue(new Error("cost $& then $' and $$ {reason}"));
    renderDialog(row);
    await editor();
    press('Stub done, collection');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("Couldn't save the songs: cost $& then $' and $$ {reason}"));
  });

  it('shows a load failure\'s own words as they are, replacement patterns included', async () => {
    const { row } = await heldCollection();
    vi.spyOn(h.store!, 'listCollections').mockRejectedValue(new Error('quota $& $` $1 $$'));
    renderDialog(row);
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't open this PDF's songs: quota $& $` $1 $$");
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
    expect((await screen.findByRole('alert')).textContent).toBe("This PDF's list of songs was not found.");
    expect(screen.queryByRole('dialog', { name: 'Contents editor stub' })).toBeNull();
  });

  it('says the songs could not be opened when the listing fails, and opens no editor', async () => {
    const { row } = await heldCollection();
    vi.spyOn(h.store!, 'listCollections').mockRejectedValue(new Error('drive down'));
    const { onClose } = renderDialog(row);
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't open this PDF's songs: drive down");
    expect(screen.queryByRole('dialog', { name: 'Contents editor stub' })).toBeNull();
    press('Close');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows that it is loading while it reads the PDF\'s songs, with a Cancel that closes', async () => {
    const { row } = await heldCollection();
    vi.spyOn(h.store!, 'listCollections').mockReturnValue(new Promise<StoredCollection[]>(() => {}));
    const { onClose } = renderDialog(row);
    expect(screen.getByRole('status').textContent).toBe('Opening the PDF…');
    expect(screen.queryByRole('dialog', { name: 'Contents editor stub' })).toBeNull();
    press('Cancel');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape during a running retry does not close the panel or call onSaved twice', async () => {
    const { collection, row } = await heldCollection();
    h.setlists = [setlist('bad', 'u1', [line('i2', 'Wave', `drv:${collection.id}#p7-12.e2`, '7-12')])];
    h.rewrite.mockRejectedValueOnce(new Error('contention'));
    const { onSaved } = renderDialog(row);
    await editor();
    press('Stub done, collection');
    await screen.findByText('The songs are saved. 1 setlist could not be updated.');
    let release: () => void = () => {};
    h.rewrite.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    press('Try again');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Try again' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onSaved).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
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
      '2 setlist lines open this PDF as one chart. When you save, you choose a song for them.',
    );
  });

  it('names a single line in the singular', async () => {
    const { id, row } = await heldOneChart();
    h.setlists = [setlist('a', 'u1', [line('i1', 'Gig Book', `drv:${id}`)])];
    renderDialog(row);
    await editor();
    expect(screen.getByTestId('notice').textContent).toContain(
      '1 setlist line opens this PDF as one chart. When you save, you choose a song for it.',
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

describe('EditSongsDialog, a one-chart PDF that setlist lines open whole', () => {
  const WHOLE_STEP = 'Setlist lines that open this PDF as one chart';
  const LEAVE = 'Leave them. They will show as missing.';

  /** Two lines of the owner's in Friday and Saturday, one in another person's setlist, one in a setlist with none. */
  async function withLines() {
    const { id, row } = await heldOneChart();
    h.setlists = [
      setlist('Friday', 'u1', [line('i1', 'Gig Book', `drv:${id}`)]),
      setlist('Saturday', 'u1', [line('i2', 'Gig Book', `drv:${id}`), line('i4', 'Other', 'drv:other#p1-1', '1-1')]),
      setlist('Theirs', 'u2', [line('i3', 'Gig Book', `drv:${id}`)]),
    ];
    return { id, row };
  }
  const reachStep = async (done = 'Stub done, split') => {
    await editor();
    press(done);
    await screen.findByRole('heading', { name: WHOLE_STEP });
  };

  it('shows the step instead of saving: the heading, a row per line, one radio per song and one to leave them', async () => {
    const { row } = await withLines();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    renderDialog(row);
    await editor();
    expect(screen.getByTestId('notice').textContent).toContain(
      '2 setlist lines open this PDF as one chart. When you save, you choose a song for them.',
    );
    press('Stub done, split');
    expect(await screen.findByRole('heading', { name: WHOLE_STEP })).toBeTruthy();

    expect(split).not.toHaveBeenCalled();
    expect(h.repoint).not.toHaveBeenCalled();
    expect(screen.getByText('Gig Book, in Friday')).toBeTruthy();
    expect(screen.getByText('Gig Book, in Saturday')).toBeTruthy();
    expect(screen.queryByText('Gig Book, in Theirs')).toBeNull();
    const group = screen.getByRole('radiogroup', { name: 'Point them at' });
    const radios = Array.from(group.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    expect(radios).toHaveLength(3);
    expect(radios.every((r) => !r.checked)).toBe(true);
    expect(screen.getByRole('radio', { name: 'Wave pp. 2–3' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Corcovado pp. 4–6' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: LEAVE })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save songs' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Back to the songs' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Contents editor stub' })).toBeNull();
  });

  it('the step sits on an opaque surface, so no chart shows through', async () => {
    const { row } = await withLines();
    renderDialog(row);
    await reachStep();
    const step = screen.getByRole('dialog', { name: WHOLE_STEP });
    expect(step.parentElement?.className).toContain('bg-panel');
    expect(step.parentElement?.className).not.toContain('bg-chrome');
  });

  it('choosing a song and saving splits once, then repoints each setlist that holds a line, then calls onSaved', async () => {
    const { id, row } = await withLines();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    const { onSaved } = renderDialog(row);
    await reachStep();
    fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
    press('Save songs');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    expect(split).toHaveBeenCalledTimes(1);
    const wave = (await h.store!.listCollections())[0].entries.find((e) => e.title === 'Wave')!;
    expect(h.repoint).toHaveBeenCalledTimes(2);
    expect(h.repoint).toHaveBeenNthCalledWith(1, 'Friday', id, wave);
    expect(h.repoint).toHaveBeenNthCalledWith(2, 'Saturday', id, wave);
    expect(split.mock.invocationCallOrder[0]).toBeLessThan(h.repoint.mock.invocationCallOrder[0]);
    expect(h.rewrite).not.toHaveBeenCalled();
  });

  it('sends the store songs without an entry id, whatever the editor handed over', async () => {
    const { id, row } = await withLines();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    const { onSaved } = renderDialog(row);
    await reachStep('Stub done, split with entry ids');
    fireEvent.click(screen.getByRole('radio', { name: 'Corcovado pp. 4–6' }));
    press('Save songs');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const sent = split.mock.calls[0][1];
    expect(sent).toEqual([{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }]);
    expect(sent.every((song) => !('entryId' in song))).toBe(true);
    expect(split.mock.calls[0][0]).toBe(id);
  });

  it('leaving the lines saves the split and repoints nothing', async () => {
    const { row } = await withLines();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    const { onSaved } = renderDialog(row);
    await reachStep();
    fireEvent.click(screen.getByRole('radio', { name: LEAVE }));
    press('Save songs');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(split).toHaveBeenCalledTimes(1);
    expect(h.repoint).not.toHaveBeenCalled();
  });

  it('Back to the songs shows the editor with what was marked, saves nothing, and asks again for a choice', async () => {
    const { row } = await withLines();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    const { onSaved } = renderDialog(row);
    await editor();
    press('Stub mark a song');
    expect(screen.getByText('marked: 1')).toBeTruthy();
    press('Stub done, split');
    await screen.findByRole('heading', { name: WHOLE_STEP });
    fireEvent.click(screen.getByRole('radio', { name: LEAVE }));

    press('Back to the songs');
    expect(screen.queryByRole('heading', { name: WHOLE_STEP })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Contents editor stub' })).toBeTruthy();
    expect(screen.getByText('marked: 1')).toBeTruthy();
    expect(split).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    press('Stub done, split');
    await screen.findByRole('heading', { name: WHOLE_STEP });
    expect((screen.getByRole('radio', { name: LEAVE }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('button', { name: 'Save songs' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a store that rejects keeps the step open with the error, and repoints nothing', async () => {
    const { row } = await withLines();
    vi.spyOn(h.store!, 'splitPdfIntoCollection').mockRejectedValue(new Error('drive down'));
    const { onSaved } = renderDialog(row);
    await reachStep();
    fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
    press('Save songs');
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save the songs: drive down");
    expect(screen.getByRole('heading', { name: WHOLE_STEP })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save songs' }) as HTMLButtonElement).disabled).toBe(false);
    expect(h.repoint).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('a failed repoint says the songs are saved; Try again repoints that setlist only, and Close calls onSaved', async () => {
    const { id, row } = await withLines();
    h.repoint.mockImplementation(async (setlistId: string) => { if (setlistId === 'Saturday') throw new Error('contention'); });
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    const { onSaved } = renderDialog(row);
    await reachStep();
    fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
    press('Save songs');
    expect(await screen.findByText('The songs are saved. 1 setlist could not be updated.')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(h.repoint).toHaveBeenCalledTimes(2);

    h.repoint.mockClear();
    press('Try again');
    await waitFor(() => expect(h.repoint).toHaveBeenCalledTimes(1));
    const wave = (await h.store!.listCollections())[0].entries.find((e) => e.title === 'Wave')!;
    expect(h.repoint).toHaveBeenCalledWith('Saturday', id, wave);
    expect(h.rewrite).not.toHaveBeenCalled();
    expect(split).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('The songs are saved. 1 setlist could not be updated.')).toBeTruthy();

    press('Close');
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('a retry that works calls onSaved', async () => {
    const { row } = await withLines();
    h.repoint.mockRejectedValueOnce(new Error('contention'));
    const { onSaved } = renderDialog(row);
    await reachStep();
    fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
    press('Save songs');
    await screen.findByText('The songs are saved. 1 setlist could not be updated.');
    press('Try again');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(h.repoint).toHaveBeenCalledTimes(3);
  });

  describe('lines that name the PDF by its chart id, with no Drive id', () => {
    const CHART_ID = 'nico/gig-book';
    /** The match the dialog hands on: the PDF's chart id and the shelf rows under it. */
    const byChartOf = (...rows: SongSummary[]) => ({ chartId: CHART_ID, rows });
    const byChart = (id: string): SetlistItem => ({ id, songTitle: 'Gig Book', chartId: CHART_ID, position: 0, notes: null });
    /** One line by Drive id in Friday, one by chart id in Sunday, one by chart id in another person's setlist. */
    async function withChartLines() {
      const { id, row } = await heldOneChart();
      h.setlists = [
        setlist('Friday', 'u1', [line('i1', 'Gig Book', `drv:${id}`)]),
        setlist('Sunday', 'u1', [byChart('i2'), { ...byChart('i5'), chartId: 'nico/other-book', songTitle: 'Other Book' }]),
        setlist('Theirs', 'u2', [byChart('i3')]),
      ];
      return { id, row: { ...row, chart_id: CHART_ID } as SongSummary };
    }

    it('are counted in the warning and named in the step, the owner\'s only', async () => {
      const { row } = await withChartLines();
      renderDialog(row);
      await editor();
      expect(screen.getByTestId('notice').textContent).toContain(
        '2 setlist lines open this PDF as one chart. When you save, you choose a song for them.',
      );
      press('Stub done, split');
      await screen.findByRole('heading', { name: WHOLE_STEP });
      expect(screen.getByText('Gig Book, in Friday')).toBeTruthy();
      expect(screen.getByText('Gig Book, in Sunday')).toBeTruthy();
      expect(screen.queryByText('Other Book, in Sunday')).toBeNull();
      expect(screen.queryByText('Gig Book, in Theirs')).toBeNull();
    });

    it('a PDF opened whole only by such a line still gets the step', async () => {
      const { row } = await withChartLines();
      h.setlists = h.setlists.filter((s) => s.id !== 'Friday');
      renderDialog(row);
      await reachStep();
      expect(screen.getByText('Gig Book, in Sunday')).toBeTruthy();
    });

    it('are repointed with the others: each of the owner\'s setlists once, with the PDF\'s chart id', async () => {
      const { id, row } = await withChartLines();
      const { onSaved } = renderDialog(row);
      await reachStep();
      fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
      press('Save songs');
      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
      const wave = (await h.store!.listCollections())[0].entries.find((e) => e.title === 'Wave')!;
      expect(h.repoint).toHaveBeenCalledTimes(2);
      expect(h.repoint).toHaveBeenNthCalledWith(1, 'Friday', id, wave, byChartOf(row));
      expect(h.repoint).toHaveBeenNthCalledWith(2, 'Sunday', id, wave, byChartOf(row));
    });

    it('a line whose Drive id names a second PDF the person holds under the same chart id is not counted, named or repointed', async () => {
      const { id, row } = await withChartLines();
      // A bundle import added a second file under the chart id: Monday's line opens that one.
      const second = { title: 'Gig Book (2)', format: 'pdf-upload', song_id: 'drv:second', pdf_file_id: 'second', chart_id: CHART_ID } as SongSummary;
      h.setlists = [
        ...h.setlists,
        setlist('Monday', 'u1', [{ ...byChart('i6'), songID: 'drv:second' }]),
        setlist('Tuesday', 'u1', [{ ...byChart('i7'), songID: 'drv:their-file' }]),
      ];
      const { onSaved } = renderDialog(row, new Set(), [row, second]);
      await editor();
      expect(screen.getByTestId('notice').textContent).toContain('3 setlist lines open this PDF as one chart.');
      press('Stub done, split');
      await screen.findByRole('heading', { name: WHOLE_STEP });
      expect(screen.queryByText('Gig Book, in Monday')).toBeNull();
      expect(screen.getByText('Gig Book, in Tuesday')).toBeTruthy();
      fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
      press('Save songs');
      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
      const wave = (await h.store!.listCollections())[0].entries.find((e) => e.title === 'Wave')!;
      const twoHeld = byChartOf(row, second);
      expect(h.repoint.mock.calls).toEqual([
        ['Friday', id, wave, twoHeld], ['Sunday', id, wave, twoHeld], ['Tuesday', id, wave, twoHeld],
      ]);
    });

    it('with a second PDF held under the chart id, a line with no Drive id and that PDF\'s title is left alone; one with this PDF\'s title is repointed', async () => {
      const { row } = await withChartLines();
      const second = { title: 'Gig Book (2)', format: 'pdf-upload', song_id: 'drv:second', pdf_file_id: 'second', chart_id: CHART_ID } as SongSummary;
      // Monday's line carries the chart id and the second PDF's title; Sunday's carries this PDF's.
      h.setlists = [...h.setlists, setlist('Monday', 'u1', [{ ...byChart('i6'), songTitle: 'Gig Book (2)' }])];
      const { onSaved } = renderDialog(row, new Set(), [row, second]);
      await editor();
      expect(screen.getByTestId('notice').textContent).toContain('2 setlist lines open this PDF as one chart.');
      press('Stub done, split');
      await screen.findByRole('heading', { name: WHOLE_STEP });
      expect(screen.queryByText('Gig Book (2), in Monday')).toBeNull();
      expect(screen.getByText('Gig Book, in Sunday')).toBeTruthy();
      fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
      press('Save songs');
      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
      expect(h.repoint.mock.calls.map((c) => c[0])).toEqual(['Friday', 'Sunday']);
    });

    it('Try again repoints the failed setlist with the PDF\'s chart id', async () => {
      const { id, row } = await withChartLines();
      h.repoint.mockImplementation(async (setlistId: string) => { if (setlistId === 'Sunday') throw new Error('contention'); });
      renderDialog(row);
      await reachStep();
      fireEvent.click(screen.getByRole('radio', { name: 'Wave pp. 2–3' }));
      press('Save songs');
      await screen.findByText('The songs are saved. 1 setlist could not be updated.');
      h.repoint.mockClear();
      press('Try again');
      await waitFor(() => expect(h.repoint).toHaveBeenCalledTimes(1));
      const wave = (await h.store!.listCollections())[0].entries.find((e) => e.title === 'Wave')!;
      expect(h.repoint).toHaveBeenCalledWith('Sunday', id, wave, byChartOf(row));
    });
  });

  it('with no line that opens the PDF whole, done saves at once and no step shows', async () => {
    const { row } = await heldOneChart();
    h.setlists = [setlist('Friday', 'u1', [line('i1', 'Other', 'drv:other#p1-1', '1-1')])];
    const { onSaved } = renderDialog(row);
    await editor();
    press('Stub done, split');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('heading', { name: WHOLE_STEP })).toBeNull();
    expect(h.repoint).not.toHaveBeenCalled();
  });
});
