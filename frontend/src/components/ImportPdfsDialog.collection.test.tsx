// @vitest-environment jsdom
// The import list's row of a PDF with many songs: its songs with their titles and pages, the "Import as one chart"
// switch, the setlist offer and its cap, and what Import saves. The reader is mocked per file name (the manySongs
// fixture's outline), the store is an InMemoryChartStore, and `makeSetlist` is the prop App passes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { StoredCollection } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';
import type { OutlineNode } from '@/utils/pdfOutlineLogic';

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
  readPdfFacts: vi.fn(async () => ({ sha256: 'c'.repeat(64), pages: 12 })),
}));

import { ImportPdfsDialog } from './ImportPdfsDialog';

const FILE = 'Standards Vol 1.pdf';

/** The manySongs fixture's outline: A > [All of Me - C p2, Autumn Leaves - Gm p4], Blue Bossa p4, Wave p7; 12 pages. */
const MANY_SONGS: OutlineNode[] = [
  {
    title: 'A',
    page: 2,
    children: [
      { title: 'All of Me - C', page: 2, children: [] },
      { title: 'Autumn Leaves - Gm', page: 4, children: [] },
    ],
  },
  { title: 'Blue Bossa', page: 4, children: [] },
  { title: 'Wave', page: 7, children: [] },
];
const READ: ReadResult = {
  pages: 12, hasText: false, sha256: '9'.repeat(64),
  guess: { title: { value: 'Standards Vol 1', source: 'fileName' } },
  outline: MANY_SONGS,
  fileTitle: { value: 'Standards Vol 1', source: 'fileName' },
};

function pdf(name: string): File {
  return new File(['%PDF-1.4'], name, { type: 'application/pdf' });
}

function renderDialog(makeSetlist = vi.fn<(c: StoredCollection) => Promise<void>>(async () => {})) {
  render(
    <ImportPdfsDialog files={[pdf(FILE)]} instrument={null} shelf={[]} hostedRows={[]} takenChartIds={new Set()}
      makeSetlist={makeSetlist} onClose={vi.fn()} />,
  );
  return { makeSetlist };
}

const row = () => screen.getByRole('group', { name: FILE });
const songs = () => within(row()).queryByRole('list', { name: '4 songs found in this PDF' });
const songRows = () => within(songs()!).getAllByRole('listitem');
const importButton = () => screen.getByRole('button', { name: 'Import 1' }) as HTMLButtonElement;
const asOneSwitch = () => within(row()).getByRole('switch', { name: 'Import as one chart' });
const setlistBox = () =>
  within(row()).getByRole('checkbox', { name: "Also make a setlist in the book's order" }) as HTMLInputElement;

async function readDone() {
  await waitFor(() => expect(songs()).not.toBeNull());
}

