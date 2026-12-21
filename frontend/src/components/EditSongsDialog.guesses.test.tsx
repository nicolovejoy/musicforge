// @vitest-environment jsdom
// "Edit songs in this PDF" (the PDF viewer's menu) with the real contents editor over a fake open PDF: a one-chart PDF
// with text opens pre-filled with guessed songs; a PDF that already has songs is never read. The mocks and rows are
// those of EditSongsDialog.test.tsx, less the editor stub.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { ThumbDoc } from '@/services/pdfPageThumb';
import { titledPage, untitledPage } from '@/test/pageTextFakes';
import type { SongSummary } from '@/types/catalog';
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import { __resetDialogStack } from '@/utils/dialogStack';

const h = vi.hoisted(() => ({
  store: null as unknown as import('@/storage/chartStore').InMemoryChartStore | null,
}));
vi.mock('@/contexts/StorageContext', () => ({
  useStorage: () => ({ store: h.store, mutate: (fn: (s: unknown) => Promise<unknown>) => fn(h.store) }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: [] }) }));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ publisher: { slug: 'nico' }, loading: false, error: null }),
}));
vi.mock('@/services/setlistFirestoreService', () => ({
  rewriteCollectionLines: vi.fn(async () => {}),
  repointCollectionLines: vi.fn(async () => {}),
}));

// No thumbnails drawn: no row is near the viewport.
vi.mock('@/hooks/useNearViewport', () => ({ useNearViewport: () => false }));
const thumb = vi.hoisted(() => ({ doc: null as unknown }));
vi.mock('@/services/pdfPageThumb', () => ({ loadThumbDoc: vi.fn(async () => thumb.doc), drawPageThumb: vi.fn() }));

import { EditSongsDialog } from './EditSongsDialog';

const GUESS_TAG = 'Guess';
const SONG_PAGES: readonly FirstPageText[] = [
  titledPage('Autumn Leaves'), untitledPage(), titledPage('Wave'), titledPage('Wave'), titledPage('Desafinado'), untitledPage(),
];

function openPdf(pages: readonly FirstPageText[]) {
  const pageText = vi.fn(async (n: number) => pages[n - 1]);
  const doc: ThumbDoc = {
    numPages: pages.length,
    pageSize: vi.fn(async () => ({ widthPt: 612, heightPt: 792 })),
    pageText,
    destroy: vi.fn(async () => {}),
  };
  thumb.doc = doc;
  return pageText;
}

function renderDialog(row: SongSummary) {
  render(<EditSongsDialog chart={row} pdfUrl="blob:whole-pdf" shelf={[row]} hostedRows={[]} takenChartIds={new Set()} onClose={vi.fn()} onSaved={vi.fn()} />);
}

const editor = () => screen.getByRole('dialog', { name: /^Songs in / });
const pageList = () => waitFor(() => expect(document.querySelector('[data-song-key], input[type="search"]')).not.toBeNull());
/** Each row of the editor's songs table as title and pages, as the import list writes them. */
const closedSongs = () => within(editor()).queryAllByRole('listitem').map((li) => {
  const first = (li.querySelector('[data-field="page"]') as HTMLInputElement).value;
  const last = li.querySelector('.sr-only')?.parentElement?.lastChild?.textContent;
  return `${li.getAttribute('aria-label')}${first === last ? `p. ${first}` : `pp. ${first}–${last}`}`;
});

beforeEach(() => {
  h.store = new InMemoryChartStore();
});
afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe('EditSongsDialog: the editor pre-filled from the PDF\'s text', () => {
  it('opens a one-chart PDF with its songs guessed, under the split note', async () => {
    const chart = await h.store!.uploadPdf('Gig Tunes', new Blob(['%PDF-1'], { type: 'application/pdf' }), {
      sha256: 'h-one', writtenFor: 'Eb', publisherSlug: 'nico',
    });
    const row = { title: 'Gig Tunes', format: 'pdf-upload', song_id: `drv:${chart.id}`, pdf_file_id: chart.id } as SongSummary;
    openPdf(SONG_PAGES);
    renderDialog(row);
    await pageList();
    expect(await within(editor()).findByText('3 songs')).toBeTruthy();
    expect(closedSongs()).toEqual(['Autumn Leavespp. 1–2', 'Wavepp. 3–4', 'Desafinadopp. 5–6']);
    expect(within(editor()).getAllByText(GUESS_TAG)).toHaveLength(3);
    expect(within(editor()).getByRole('button', { name: 'Clear the guesses' })).toBeTruthy();
    expect(within(editor()).getByText('Saving turns this PDF into its songs. It will no longer open as one chart.')).toBeTruthy();
    expect((within(editor()).getByRole('button', { name: 'Save songs' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows only the stored songs of a PDF with many songs, and never reads its text', async () => {
    const collection = await h.store!.saveCollection({
      title: 'Real Book', file: new Blob(['%PDF-many'], { type: 'application/pdf' }), sha256: 'h-many', pages: 6,
      writtenFor: 'Bb', publisherSlug: 'nico',
      entries: [{ title: 'All of Me', first: 2, last: 3, key: 'c' }, { title: 'Wave', first: 4, last: 6 }],
    });
    const row = {
      title: 'Wave', format: 'pdf-upload', song_id: `drv:${collection.id}#p4-6.e2`, pdf_file_id: collection.id,
      pdf_pages: { first: 4, last: 6 }, collection_id: collection.id, collection_title: 'Real Book', collection_entry_id: 'e2',
    } as SongSummary;
    const pageText = openPdf(SONG_PAGES);
    renderDialog(row);
    await pageList();
    await act(async () => { await Promise.resolve(); });
    expect(within(editor()).getByText('2 songs')).toBeTruthy();
    expect(closedSongs()).toEqual(['All of Mepp. 2–3', 'Wavepp. 4–6']);
    expect(within(editor()).queryByText(GUESS_TAG)).toBeNull();
    expect(within(editor()).queryByRole('button', { name: 'Clear the guesses' })).toBeNull();
    expect(within(editor()).queryByText('Looking for song titles…')).toBeNull();
    expect(pageText).not.toHaveBeenCalled();
  });
});
