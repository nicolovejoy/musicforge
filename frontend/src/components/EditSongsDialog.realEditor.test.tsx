// @vitest-environment jsdom
// "Edit songs in this PDF" on a one-chart PDF, with the real contents editor and the real Modal: the split, the
// whole-lines step between the editor's done and the save, and "Back to the songs". EditSongsDialog.test.tsx covers the
// same paths with a stub editor; this one pins that the editor's own marks reach the step and the store, and survive the
// hidden round trip. pdf.js is replaced (it needs a browser), the store is an InMemoryChartStore, and the setlist
// rewrite is a spy, since the real one is a Firestore transaction.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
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

const CHART_ID = 'nico/gig-book';
const WHOLE_STEP = 'Setlist lines that open this PDF as one chart';

function setlist(id: string, ownerId: string, items: SetlistItem[]): Setlist {
  return { id, name: id, ownerId, shares: [], createdAt: new Date(0), updatedAt: new Date(0), items };
}

/** A 6-page one-chart PDF that Friday opens whole by its Drive id and Sunday by its chart id alone. */
async function openOnOneChart() {
  const chart = await h.store!.uploadPdf('Gig Book', new Blob(['%PDF-1'], { type: 'application/pdf' }), {
    sha256: 'h-one', writtenFor: 'Eb', publisherSlug: 'nico',
  });
  h.setlists = [
    setlist('Friday', 'u1', [{ id: 'i1', songTitle: 'Gig Book', songID: `drv:${chart.id}`, position: 0, notes: null }]),
    setlist('Sunday', 'u1', [{ id: 'i2', songTitle: 'Gig Book', chartId: CHART_ID, position: 0, notes: null }]),
    setlist('Theirs', 'u2', [{ id: 'i3', songTitle: 'Gig Book', songID: `drv:${chart.id}`, position: 0, notes: null }]),
  ];
  const row = { title: 'Gig Book', format: 'pdf-upload', song_id: `drv:${chart.id}`, pdf_file_id: chart.id, chart_id: CHART_ID } as SongSummary;
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(<EditSongsDialog chart={row} pdfUrl="blob:whole-pdf" shelf={[row]} hostedRows={[]} takenChartIds={new Set([CHART_ID])} onClose={onClose} onSaved={onSaved} />);
  await waitFor(() => expect(document.querySelector('[data-song-key], input[type="search"]')).not.toBeNull());
  await act(async () => { await Promise.resolve(); });
  return { id: chart.id, onClose, onSaved };
}

const titleBox = (n: number) => screen.getByRole('textbox', { name: `Title of the song that starts on page ${n}` }) as HTMLInputElement;
const editorHeading = () => screen.queryByRole('heading', { name: 'Songs in Gig Book' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

/** Adds a song from the editor's add row. */
function addSong(title: string, page: number) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Title of the new song' }), { target: { value: title } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Page' }), { target: { value: String(page) } });
  press('Add a song');
}

function markTwoSongs() {
  addSong('Wave', 2);
  addSong('Corcovado', 4);
}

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

describe('EditSongsDialog with the real contents editor, a one-chart PDF that setlist lines open whole', () => {
  it('opens the editor on the viewer\'s PDF and counts both kinds of line', async () => {
    await openOnOneChart();
    expect(h.loadDoc).toHaveBeenCalledWith('blob:whole-pdf');
    expect(editorHeading()).toBeTruthy();
    expect(screen.getByText('2 setlist lines open this PDF as one chart. When you save, you choose a song for them.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save songs' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('the songs marked in the editor are the step\'s choices; the chosen one is saved and the lines pointed at it', async () => {
    const { id, onSaved } = await openOnOneChart();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    markTwoSongs();
    press('Save songs');

    expect(await screen.findByRole('heading', { name: WHOLE_STEP })).toBeTruthy();
    expect(editorHeading()).toBeNull();
    expect(split).not.toHaveBeenCalled();
    expect(screen.getByText('Gig Book, in Friday')).toBeTruthy();
    expect(screen.getByText('Gig Book, in Sunday')).toBeTruthy();
    expect(screen.queryByText('Gig Book, in Theirs')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Wave pp. 2–3' })).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Corcovado pp. 4–6' }));
    press('Save songs');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));

    expect(split).toHaveBeenCalledTimes(1);
    expect(split).toHaveBeenCalledWith(
      id,
      [{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }],
      { publisherSlug: 'nico', takenChartIds: new Set([CHART_ID]), pages: 6 },
    );
    const corcovado = (await h.store!.listCollections())[0].entries.find((e) => e.title === 'Corcovado')!;
    expect(corcovado).toMatchObject({ first: 4, last: 6 });
    expect(h.repoint).toHaveBeenCalledTimes(2);
    const byChart = { chartId: CHART_ID, rows: [expect.objectContaining({ song_id: `drv:${id}`, chart_id: CHART_ID })] };
    expect(h.repoint).toHaveBeenNthCalledWith(1, 'Friday', id, corcovado, byChart);
    expect(h.repoint).toHaveBeenNthCalledWith(2, 'Sunday', id, corcovado, byChart);
    expect(h.rewrite).not.toHaveBeenCalled();
  });

  it('Back to the songs shows the editor with its marks kept, and a change made there reaches the step', async () => {
    const { onSaved } = await openOnOneChart();
    const split = vi.spyOn(h.store!, 'splitPdfIntoCollection');
    markTwoSongs();
    press('Save songs');
    await screen.findByRole('heading', { name: WHOLE_STEP });

    press('Back to the songs');
    expect(screen.queryByRole('heading', { name: WHOLE_STEP })).toBeNull();
    expect(editorHeading()).toBeTruthy();
    expect(screen.getByText('2 songs')).toBeTruthy();
    expect(titleBox(4).value).toBe('Corcovado');
    expect(titleBox(2).value).toBe('Wave');
    expect(split).not.toHaveBeenCalled();

    fireEvent.change(titleBox(4), { target: { value: 'Desafinado' } });
    press('Save songs');
    await screen.findByRole('heading', { name: WHOLE_STEP });
    expect(screen.getByRole('radio', { name: 'Desafinado pp. 4–6' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Corcovado pp. 4–6' })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Leave them. They will show as missing.' }));
    press('Save songs');
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect((await h.store!.listCollections())[0].entries.map((e) => e.title)).toEqual(['Wave', 'Desafinado']);
    expect(h.repoint).not.toHaveBeenCalled();
  });
});