beforeEach(() => {
  reading.results = new Map([[FILE, READ]]);
  storage.store = new InMemoryChartStore();
  storage.mutate = vi.fn((fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(storage.store));
});

describe('ImportPdfsDialog: a PDF with many songs', () => {
  it('shows its file line, its songs with title and pages, the switch and the setlist offer', async () => {
    renderDialog();
    await readDone();
    const g = row();
    expect(within(g).getByText(FILE)).toBeTruthy();
    expect(within(g).getByText('4 songs found in this PDF')).toBeTruthy();
    expect(asOneSwitch().getAttribute('aria-checked')).toBe('false');
    expect(setlistBox().checked).toBe(false);
    expect(setlistBox().disabled).toBe(false);

    // The file line keeps Title and Written for; nothing stores a composer or key per file.
    const fileTitle = within(g).getAllByRole('textbox', { name: 'Title' })[0] as HTMLInputElement;
    expect(fileTitle.value).toBe('Standards Vol 1');
    expect(songs()!.contains(fileTitle)).toBe(false);
    expect(within(g).getByRole('combobox', { name: 'Written for' })).toBeTruthy();
    expect(within(g).queryByRole('textbox', { name: 'Composer' })).toBeNull();
    expect(within(g).queryByRole('combobox', { name: 'Key' })).toBeNull();

    const entries = songRows();
    expect(entries).toHaveLength(4);
    const titles = entries.map((e) => (within(e).getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value);
    expect(titles).toEqual(['All of Me', 'Autumn Leaves', 'Blue Bossa', 'Wave']);
    const pages = entries.map((e) => [
      (within(e).getByRole('spinbutton', { name: 'From page' }) as HTMLInputElement).value,
      (within(e).getByRole('spinbutton', { name: 'To page' }) as HTMLInputElement).value,
    ]);
    expect(pages).toEqual([['2', '3'], ['4', '4'], ['4', '6'], ['7', '12']]);
    for (const e of entries) {
      expect(within(e).queryByRole('textbox', { name: 'Composer' })).toBeNull();
      expect(within(e).queryByRole('combobox', { name: 'Key' })).toBeNull();
      expect(within(e).queryByRole('combobox', { name: 'Written for' })).toBeNull();
    }
    expect(importButton().disabled).toBe(false);
  });

  it('a bad page range blocks Import with its line; leaving that song out frees it', async () => {
    renderDialog();
    await readDone();
    const wave = songRows()[3];
    fireEvent.change(within(wave).getByRole('spinbutton', { name: 'To page' }), { target: { value: '13' } });
    expect(within(wave).getByText('Pages must be between 1 and 12, first before last')).toBeTruthy();
    expect(importButton().disabled).toBe(true);
    fireEvent.click(within(wave).getByRole('button', { name: 'Leave this song out' }));
    expect(importButton().disabled).toBe(false);
    expect(within(songRows()[3]).getByRole('button', { name: 'Include this song' })).toBeTruthy();
  });

  it('a cleared file title blocks Import with its line', async () => {
    renderDialog();
    await readDone();
    const fileTitle = within(row()).getAllByRole('textbox', { name: 'Title' })[0];
    fireEvent.change(fileTitle, { target: { value: '' } });
    expect(within(row()).getByText('Give this PDF a title')).toBeTruthy();
    expect(importButton().disabled).toBe(true);
  });

  it('"Import as one chart" hides the songs and draws an ordinary PDF row', async () => {
    renderDialog();
    await readDone();
    fireEvent.click(asOneSwitch());
    expect(asOneSwitch().getAttribute('aria-checked')).toBe('true');
    expect(songs()).toBeNull();
    expect(within(row()).queryByRole('checkbox', { name: "Also make a setlist in the book's order" })).toBeNull();
    expect(within(row()).getByRole('textbox', { name: 'Composer' })).toBeTruthy();
    expect(within(row()).getByRole('combobox', { name: 'Key' })).toBeTruthy();
    expect(within(row()).getAllByRole('textbox', { name: 'Title' })).toHaveLength(1);
  });

  it('Import saves one PDF with many songs and no chart, and makes no setlist when not asked', async () => {
    const { makeSetlist } = renderDialog();
    await readDone();
    fireEvent.click(importButton());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    const saved = await storage.store.listCollections();
    expect(saved).toHaveLength(1);
    expect(saved[0].title).toBe('Standards Vol 1');
    expect(saved[0].entries.map((e) => e.title)).toEqual(['All of Me', 'Autumn Leaves', 'Blue Bossa', 'Wave']);
    expect(await storage.store.listCharts()).toEqual([]);
    expect(makeSetlist).not.toHaveBeenCalled();
  });

  it('with the setlist box checked, makeSetlist is called once with the saved PDF when the queue ends', async () => {
    const { makeSetlist } = renderDialog();
    await readDone();
    fireEvent.click(setlistBox());
    expect(setlistBox().checked).toBe(true);
    fireEvent.click(importButton());
    await waitFor(() => expect(makeSetlist).toHaveBeenCalledTimes(1));
    const c = makeSetlist.mock.calls[0][0];
    expect(c.title).toBe('Standards Vol 1');
    expect(c.entries).toHaveLength(4);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy());
    expect(makeSetlist).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Saved. The setlist could not be made.')).toBeNull();
  });

  it('when making the setlist fails, the saved row says so', async () => {
    const makeSetlist = vi.fn<(c: StoredCollection) => Promise<void>>(async () => { throw new Error('offline'); });
    renderDialog(makeSetlist);
    await readDone();
    fireEvent.click(setlistBox());
    fireEvent.click(importButton());
    await waitFor(() => expect(screen.getByText('Saved. The setlist could not be made.')).toBeTruthy());
    expect(makeSetlist).toHaveBeenCalledTimes(1);
  });

  it('above the cap the setlist offer is off, cannot be turned on, and says why', async () => {
    const outline: OutlineNode[] = Array.from({ length: 201 }, (_, i) => ({ title: `Song ${i + 1}`, page: i + 1, children: [] }));
    reading.results.set(FILE, { ...READ, pages: 201, outline });
    renderDialog();
    await waitFor(() => expect(within(row()).queryByText('201 songs found in this PDF')).not.toBeNull());
    expect(setlistBox().disabled).toBe(true);
    expect(setlistBox().checked).toBe(false);
    expect(within(row()).getByText('A setlist holds at most 200 songs.')).toBeTruthy();
  });

  it('says how many bookmarks were left out', async () => {
    reading.results.set(FILE, { ...READ, outline: [...MANY_SONGS, { title: 'Gone', page: null, children: [] }] });
    renderDialog();
    await readDone();
    expect(within(row()).getByText('1 bookmark did not point at a page and is left out')).toBeTruthy();
  });

  it('says it in the plural for two', async () => {
    const gone = { title: 'Gone', page: null, children: [] };
    reading.results.set(FILE, { ...READ, outline: [...MANY_SONGS, gone, { ...gone, title: 'Also gone' }] });
    renderDialog();
    await readDone();
    expect(within(row()).getByText('2 bookmarks did not point at a page and are left out')).toBeTruthy();
  });
});
