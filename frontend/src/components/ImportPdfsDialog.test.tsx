// @vitest-environment jsdom
// The import list for many PDFs and its saving view (chart import Phase 2, Task 8). The reader is mocked per file
// name, so pdfjs never loads; the store is an InMemoryChartStore whose uploadPdf is spied. Plain DOM assertions, as
// every component test here.
import { describe, it, expect, vi, beforeEach, type MockInstance } from 'vitest';
import { act, render, renderHook, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { getInstrumentById, type SongSummary } from '@/types/catalog';
import { InMemoryChartStore, type ImportWriteOptions, type PdfUploadInput } from '@/storage/chartStore';
import { DriveError } from '@/storage/driveTypes';
import type { ReadResult } from '@/services/importGuess';

const reading = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  gate: Promise.resolve() as Promise<void>,
}));
vi.mock('@/services/importGuess', () => ({
  readAndGuess: vi.fn(async (file: File) => {
    await reading.gate;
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
  // One hash per file name: the same bytes twice are refused by the store.
  readPdfFacts: vi.fn(async (file: File) => ({ sha256: `${file.name}-bytes`.padEnd(64, 'a'), pages: 2 })),
}));

import { readAndGuess } from '@/services/importGuess';
import { useImportReading } from '@/hooks/useImportReading';
import { ImportPdfsDialog } from './ImportPdfsDialog';

const TAKEN: ReadonlySet<string> = new Set(['nico/other']);
const ST_LOUIS = 'St Louis Blues - G.pdf';
const AFTER = 'after_youve_gone_Bb_tenor.pdf';
const CARELESS = 'Careless Love.pdf';

const RESULTS: Record<string, ReadResult> = {
  [ST_LOUIS]: {
    pages: 2, hasText: true, sha256: '1'.repeat(64),
    guess: {
      title: { value: 'St. Louis Blues', source: 'pageTop' },
      composer: { value: 'W. C. Handy', source: 'pageCredit' },
      pageKey: { value: 'g', source: 'fileName' },
    },
  },
  [AFTER]: {
    pages: 2, hasText: true, sha256: '2'.repeat(64),
    guess: {
      title: { value: "After You've Gone", source: 'pageTop' },
      composer: { value: 'Turner Layton', source: 'pageCredit', label: 'Music by' },
      writtenFor: { value: 'Bb', source: 'fileName' },
      pageKey: { value: 'c', source: 'pageChords' },
    },
  },
  [CARELESS]: {
    pages: 1, hasText: false, sha256: '3'.repeat(64),
    guess: { title: { value: 'Careless Love', source: 'fileName' } },
  },
};

function pdf(name: string): File {
  return new File(['%PDF-1.4'], name, { type: 'application/pdf' });
}
const FILES = [pdf(ST_LOUIS), pdf(AFTER), pdf(CARELESS)];

interface Deferred { promise: Promise<void>; resolve: () => void }
function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

type UploadArgs = [string, Blob, PdfUploadInput | undefined, ImportWriteOptions | undefined];

function renderDialog(props: Partial<React.ComponentProps<typeof ImportPdfsDialog>> = {}) {
  const onClose = vi.fn();
  render(
    <ImportPdfsDialog files={FILES} instrument={null} shelf={[]} hostedRows={[]} takenChartIds={TAKEN}
      makeSetlist={async () => {}} onClose={onClose} {...props} />,
  );
  return { onClose };
}

const group = (name: string) => screen.getByRole('group', { name });
const titleOf = (g: HTMLElement) => within(g).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
const composerOf = (g: HTMLElement) => within(g).getByRole('textbox', { name: 'Composer' }) as HTMLInputElement;
const keyOf = (g: HTMLElement) => within(g).getByRole('combobox', { name: 'Key' }) as HTMLSelectElement;
const writtenForOf = (g: HTMLElement) => within(g).getByRole('combobox', { name: 'Written for' }) as HTMLSelectElement;
const shown = (s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? '';
const importButton = (n: number) => screen.getByRole('button', { name: `Import ${n}` }) as HTMLButtonElement;

/** The text an element's aria-describedby points at; null when it has none. */
function description(el: HTMLElement): string | null {
  const ids = el.getAttribute('aria-describedby');
  if (!ids) return null;
  return ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

async function readAll() {
  await waitFor(() => expect(screen.queryByText(/^Reading \d+ of \d+…$/)).toBeNull());
  await waitFor(() => expect(within(group(CARELESS)).queryByText('Reading…')).toBeNull());
}

let upload: MockInstance<InMemoryChartStore['uploadPdf']>;
let realUpload: InMemoryChartStore['uploadPdf'];

describe('ImportPdfsDialog', () => {
  beforeEach(() => {
    reading.results = new Map(Object.entries(RESULTS));
    reading.gate = Promise.resolve();
    storage.store = new InMemoryChartStore();
    storage.mutate = vi.fn((fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(storage.store));
    realUpload = storage.store.uploadPdf.bind(storage.store);
    upload = vi.spyOn(storage.store, 'uploadPdf');
  });

  it('(a) reads every file and shows each guess with where it came from', async () => {
    const gate = deferred();
    reading.gate = gate.promise;
    renderDialog();
    expect(screen.getByRole('heading', { name: 'Import 3 PDFs' })).toBeTruthy();
    expect(screen.getByText('Reading 0 of 3…').getAttribute('role')).toBe('status');
    expect(importButton(3).disabled).toBe(true);

    await act(async () => { gate.resolve(); });
    await readAll();

    const stLouis = group(ST_LOUIS);
    expect(titleOf(stLouis).value).toBe('St. Louis Blues');
    expect(description(titleOf(stLouis))).toBe('Read from the top of page 1');
    // The source line is also the field's native tooltip, and its hidden span sits outside the field's label.
    expect(titleOf(stLouis).getAttribute('title')).toBe('Read from the top of page 1');
    const source = document.getElementById(titleOf(stLouis).getAttribute('aria-describedby')!)!;
    expect(source.closest('label')).toBeNull();
    expect(composerOf(stLouis).value).toBe('W. C. Handy');
    expect(shown(keyOf(stLouis))).toBe('G Major');
    expect(description(keyOf(stLouis))).toBe('Read from the file name');
    expect(titleOf(stLouis).className).toContain('bg-accent-tint');
    expect(titleOf(stLouis).className).toContain('border-accent');

    const after = group(AFTER);
    expect(description(composerOf(after))).toBe('Read from "Music by" on page 1');
    expect(shown(writtenForOf(after))).toBe('B♭ instruments');

    const careless = group(CARELESS);
    expect(within(careless).getByText('1 page, no text')).toBeTruthy();
    expect(composerOf(careless).value).toBe('');
    expect(description(composerOf(careless))).toBe('Not found');
    expect(composerOf(careless).getAttribute('title')).toBeNull();
    expect(composerOf(careless).className).toContain('border-dashed');
    expect(keyOf(careless).className).toContain('border-dashed');

    expect(screen.getByText('3 files, 5 pages. They are saved to your Google Drive.')).toBeTruthy();
    expect(importButton(3).disabled).toBe(false);
  });

  it('(b) a file left out is counted out and can be included again', async () => {
    renderDialog();
    await readAll();
    fireEvent.click(within(group(AFTER)).getByRole('button', { name: 'Leave this file out' }));
    expect(importButton(2)).toBeTruthy();
    const after = group(AFTER);
    const include = within(after).getByRole('button', { name: 'Include this file' });
    // Only the file line is dimmed; the fields are active controls and keep their contrast.
    expect(within(after).getByText(AFTER).closest('.opacity-60')).not.toBeNull();
    expect(titleOf(after).closest('.opacity-60')).toBeNull();
    expect(writtenForOf(after).closest('.opacity-60')).toBeNull();
    // The button is in flow beside the file line, and comes before the fields in tab order.
    expect(include.closest('.absolute')).toBeNull();
    const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(within(after).getByText(AFTER), include)).toBe(true);
    expect(follows(include, titleOf(after))).toBe(true);
  });

  it('a file name wraps after _ . - and spaces; from md up the file column is at least 14rem, as in the header', async () => {
    const files = [pdf(AFTER), pdf('Wave - Bb.concert.pdf')];
    reading.results.set('Wave - Bb.concert.pdf', { pages: 1, hasText: true, sha256: '4'.repeat(64), guess: {} });
    renderDialog({ files });
    await waitFor(() => expect(screen.queryByText(/^Reading \d+ of \d+…$/)).toBeNull());
    const name = within(group(AFTER)).getByText(AFTER);
    expect(name.textContent).toBe(AFTER);
    // after_ youve_ gone_ Bb_ tenor. pdf
    expect(name.querySelectorAll('wbr')).toHaveLength(5);
    const wave = within(group('Wave - Bb.concert.pdf')).getByText('Wave - Bb.concert.pdf');
    // "Wave - " wraps at its spaces; after "-", "Bb." and "concert."
    expect(wave.querySelectorAll('wbr')).toHaveLength(3);
    const template = 'md:grid-cols-[minmax(14rem,1.4fr)_';
    expect(group(AFTER).className).toContain(template);
    expect(screen.getByText('File', { exact: true }).parentElement!.className).toContain(template);
  });

  it('a file still reading, once left out, no longer holds up Import; the reading line still counts it', async () => {
    reading.results.set('Stuck.pdf', new Promise(() => {}));
    renderDialog({ files: [pdf(ST_LOUIS), pdf('Stuck.pdf')] });
    await waitFor(() => expect(titleOf(group(ST_LOUIS)).value).toBe('St. Louis Blues'));
    expect(screen.getByText('Reading 1 of 2…')).toBeTruthy();
    expect(importButton(2).disabled).toBe(true);
    fireEvent.click(within(group('Stuck.pdf')).getByRole('button', { name: 'Leave this file out' }));
    expect(importButton(1).disabled).toBe(false);
    expect(screen.getByText('Reading 1 of 2…')).toBeTruthy();
  });

  it('(c) a file already among your charts is left out with its reason', async () => {
    const held = {
      title: 'Careless Love', song_id: 'drv:h', format: 'pdf-upload', pdf_file_id: 'h', default_key: '',
    } as SongSummary;
    renderDialog({ shelf: [held] });
    await readAll();
    const careless = group(CARELESS);
    expect(within(careless).getByText('Already in your charts')).toBeTruthy();
    expect(within(careless).getByRole('button', { name: 'Include this file' })).toBeTruthy();
    expect(importButton(2)).toBeTruthy();
  });

  it('(d) a cleared title blocks the import until it is changed', async () => {
    renderDialog();
    await readAll();
    fireEvent.change(titleOf(group(ST_LOUIS)), { target: { value: '' } });
    expect(within(group(ST_LOUIS)).getByText('Give this file a title')).toBeTruthy();
    expect(screen.getByText('Some files need a change or to be left out.').closest('[role="status"]')).not.toBeNull();
    expect(importButton(3).disabled).toBe(true);
  });

  it('(e) Import saves every file in order with its details, then Done closes', async () => {
    const { onClose } = renderDialog();
    await readAll();
    fireEvent.click(importButton(3));
    expect(screen.getByRole('heading', { name: 'Saving to your Google Drive' })).toBeTruthy();
    await waitFor(() => expect(screen.getByText('3 of 3 saved.')).toBeTruthy());

    const calls = upload.mock.calls as unknown as UploadArgs[];
    expect(calls.map((c) => c[0])).toEqual(['St. Louis Blues', "After You've Gone", 'Careless Love']);
    expect(calls[1][2]).toMatchObject({ composer: 'Turner Layton', writtenFor: 'Bb', key: 'bf' });
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('3');
    expect(bar.getAttribute('aria-valuemax')).toBe('3');
    expect(bar.getAttribute('aria-valuetext')).toBe('3 of 3 saved');
    expect(bar.getAttribute('aria-labelledby')).toBe(
      screen.getByRole('heading', { name: 'Saving to your Google Drive' }).id,
    );
    expect(bar.getAttribute('aria-label')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('(f) a failed file says why and can be tried again', async () => {
    let failed = false;
    upload.mockImplementation(async (...args: UploadArgs) => {
      if (args[0] === "After You've Gone" && !failed) {
        failed = true;
        throw new DriveError('network', 'x');
      }
      return realUpload(...args);
    });
    renderDialog();
    await readAll();
    fireEvent.click(importButton(3));
    await waitFor(() => expect(screen.getByText('2 of 3 saved.')).toBeTruthy());

    const after = group(AFTER);
    expect(within(after).getByText('Not saved')).toBeTruthy();
    expect(within(after).getByText("after_youve_gone_Bb_tenor.pdf: Couldn't reach Google Drive.")).toBeTruthy();
    expect(within(group(ST_LOUIS)).getByText('Saved')).toBeTruthy();
    expect(within(group(CARELESS)).getByText('Saved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Try the \d+ again$/ })).toBeNull();

    const tryAgain = within(after).getByRole('button', { name: 'Try again' });
    tryAgain.focus();
    fireEvent.click(tryAgain);
    // The tapped button unmounts as the retry runs; focus goes to the heading, never to the page.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Saving to your Google Drive' }));
    await waitFor(() => expect(within(group(AFTER)).getByText('Saved')).toBeTruthy());
    expect(screen.getByText('3 of 3 saved.')).toBeTruthy();
  });

  it('(f2) a failed file offers no retry while the batch still runs', async () => {
    const gate = deferred();
    upload.mockImplementation(async (...args: UploadArgs) => {
      if (args[0] === "After You've Gone") throw new DriveError('network', 'x');
      if (args[0] === 'Careless Love') await gate.promise;
      return realUpload(...args);
    });
    renderDialog();
    await readAll();
    fireEvent.click(importButton(3));
    await waitFor(() => expect(within(group(AFTER)).getByText('Not saved')).toBeTruthy());
    expect(within(group(CARELESS)).getByText('Saving')).toBeTruthy();
    expect(within(group(AFTER)).queryByRole('button', { name: 'Try again' })).toBeNull();

    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(within(group(AFTER)).getByRole('button', { name: 'Try again' })).toBeTruthy());
  });

  it('(g) the view stays open while saving; Stop leaves the rest to try again', async () => {
    const gate = deferred();
    let first = true;
    upload.mockImplementation(async (...args: UploadArgs) => {
      if (first) {
        first = false;
        await gate.promise;
      }
      return realUpload(...args);
    });
    const { onClose } = renderDialog();
    await readAll();
    fireEvent.click(importButton(3));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    // The live region holds only the count; the two lines beside it are plain text.
    expect(screen.getByText('0 of 3 saved.').closest('[aria-live]')?.textContent).toBe('0 of 3 saved.');
    expect(screen.getByText('Saved charts are already in your library.').closest('[aria-live]')).toBeNull();
    expect(screen.getByText('Keep this open until it finishes.').closest('[aria-live]')).toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('import-pdfs-backdrop'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Stop after this file' }));
    const stopping = screen.getByRole('button', { name: 'Stopping after this file…' }) as HTMLButtonElement;
    expect(stopping.disabled).toBe(true);

    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(within(group(ST_LOUIS)).getByText('Saved')).toBeTruthy());
    for (const name of [AFTER, CARELESS]) {
      expect(within(group(name)).getByText('Not saved')).toBeTruthy();
      expect(within(group(name)).getByText(`${name}: Stopped before saving.`)).toBeTruthy();
    }

    const tryAll = screen.getByRole('button', { name: 'Try the 2 again' });
    tryAll.focus();
    fireEvent.click(tryAll);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Saving to your Google Drive' }));
    await waitFor(() => expect(screen.getByText('3 of 3 saved.')).toBeTruthy());
    expect(upload).toHaveBeenCalledTimes(3);

    // The dialog takes its new close handler in an effect after the render that shows "3 of 3 saved.", and waitFor can
    // see that text before the effect runs (a busy machine, CI). Escape is pressed until the finished view takes it.
    await waitFor(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalled();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('(h) Cancel closes without saving anything', async () => {
    const { onClose } = renderDialog();
    await readAll();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
  });

  it('(i) written for starts at the player\'s instrument, unmarked', async () => {
    renderDialog({ instrument: getInstrumentById('trumpet') ?? null });
    await readAll();
    const writtenFor = writtenForOf(group(CARELESS));
    expect(shown(writtenFor)).toBe('B♭ instruments');
    expect(description(writtenFor)).toBe('Not found');
    expect(writtenFor.className).toContain('border-dashed');
  });

  it('a file that is not a PDF shows its note and no fields, and is never read', async () => {
    const gate = deferred();
    reading.gate = gate.promise;
    renderDialog({ files: [...FILES, new File(['hello'], 'notes.txt', { type: 'text/plain' })] });
    expect(screen.getByText('Reading 0 of 3…')).toBeTruthy();
    await act(async () => { gate.resolve(); });
    await readAll();

    const notes = group('notes.txt');
    expect(within(notes).getByText('notes.txt')).toBeTruthy();
    expect(within(notes).getByText('Not a PDF')).toBeTruthy();
    expect(within(notes).queryAllByRole('textbox')).toHaveLength(0);
    expect(within(notes).queryAllByRole('combobox')).toHaveLength(0);
    expect(within(notes).queryAllByRole('button')).toHaveLength(0);
    expect(vi.mocked(readAndGuess).mock.calls.map((c) => (c[0] as File).name)).toEqual([ST_LOUIS, AFTER, CARELESS]);
    expect(importButton(3)).toBeTruthy();
  });

  it('a title typed while the file is read stays, and the other guesses land', async () => {
    const gate = deferred();
    reading.gate = gate.promise;
    renderDialog();
    fireEvent.change(titleOf(group(ST_LOUIS)), { target: { value: 'Saint Louis Blues' } });
    await act(async () => { gate.resolve(); });
    await readAll();

    const stLouis = group(ST_LOUIS);
    expect(titleOf(stLouis).value).toBe('Saint Louis Blues');
    expect(description(titleOf(stLouis))).toBeNull();
    expect(titleOf(stLouis).getAttribute('title')).toBeNull();
    expect(composerOf(stLouis).value).toBe('W. C. Handy');
    expect(description(composerOf(stLouis))).toBe('Read from the top of page 1');
    expect(shown(keyOf(stLouis))).toBe('G Major');
  });

  it('a second copy of the same file is left out and named', async () => {
    const same = 'f'.repeat(64);
    reading.results.set('Wave.pdf', {
      pages: 1, hasText: true, sha256: same, guess: { title: { value: 'Wave', source: 'pageTop' } },
    } satisfies ReadResult);
    reading.results.set('Wave copy.pdf', {
      pages: 1, hasText: true, sha256: same, guess: { title: { value: 'Wave Copy', source: 'pageTop' } },
    } satisfies ReadResult);
    renderDialog({ files: [pdf('Wave.pdf'), pdf('Wave copy.pdf')] });
    await waitFor(() => expect(screen.queryByText(/^Reading \d+ of \d+…$/)).toBeNull());
    const second = group('Wave copy.pdf');
    expect(within(second).getByText('Same file as Wave.pdf')).toBeTruthy();
    expect(within(second).getByRole('button', { name: 'Include this file' })).toBeTruthy();
    expect(importButton(1)).toBeTruthy();
  });
});

describe('useImportReading', () => {
  beforeEach(() => {
    reading.results = new Map(Object.entries(RESULTS));
    reading.gate = Promise.resolve();
  });

  it('reads the pending rows one at a time, in order, each once', async () => {
    const rows = FILES.map((file, i) => ({ id: `row-${i}`, file, read: 'pending' as const }));
    const onRead = vi.fn();
    const gate = deferred();
    reading.gate = gate.promise;
    const { rerender } = renderHook(({ r }) => useImportReading(r, new Map(), onRead), { initialProps: { r: rows } });
    expect(vi.mocked(readAndGuess)).toHaveBeenCalledTimes(1);
    rerender({ r: [...rows] });
    expect(vi.mocked(readAndGuess)).toHaveBeenCalledTimes(1);

    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(3));
    expect(onRead.mock.calls.map((c) => c[0])).toEqual(['row-0', 'row-1', 'row-2']);
    expect(vi.mocked(readAndGuess).mock.calls.map((c) => (c[0] as File).name)).toEqual([ST_LOUIS, AFTER, CARELESS]);
    expect(onRead.mock.calls[2][1]).toEqual(RESULTS[CARELESS]);
  });

  it('skips rows already read, and gives a file that cannot be read an empty result', async () => {
    reading.results.delete(AFTER);
    const rows = [
      { id: 'row-0', file: FILES[0], read: 'done' as const },
      { id: 'row-1', file: FILES[1], read: 'pending' as const },
    ];
    const onRead = vi.fn();
    renderHook(() => useImportReading(rows, new Map(), onRead));
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(onRead).toHaveBeenCalledWith('row-1', { pages: null, hasText: false, guess: {}, sha256: null });
  });

  it('dispatches nothing after unmount', async () => {
    const gate = deferred();
    reading.gate = gate.promise;
    const rows = [{ id: 'row-0', file: FILES[0], read: 'pending' as const }];
    const onRead = vi.fn();
    const { unmount } = renderHook(() => useImportReading(rows, new Map(), onRead));
    unmount();
    await act(async () => { gate.resolve(); });
    await new Promise((r) => setTimeout(r, 0));
    expect(onRead).not.toHaveBeenCalled();
  });
});
