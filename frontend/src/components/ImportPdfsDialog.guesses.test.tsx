// @vitest-environment jsdom
// "Mark the songs in this PDF" in the import list with the real contents editor over a fake open PDF: a PDF with text
// opens pre-filled with guessed songs, a scan opens empty, and what the person uses is what Import saves. The mocks
// are those of ImportPdfsDialog.markSongs.test.tsx, less the editor stub.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';
import type { ThumbDoc } from '@/services/pdfPageThumb';
import { BLANK_PAGE, titledPage, untitledPage } from '@/test/pageTextFakes';
import type { FirstPageText } from '@/utils/pageTextGuessLogic';
import { __resetDialogStack } from '@/utils/dialogStack';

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

// No thumbnails drawn: no row is near the viewport.
vi.mock('@/hooks/useNearViewport', () => ({ useNearViewport: () => false }));
const thumb = vi.hoisted(() => ({ doc: null as unknown }));
vi.mock('@/services/pdfPageThumb', () => ({ loadThumbDoc: vi.fn(async () => thumb.doc), drawPageThumb: vi.fn() }));

import { ImportPdfsDialog } from './ImportPdfsDialog';

const PLAIN = 'Gig Tunes.pdf';
const GUESS_LINE = 'A guess from the page. Check the title and the page.';
const CLEAR = 'Clear the guesses';
const NO_OUTLINE: ReadResult = {
  pages: 6, hasText: true, sha256: '8'.repeat(64),
  guess: { title: { value: 'Autumn Leaves', source: 'pageTop' } },
  outline: null,
  fileTitle: { value: 'Gig Tunes', source: 'fileName' },
};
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

function renderDialog() {
  const file = new File(['%PDF-1.4'], PLAIN, { type: 'application/pdf' });
  render(
    <ImportPdfsDialog files={[file]} instrument={null} shelf={[]} hostedRows={[]} takenChartIds={new Set()}
      makeSetlist={vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})} onClose={vi.fn()} />,
  );
}

const row = () => screen.getByRole('group', { name: PLAIN });
const editor = () => screen.getByRole('dialog', { name: /^Songs in / });
/** Clicks the row's "Mark the songs in this PDF" and waits for the editor's page list. */
async function openEditor() {
  await waitFor(() => expect(within(row()).queryByRole('button', { name: 'Mark the songs in this PDF' })).not.toBeNull());
  fireEvent.click(within(row()).getByRole('button', { name: 'Mark the songs in this PDF' }));
  await waitFor(() => expect(document.querySelector('[data-song-key], input[type="search"]')).not.toBeNull());
}
/** Each row of the editor's songs table as title and pages, as the import list writes them. */
const closedSongs = () => within(editor()).queryAllByRole('listitem').map((li) => {
  const first = (li.querySelector('[data-field="page"]') as HTMLInputElement).value;
  const last = li.querySelector('.sr-only')?.parentElement?.lastChild?.textContent;
  return `${li.getAttribute('aria-label')}${first === last ? `p. ${first}` : `pp. ${first}–${last}`}`;
});

beforeEach(() => {
  reading.results = new Map<string, unknown>([[PLAIN, NO_OUTLINE]]);
  storage.store = new InMemoryChartStore();
  storage.mutate = vi.fn((fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(storage.store));
  // jsdom has no object URLs.
  let made = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${made++}`);
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe('ImportPdfsDialog: the editor pre-filled from the PDF\'s text', () => {
  it('opens on a text PDF with its songs guessed, and using them makes them the row\'s songs', async () => {
    openPdf(SONG_PAGES);
    renderDialog();
    await openEditor();
    expect(await within(editor()).findByText('3 songs')).toBeTruthy();
    expect(closedSongs()).toEqual(['Autumn Leavespp. 1–2', 'Wavepp. 3–4', 'Desafinadopp. 5–6']);
    expect(within(editor()).getAllByText('Guess')).toHaveLength(3);
    expect(within(editor()).getByText('3 songs are guesses from the page text.')).toBeTruthy();

    fireEvent.click(within(editor()).getByRole('button', { name: 'Use these songs' }));
    expect(screen.queryByRole('dialog', { name: /^Songs in / })).toBeNull();
    expect(within(row()).getByText('3 songs marked in this PDF')).toBeTruthy();
  });

  it('opens again on the songs used, none a guess, without reading the text again', async () => {
    const pageText = openPdf(SONG_PAGES);
    renderDialog();
    await openEditor();
    await within(editor()).findByText('3 songs');
    fireEvent.click(within(editor()).getByRole('button', { name: 'Use these songs' }));
    expect(pageText).toHaveBeenCalledTimes(6);

    await openEditor();
    expect(await within(editor()).findByText('3 songs')).toBeTruthy();
    expect(closedSongs()).toEqual(['Autumn Leavespp. 1–2', 'Wavepp. 3–4', 'Desafinadopp. 5–6']);
    expect(within(editor()).queryByText('Guess')).toBeNull();
    expect(within(editor()).queryByRole('button', { name: CLEAR })).toBeNull();
    expect(within(editor()).queryByText('Looking for song titles…')).toBeNull();
    expect(pageText).toHaveBeenCalledTimes(6);
  });

  it('opens empty on a scan', async () => {
    const pageText = openPdf(Array.from({ length: 6 }, () => BLANK_PAGE));
    renderDialog();
    await openEditor();
    await waitFor(() => expect(pageText).toHaveBeenCalledTimes(6));
    await waitFor(() => expect(within(editor()).queryByText('Looking for song titles…')).toBeNull());
    expect(within(editor()).getByText('No songs marked')).toBeTruthy();
    expect(within(editor()).queryByRole('button', { name: CLEAR })).toBeNull();
    expect(within(editor()).queryByText(GUESS_LINE)).toBeNull();
  });

  it('saves the songs as corrected: one title changed, the pages as guessed', async () => {
    openPdf(SONG_PAGES);
    renderDialog();
    await openEditor();
    await within(editor()).findByText('3 songs');
    fireEvent.change(
      within(editor()).getByRole('textbox', { name: 'Title of the song that starts on page 3' }),
      { target: { value: 'Wave (Vou Te Contar)' } },
    );
    expect(within(editor()).getAllByText('Guess')).toHaveLength(2);
    fireEvent.click(within(editor()).getByRole('button', { name: 'Use these songs' }));

    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    expect(saved[0].entries.map((e) => [e.title, e.first, e.last])).toEqual([
      ['Autumn Leaves', 1, 2], ['Wave (Vou Te Contar)', 3, 4], ['Desafinado', 5, 6],
    ]);
    expect(await storage.store.listCharts()).toEqual([]);
  });
});
