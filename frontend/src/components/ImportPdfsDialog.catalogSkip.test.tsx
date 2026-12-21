// @vitest-environment jsdom
// "Mark the songs in this PDF" in the import list with the real contents editor over a fake open PDF, and a hosted
// catalog: a marked song the catalog already has is left out of the import. The mocks are those of
// ImportPdfsDialog.guesses.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';
import type { ThumbDoc } from '@/services/pdfPageThumb';
import { titledPage, untitledPage } from '@/test/pageTextFakes';
import type { SongSummary } from '@/types/catalog';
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
const NOTE = 'Left out: the catalog already has this song.';
const ALL = 'The catalog already has every song marked here, so there is nothing to add. Mark a song it does not have.';
const HOSTED = [
  { title: 'Lush Life', song_id: 'lush-life', format: 'standard' },
  { title: 'Act Naturally', song_id: 'act-naturally', format: 'barstock' },
] as SongSummary[];
const NO_OUTLINE: ReadResult = {
  pages: 6, hasText: true, sha256: '8'.repeat(64),
  guess: { title: { value: 'Autumn Leaves', source: 'pageTop' } },
  outline: null,
  fileTitle: { value: 'Gig Tunes', source: 'fileName' },
};
const SONG_PAGES: readonly FirstPageText[] = [
  titledPage('Lush Life - Db Chords'), untitledPage(), titledPage('My Own Tune'), untitledPage(), titledPage('Desafinado'), untitledPage(),
];
const ALL_HOSTED_PAGES: readonly FirstPageText[] = [
  titledPage('Lush Life - Db Chords'), untitledPage(), untitledPage(), titledPage('Act Naturally - E Chords'), untitledPage(), untitledPage(),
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
    <ImportPdfsDialog files={[file]} instrument={null} shelf={[]} hostedRows={HOSTED} takenChartIds={new Set()}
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

const entries = () => within(row()).getAllByRole('listitem');
const titleOf = (li: HTMLElement) => (within(li).getByRole('textbox', { name: 'Title' }) as HTMLInputElement);

describe('ImportPdfsDialog: a marked song the catalog already has', () => {
  it('is shown left out in the editor, arrives left out in the list with no way back, and is not imported', async () => {
    openPdf(SONG_PAGES);
    renderDialog();
    await openEditor();
    expect(await within(editor()).findByText('3 songs')).toBeTruthy();
    expect(closedSongs()).toEqual(['Lush Life - Db Chordspp. 1–2', 'My Own Tunepp. 3–4', 'Desafinadopp. 5–6']);
    expect(within(editor()).getAllByText(NOTE)).toHaveLength(1);
    expect(within(editor()).getByText('1 song is left out: the catalog already has it.')).toBeTruthy();
    fireEvent.click(within(editor()).getByRole('button', { name: 'Use these songs' }));

    const [lush, mine, desafinado] = entries();
    expect(titleOf(lush).value).toBe('Lush Life - Db Chords');
    expect(titleOf(lush).disabled).toBe(true);
    expect(within(lush).getByText(NOTE)).toBeTruthy();
    expect(within(lush).queryByRole('button', { name: 'Include this song' })).toBeNull();
    expect(within(lush).queryByRole('button', { name: 'Leave this song out' })).toBeNull();
    for (const kept of [mine, desafinado]) {
      expect(within(kept).queryByText(NOTE)).toBeNull();
      expect(within(kept).getByRole('button', { name: 'Leave this song out' })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Import 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    // The left-out song is not written; the song after it keeps its own pages.
    expect(saved[0].entries.map((e) => [e.title, e.first, e.last])).toEqual([['My Own Tune', 3, 4], ['Desafinado', 5, 6]]);
  });

  it('is still left out when the editor is opened again on the row\'s songs', async () => {
    openPdf(SONG_PAGES);
    renderDialog();
    await openEditor();
    await within(editor()).findByText('3 songs');
    fireEvent.click(within(editor()).getByRole('button', { name: 'Use these songs' }));

    await openEditor();
    expect(await within(editor()).findByText('3 songs')).toBeTruthy();
    expect(within(editor()).getAllByText(NOTE)).toHaveLength(1);
    fireEvent.click(within(editor()).getByRole('button', { name: 'Use these songs' }));
    const [lush, mine] = entries();
    expect(within(lush).getByText(NOTE)).toBeTruthy();
    expect(within(lush).queryByRole('button', { name: 'Include this song' })).toBeNull();
    expect(within(mine).getByRole('button', { name: 'Leave this song out' })).toBeTruthy();
  });

  it('with every marked song in the catalog, does not offer "Use these songs" and says why', async () => {
    openPdf(ALL_HOSTED_PAGES);
    renderDialog();
    await openEditor();
    expect(await within(editor()).findByText('2 songs')).toBeTruthy();
    expect(within(editor()).getByText('2 songs are left out: the catalog already has them.')).toBeTruthy();
    expect(within(editor()).getByText(ALL)).toBeTruthy();
    expect((within(editor()).getByRole('button', { name: 'Use these songs' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
