// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { getInstrumentById } from '@/types/catalog';

const storage = vi.hoisted(() => ({
  status: 'connected', version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(),
  store: { uploadPdf: vi.fn(async (...args: unknown[]) => ({ id: 'f', title: args[0] as string, format: 'pdf-upload' })) },
  mutate: vi.fn(async (fn: (s: unknown) => Promise<unknown>) => fn(storage.store)),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

const publisherState = vi.hoisted(() => ({
  value: { publisher: { slug: 'nico' } as { slug: string } | null, loading: false, error: null as string | null },
}));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => publisherState.value }));

const facts = vi.hoisted(() => ({ readPdfFacts: vi.fn() }));
vi.mock('@/services/pdfFacts', () => facts);

const reading = vi.hoisted(() => ({ readAndGuess: vi.fn() }));
vi.mock('@/services/importGuess', () => reading);

import { AddChartDialog } from './AddChartDialog';
import { DuplicateBytesError, DuplicateTitleError } from '@/storage/chartStore';
import type { ReadResult } from '@/services/importGuess';
import type { SongSummary } from '@/types/catalog';
import type { HeldBook } from '@/utils/removeBookLogic';

const TRUMPET = getInstrumentById('trumpet') ?? null;
const T: ReadonlySet<string> = new Set(['nico/other-song']);

function pickFile(input: HTMLElement, file: File) {
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  fireEvent.change(input);
}

function renderDialog(props: Partial<React.ComponentProps<typeof AddChartDialog>> = {}) {
  return render(
    <AddChartDialog onClose={vi.fn()} onAdded={vi.fn()} instrument={TRUMPET} takenChartIds={T} hostedRows={[]}
      onPickedMany={vi.fn()} {...props} />,
  );
}

const addButton = () => screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement;
/** Add, once the file's read has settled (a picked PDF waits for its outline). */
async function clickAdd() {
  await waitFor(() => expect(addButton().disabled).toBe(false));
  fireEvent.click(addButton());
}

function pickBlueBossa() {
  pickFile(screen.getByLabelText('PDF file'), new File(['%PDF'], 'Blue_Bossa.pdf', { type: 'application/pdf' }));
}

describe('AddChartDialog', () => {
  beforeEach(() => {
    storage.store.uploadPdf.mockClear();
    publisherState.value = { publisher: { slug: 'nico' }, loading: false, error: null };
    facts.readPdfFacts.mockReset();
    facts.readPdfFacts.mockResolvedValue({ sha256: 'a'.repeat(64), pages: 2 });
    reading.readAndGuess.mockReset();
    // Phase 1's cases: a read that finds nothing leaves the fields as the file name filled them.
    reading.readAndGuess.mockResolvedValue({ pages: 2, hasText: false, guess: {}, sha256: null } satisfies ReadResult);
  });
  afterEach(() => {
    cleanup();
  });

  it('prefills the title from the file, uploads with the details, and calls onAdded', async () => {
    const onAdded = vi.fn(); const onClose = vi.fn();
    renderDialog({ onAdded, onClose });
    pickBlueBossa();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Blue Bossa');
    expect((screen.getByLabelText('B♭ instruments') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Key, as written on the page') as HTMLSelectElement).selectedOptions[0].textContent).toBe('Not set');
    expect((screen.getByLabelText('Composer') as HTMLInputElement).value).toBe('');
    await clickAdd();
    await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalledWith(
      'Blue Bossa', expect.any(File),
      { writtenFor: 'Bb', sha256: 'a'.repeat(64), pages: 2, publisherSlug: 'nico', takenChartIds: T },
    ));
    expect(onAdded).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('sends the composer and the key as concert pitch', async () => {
    renderDialog();
    pickBlueBossa();
    fireEvent.change(screen.getByLabelText('Composer'), { target: { value: 'Jobim' } });
    fireEvent.change(screen.getByLabelText('Key, as written on the page'), { target: { value: 'g' } });
    expect(screen.getByRole('option', { name: 'G Major' })).toBeTruthy();
    await clickAdd();
    await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
    expect(storage.store.uploadPdf.mock.calls[0][2]).toMatchObject({ composer: 'Jobim', key: 'f', writtenFor: 'Bb' });
  });

  it('leaves out publisherSlug when there is no publisher', async () => {
    publisherState.value = { publisher: null, loading: false, error: null };
    renderDialog();
    pickBlueBossa();
    await clickAdd();
    await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
    expect(storage.store.uploadPdf.mock.calls[0][2]).not.toHaveProperty('publisherSlug');
  });

  it('does not wait on a publisher that is still loading', async () => {
    publisherState.value = { publisher: null, loading: true, error: null };
    renderDialog();
    pickBlueBossa();
    await clickAdd();
    await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
    expect(storage.store.uploadPdf.mock.calls[0][2]).not.toHaveProperty('publisherSlug');
  });

  it('leaves out the hash and pages when they could not be read', async () => {
    facts.readPdfFacts.mockResolvedValue({ sha256: null, pages: null });
    renderDialog();
    pickBlueBossa();
    await clickAdd();
    await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
    const input = storage.store.uploadPdf.mock.calls[0][2];
    expect(input).not.toHaveProperty('sha256');
    expect(input).not.toHaveProperty('pages');
  });

  it('starts at Concert (C) when the player has no instrument', () => {
    renderDialog({ instrument: null });
    expect((screen.getByLabelText('Concert (C)') as HTMLInputElement).checked).toBe(true);
  });

  it('shows a duplicate-title error and stays open', async () => {
    storage.store.uploadPdf.mockRejectedValueOnce(Object.assign(new Error('dup'), { name: 'DuplicateTitleError', title: 'Blue Bossa' }));
    const onClose = vi.fn();
    renderDialog({ onClose });
    pickFile(screen.getByLabelText('PDF file'), new File(['%PDF'], 'Blue Bossa.pdf', { type: 'application/pdf' }));
    await clickAdd();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You already have Blue Bossa with this key and written for. Change one of them.'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('names the labels when the clash is the same key and written for', async () => {
    storage.store.uploadPdf.mockRejectedValueOnce(new DuplicateTitleError('Wave', true));
    renderDialog();
    pickFile(screen.getByLabelText('PDF file'), new File(['%PDF'], 'Wave.pdf', { type: 'application/pdf' }));
    await clickAdd();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You already have Wave with this key and written for. Change one of them.'));
  });

  it('a DuplicateTitleError without sameLabels still names the labels (a clash is always the same labels)', async () => {
    storage.store.uploadPdf.mockRejectedValueOnce(new DuplicateTitleError('Wave'));
    renderDialog();
    pickFile(screen.getByLabelText('PDF file'), new File(['%PDF'], 'Wave.pdf', { type: 'application/pdf' }));
    await clickAdd();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You already have Wave with this key and written for. Change one of them.'));
  });

  it('is headed "Import a chart", the dialog behind the menu bar\'s Import button', () => {
    renderDialog();
    expect(screen.getByRole('heading', { name: 'Import a chart' })).toBeTruthy();
  });

  it('says in its body that a PDF or a MusicXML file may be picked, the two the picker takes', () => {
    renderDialog();
    expect(screen.getByText('Adds a PDF or a MusicXML file from this device to your own charts. To put a chart you are viewing into a setlist, use Add to Setlist instead.')).toBeTruthy();
  });

  it('disables Add until a valid file and a title exist', () => {
    renderDialog();
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Tab contained inside the dialog (wraps from the last focusable element to the first)', () => {
    renderDialog();
    // Add starts disabled (no file/title yet), so Cancel is the last focusable element.
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByLabelText('PDF file'));
  });
  describe('one file, filled in from what is read (chart import Phase 2)', () => {
    const ST_LOUIS = 'St Louis Blues - G.pdf';
    const READ_ST_LOUIS: ReadResult = {
      pages: 2, hasText: true, sha256: '1'.repeat(64),
      guess: {
        title: { value: 'St. Louis Blues', source: 'pageTop' },
        composer: { value: 'W. C. Handy', source: 'pageCredit' },
        pageKey: { value: 'g', source: 'fileName' },
      },
    };
    const stLouis = () => new File(['x'.repeat(1000)], ST_LOUIS, { type: 'application/pdf' });

    interface Gate { resolve: (r: ReadResult) => void }
    function gatedRead(): Gate {
      const gate = {} as Gate;
      reading.readAndGuess.mockImplementation(() => new Promise<ReadResult>((r) => { gate.resolve = r; }));
      return gate;
    }

    /** The text an element's aria-describedby points at; null when it has none. */
    function description(el: HTMLElement): string | null {
      const ids = el.getAttribute('aria-describedby');
      if (!ids) return null;
      return ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    }
    const title = () => screen.getByLabelText('Title') as HTMLInputElement;
    const composer = () => screen.getByLabelText('Composer') as HTMLInputElement;
    const key = () => screen.getByLabelText('Key, as written on the page') as HTMLSelectElement;

    async function expectStLouisFilled() {
      await waitFor(() => expect(title().value).toBe('St. Louis Blues'));
      expect(description(title())).toBe('Read from the top of page 1');
      expect(composer().value).toBe('W. C. Handy');
      expect(key().selectedOptions[0].textContent).toBe('G Major');
      expect(description(key())).toBe('Read from the file name');
      expect(screen.getByText('St Louis Blues - G.pdf · 2 pages, 1 KB')).toBeTruthy();
    }

    it('takes several files and says so', () => {
      renderDialog();
      expect((screen.getByLabelText('PDF file') as HTMLInputElement).multiple).toBe(true);
      expect(screen.getByText('Pick several PDFs to import them at once.')).toBeTruthy();
    });

    it('(a) fills each field from the read, marked with where it came from', async () => {
      reading.readAndGuess.mockResolvedValue(READ_ST_LOUIS);
      renderDialog({ hostedRows: [] });
      const file = stLouis();
      pickFile(screen.getByLabelText('PDF file'), file);
      await expectStLouisFilled();
      expect(reading.readAndGuess).toHaveBeenCalledWith(file, { catalog: expect.any(Map) });
    });

    it('(b) a title typed before the read lands is kept, and the other guesses still fill', async () => {
      const gate = gatedRead();
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      expect(title().value).toBe('St Louis Blues');
      expect(description(title())).toBe('Read from the file name');
      fireEvent.change(title(), { target: { value: 'My Blues' } });
      expect(description(title())).toBeNull();
      await act(async () => { gate.resolve(READ_ST_LOUIS); });
      await waitFor(() => expect(composer().value).toBe('W. C. Handy'));
      expect(title().value).toBe('My Blues');
      expect(description(title())).toBeNull();
    });

    it('(c) changing a filled field drops its mark', async () => {
      reading.readAndGuess.mockResolvedValue(READ_ST_LOUIS);
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      await waitFor(() => expect(composer().value).toBe('W. C. Handy'));
      expect(description(composer())).toBe('Read from the top of page 1');
      fireEvent.change(composer(), { target: { value: 'Handy' } });
      expect(description(composer())).toBeNull();
      expect(description(title())).toBe('Read from the top of page 1');
    });

    it('(d) two files go to the import list, unread and not uploaded', () => {
      const onPickedMany = vi.fn();
      renderDialog({ onPickedMany });
      const f1 = stLouis();
      const f2 = new File(['%PDF'], 'Wave.pdf', { type: 'application/pdf' });
      Object.defineProperty(screen.getByLabelText('PDF file'), 'files', { value: [f1, f2] });
      fireEvent.change(screen.getByLabelText('PDF file'));
      expect(onPickedMany).toHaveBeenCalledWith([f1, f2]);
      expect(reading.readAndGuess).not.toHaveBeenCalled();
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
      expect(title().value).toBe('');
    });

    it('(d2) takes MusicXML files too, and one MusicXML file goes to the import list, unread', () => {
      const onPickedMany = vi.fn();
      renderDialog({ onPickedMany });
      const input = screen.getByLabelText('PDF file') as HTMLInputElement;
      expect(input.accept.split(',')).toEqual(['application/pdf', '.musicxml', '.xml', '.mxl']);
      expect(screen.getByText('A MusicXML file (.musicxml, .xml or .mxl) becomes a chord chart.')).toBeTruthy();
      const score = new File(['<score-partwise/>'], 'Blue Tune.mxl');
      pickFile(input, score);
      expect(onPickedMany).toHaveBeenCalledWith([score]);
      expect(reading.readAndGuess).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('(e) a file dropped on the page starts the dialog as if picked', async () => {
      reading.readAndGuess.mockResolvedValue(READ_ST_LOUIS);
      const file = stLouis();
      renderDialog({ initialFile: file });
      await expectStLouisFilled();
      expect(reading.readAndGuess).toHaveBeenCalledWith(file, { catalog: expect.any(Map) });
    });

    it('(f) Add sends what was read, the key as concert pitch for a trumpet', async () => {
      reading.readAndGuess.mockResolvedValue(READ_ST_LOUIS);
      renderDialog({ instrument: TRUMPET });
      const file = stLouis();
      pickFile(screen.getByLabelText('PDF file'), file);
      await expectStLouisFilled();
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalledWith(
        'St. Louis Blues', file, expect.objectContaining({ composer: 'W. C. Handy', writtenFor: 'Bb', key: 'f' }),
      ));
    });

    describe('a key read from a "Concert Key" line follows a corrected Written for', () => {
      const READ_CONCERT_EB: ReadResult = {
        pages: 1, hasText: true, sha256: '2'.repeat(64),
        guess: {
          title: { value: 'Wave', source: 'pageTop' },
          pageKey: { value: 'ef', source: 'pageKeyLine', concertKey: 'ef' },
          writtenFor: { value: 'C', source: 'pageKeyLine' },
        },
      };
      const wave = () => new File(['%PDF'], 'Wave.pdf', { type: 'application/pdf' });

      it('B♭ instruments: the Key shows F Major, still marked as read, and the upload stores concert E♭', async () => {
        reading.readAndGuess.mockResolvedValue(READ_CONCERT_EB);
        renderDialog();
        pickFile(screen.getByLabelText('PDF file'), wave());
        await waitFor(() => expect(key().selectedOptions[0].textContent).toBe('E♭ Major'));
        fireEvent.click(screen.getByLabelText('B♭ instruments'));
        expect(key().selectedOptions[0].textContent).toBe('F Major');
        expect(description(key())).toBe('Read from "Concert Key" on page 1');
        fireEvent.click(screen.getByLabelText('E♭ instruments'));
        expect(key().selectedOptions[0].textContent).toBe('C Major');
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalledWith(
          'Wave', expect.any(File), expect.objectContaining({ writtenFor: 'Eb', key: 'ef' }),
        ));
      });

      it('a key the person chose is never touched', async () => {
        reading.readAndGuess.mockResolvedValue(READ_CONCERT_EB);
        renderDialog();
        pickFile(screen.getByLabelText('PDF file'), wave());
        await waitFor(() => expect(key().selectedOptions[0].textContent).toBe('E♭ Major'));
        fireEvent.change(key(), { target: { value: 'g' } });
        fireEvent.click(screen.getByLabelText('B♭ instruments'));
        expect(key().selectedOptions[0].textContent).toBe('G Major');
      });
    });

    it('Add waits for the read, with the reading line beside it', async () => {
      const gate = gatedRead();
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      expect(addButton().disabled).toBe(true);
      expect(screen.getByText('Reading…')).toBeTruthy();
      await act(async () => { gate.resolve(READ_ST_LOUIS); });
      expect(addButton().disabled).toBe(false);
      expect(screen.queryByText('Reading…')).toBeNull();
    });

    it('a read that fails frees Add', async () => {
      reading.readAndGuess.mockRejectedValue(new Error('unreadable'));
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      await waitFor(() => expect(addButton().disabled).toBe(false));
    });

    it('a read still pending after five seconds frees Add, which uploads the file as one chart', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        gatedRead();
        renderDialog();
        pickFile(screen.getByLabelText('PDF file'), stLouis());
        act(() => { vi.advanceTimersByTime(4999); });
        expect(addButton().disabled).toBe(true);
        act(() => { vi.advanceTimersByTime(1); });
        expect(addButton().disabled).toBe(false);
        expect(screen.queryByText('Reading…')).toBeNull();
        fireEvent.click(addButton());
      } finally {
        vi.useRealTimers();
      }
      await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalledWith(
        'St Louis Blues', expect.any(File), expect.objectContaining({ writtenFor: 'Bb' }),
      ));
    });

    it('a read of a file no longer picked is dropped', async () => {
      const gates: Gate[] = [];
      reading.readAndGuess.mockImplementation(() => new Promise<ReadResult>((r) => { gates.push({ resolve: r }); }));
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      const input = screen.getByLabelText('PDF file');
      Object.defineProperty(input, 'files', { value: [new File(['%PDF'], 'Wave.pdf', { type: 'application/pdf' })], configurable: true });
      fireEvent.change(input);
      await act(async () => { gates[0].resolve(READ_ST_LOUIS); });
      expect(title().value).toBe('Wave');
      expect(composer().value).toBe('');
    });
    it('the title from the file name is marked at once, and keeps its mark when the read fails', async () => {
      reading.readAndGuess.mockRejectedValue(new Error('unreadable'));
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      expect(title().value).toBe('St Louis Blues');
      expect(description(title())).toBe('Read from the file name');
      await waitFor(() => expect(reading.readAndGuess).toHaveBeenCalled());
      await act(async () => {});
      expect(title().value).toBe('St Louis Blues');
      expect(description(title())).toBe('Read from the file name');
    });

    it('a title typed and cleared before the pick lets the page\'s title land', async () => {
      reading.readAndGuess.mockResolvedValue(READ_ST_LOUIS);
      renderDialog();
      fireEvent.change(title(), { target: { value: 'Typo' } });
      fireEvent.change(title(), { target: { value: '' } });
      pickFile(screen.getByLabelText('PDF file'), stLouis());
      await waitFor(() => expect(title().value).toBe('St. Louis Blues'));
      expect(description(title())).toBe('Read from the top of page 1');
    });

    it('a dropped file that is not a PDF is refused as a pick is, and never read', async () => {
      renderDialog({ initialFile: new File(['x'], 'photo.jpg', { type: 'image/jpeg' }) });
      expect(screen.getByRole('alert').textContent).toBe('Choose a PDF file');
      expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
      expect(title().value).toBe('');
      await act(async () => {});
      expect(reading.readAndGuess).not.toHaveBeenCalled();
    });

    it('a dropped PDF over the limit is refused as a pick is, and never read', async () => {
      const big = stLouis();
      Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
      renderDialog({ initialFile: big });
      expect(screen.getByRole('alert').textContent).toBe('PDF must be 20 MB or smaller');
      expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
      expect(title().value).toBe('');
      await act(async () => {});
      expect(reading.readAndGuess).not.toHaveBeenCalled();
    });
  });

  describe('one PDF that holds many songs', () => {
    const MANY: ReadResult = {
      pages: 12, hasText: false, guess: {}, sha256: null,
      outline: [
        { title: 'All of Me - C', page: 2, children: [] },
        { title: 'Blue Bossa', page: 4, children: [] },
        { title: 'Wave', page: 7, children: [] },
      ],
    };
    const standards = () => new File(['%PDF'], 'Standards Vol 1.pdf', { type: 'application/pdf' });

    it('a picked PDF whose outline gives two or more songs goes to the import list, read once', async () => {
      reading.readAndGuess.mockResolvedValue(MANY);
      const onPickedMany = vi.fn();
      renderDialog({ onPickedMany });
      const file = standards();
      pickFile(screen.getByLabelText('PDF file'), file);
      await waitFor(() => expect(onPickedMany).toHaveBeenCalledWith([file]));
      expect(onPickedMany).toHaveBeenCalledTimes(1);
      expect(reading.readAndGuess).toHaveBeenCalledTimes(1);
    });

    it('a picked PDF with one song in its outline, or none, keeps the one-file dialog', async () => {
      reading.readAndGuess.mockResolvedValue({ ...MANY, outline: [{ title: 'Wave', page: 1, children: [] }] });
      const onPickedMany = vi.fn();
      renderDialog({ onPickedMany });
      pickFile(screen.getByLabelText('PDF file'), standards());
      await waitFor(() => expect(screen.getByText(/12 pages/)).toBeTruthy());
      expect(onPickedMany).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    });

    it('a dropped PDF that holds many songs goes to the import list; one without stays', async () => {
      reading.readAndGuess.mockResolvedValue(MANY);
      const onPickedMany = vi.fn();
      const file = standards();
      renderDialog({ onPickedMany, initialFile: file });
      await waitFor(() => expect(onPickedMany).toHaveBeenCalledWith([file]));
      cleanup();

      reading.readAndGuess.mockResolvedValue({ ...MANY, outline: null });
      const onPickedOne = vi.fn();
      renderDialog({ onPickedMany: onPickedOne, initialFile: standards() });
      await waitFor(() => expect(screen.getByText(/12 pages/)).toBeTruthy());
      expect(onPickedOne).not.toHaveBeenCalled();
    });

    it('Add stays off until the outline is read, so the songs are offered first', async () => {
      let land!: (r: ReadResult) => void;
      reading.readAndGuess.mockReturnValue(new Promise<ReadResult>((r) => { land = r; }));
      const onPickedMany = vi.fn();
      renderDialog({ onPickedMany });
      const file = standards();
      pickFile(screen.getByLabelText('PDF file'), file);
      expect(addButton().disabled).toBe(true);
      fireEvent.click(addButton());
      await act(async () => { land(MANY); });
      expect(onPickedMany).toHaveBeenCalledWith([file]);
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
    });

    /** Picks Standards Vol 1, waits out the five seconds, and presses Add with the read still pending. */
    async function addAfterWait(onPickedMany: () => void) {
      let land!: (r: ReadResult) => void;
      reading.readAndGuess.mockReturnValue(new Promise<ReadResult>((r) => { land = r; }));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        renderDialog({ onPickedMany });
        pickFile(screen.getByLabelText('PDF file'), standards());
        act(() => { vi.advanceTimersByTime(5000); });
        fireEvent.click(addButton());
      } finally {
        vi.useRealTimers();
      }
      return (r: ReadResult) => land(r);
    }

    it('a read that lands while Add is uploading waits; a successful upload closes the dialog with no hand-off', async () => {
      let finish!: () => void;
      facts.readPdfFacts.mockReturnValue(new Promise((r) => { finish = () => r({ sha256: null, pages: 12 }); }));
      const onPickedMany = vi.fn();
      const land = await addAfterWait(onPickedMany);
      await act(async () => { land(MANY); });
      expect(onPickedMany).not.toHaveBeenCalled();
      await act(async () => { finish(); });
      await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
      expect(onPickedMany).not.toHaveBeenCalled();
    });

    it('an upload that fails after the outline landed hands the file over then, so a second Add cannot upload it', async () => {
      let fail!: () => void;
      facts.readPdfFacts.mockReturnValue(new Promise((_r, reject) => { fail = () => reject(new Error('offline')); }));
      const onPickedMany = vi.fn();
      const land = await addAfterWait(onPickedMany);
      await act(async () => { land(MANY); });
      expect(onPickedMany).not.toHaveBeenCalled();
      await act(async () => { fail(); });
      expect(onPickedMany).toHaveBeenCalledTimes(1);
      expect(onPickedMany.mock.calls[0][0][0].name).toBe('Standards Vol 1.pdf');
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
    });

    it('an upload that fails on a PDF of one song keeps the dialog, as before', async () => {
      let fail!: () => void;
      facts.readPdfFacts.mockReturnValue(new Promise((_r, reject) => { fail = () => reject(new Error('offline')); }));
      const onPickedMany = vi.fn();
      const land = await addAfterWait(onPickedMany);
      await act(async () => { land({ ...MANY, outline: null }); });
      await act(async () => { fail(); });
      expect(onPickedMany).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').textContent).toBe('Upload failed. Check your connection and try again.');
    });
  });

  describe('one PDF with no bookmarks', () => {
    const NO_OUTLINE: ReadResult = { pages: 6, hasText: true, guess: {}, sha256: null, outline: null };
    const gig = () => new File(['%PDF'], 'Gig Book.pdf', { type: 'application/pdf' });
    const markButton = () => screen.queryByRole('button', { name: 'Mark the songs in this PDF' });

    it('offers "Mark the songs in this PDF" once it is read, and hands the file to the list with markSongs', async () => {
      reading.readAndGuess.mockResolvedValue(NO_OUTLINE);
      const onPickedMany = vi.fn();
      renderDialog({ onPickedMany });
      expect(markButton()).toBeNull();
      const file = gig();
      pickFile(screen.getByLabelText('PDF file'), file);
      await waitFor(() => expect(markButton()).not.toBeNull());
      expect(onPickedMany).not.toHaveBeenCalled();
      fireEvent.click(markButton()!);
      expect(onPickedMany).toHaveBeenCalledTimes(1);
      expect(onPickedMany).toHaveBeenCalledWith([file], { markSongs: true });
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
    });

    it('offers it for a dropped file too', async () => {
      reading.readAndGuess.mockResolvedValue(NO_OUTLINE);
      renderDialog({ initialFile: gig() });
      await waitFor(() => expect(markButton()).not.toBeNull());
    });

    it('is not offered for a 1-page PDF, one whose page count is unknown, or one picked then replaced', async () => {
      reading.readAndGuess.mockResolvedValue({ ...NO_OUTLINE, pages: 1 });
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), gig());
      await waitFor(() => expect(screen.getByText(/1 page/)).toBeTruthy());
      expect(markButton()).toBeNull();
      cleanup();

      reading.readAndGuess.mockResolvedValue({ ...NO_OUTLINE, pages: null });
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), gig());
      await waitFor(() => expect(addButton().disabled).toBe(false));
      expect(markButton()).toBeNull();
    });

    it('goes away when another file is picked, until that one is read', async () => {
      reading.readAndGuess.mockResolvedValue(NO_OUTLINE);
      renderDialog();
      pickFile(screen.getByLabelText('PDF file'), gig());
      await waitFor(() => expect(markButton()).not.toBeNull());
      let land!: (r: ReadResult) => void;
      reading.readAndGuess.mockReturnValue(new Promise<ReadResult>((r) => { land = r; }));
      pickFile(screen.getByLabelText('PDF file'), new File(['%PDF'], 'Other.pdf', { type: 'application/pdf' }));
      expect(markButton()).toBeNull();
      await act(async () => { land(NO_OUTLINE); });
      expect(markButton()).not.toBeNull();
    });
  });

  describe('a file that is already held, or looks like a PDF with many songs that is (one copy of a PDF)', () => {
    const SHA_BOOK = 'b'.repeat(64);
    const SHA_SOLO = 'c'.repeat(64);
    const SHA_NEW = 'd'.repeat(64);
    const BOOK: HeldBook = {
      id: 'abc', title: 'Country Book', sha256: SHA_BOOK, songCount: 246, lineCount: 0,
      songTitleKeys: ['song 1', 'song 2', 'song 3', 'song 4', 'song 5', 'song 6'],
    };
    const SHELF = [{
      title: 'Solo', default_key: 'f', format: 'pdf-upload', song_id: 'drv:solo', pdf_file_id: 'solo', chart_sha256: SHA_SOLO,
    } as SongSummary];
    const readOf = (title: string | undefined, sha256: string | null): ReadResult => ({
      pages: 2, hasText: true, sha256, guess: title ? { title: { value: title, source: 'pageTop' } } : {},
    });
    const file = (name = 'Some File.pdf') => new File(['%PDF'], name, { type: 'application/pdf' });
    const withHeld = (extra: Partial<React.ComponentProps<typeof AddChartDialog>> = {}) =>
      renderDialog({ shelf: SHELF, heldBooks: [BOOK], ...extra });
    const alertText = () => screen.getByRole('alert').textContent;
    const BYTES_BOOK = 'You already have this exact file, as Country Book.';

    it('refuses the same bytes as a held PDF with many songs: the sentence in the alert line, Add off, nothing handed over', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Other Title', SHA_BOOK));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
      expect(addButton().disabled).toBe(true);
      expect(onPickedMany).not.toHaveBeenCalled();
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
    });

    it('offers no "Mark the songs in this PDF" on a file refused for its bytes: the list would refuse it again', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Other Title', SHA_BOOK));
      withHeld();
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
      expect(screen.queryByRole('button', { name: 'Mark the songs in this PDF' })).toBeNull();
      // Another file, not refused, offers it again.
      reading.readAndGuess.mockResolvedValue(readOf('Fresh Title', SHA_NEW));
      pickFile(screen.getByLabelText('PDF file'), file('Fresh.pdf'));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark the songs in this PDF' })).not.toBeNull());
    });

    it('refuses the same bytes as a held one-chart PDF, named by its title', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Other Title', SHA_SOLO));
      withHeld();
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(alertText()).toBe('You already have this exact file, as Solo.'));
      expect(addButton().disabled).toBe(true);
    });

    it('refuses the same bytes even when the file itself holds many songs, by its own sentence', async () => {
      reading.readAndGuess.mockResolvedValue({
        ...readOf('Other Title', SHA_BOOK), pages: 12,
        outline: [{ title: 'A', page: 1, children: [] }, { title: 'B', page: 4, children: [] }],
      });
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
      expect(onPickedMany).not.toHaveBeenCalled();
    });

    it('hands a file titled like a held PDF to the import list, where Remove the older one lives', async () => {
      reading.readAndGuess.mockResolvedValue(readOf(' country book ', SHA_NEW));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      const f = file();
      pickFile(screen.getByLabelText('PDF file'), f);
      await waitFor(() => expect(onPickedMany).toHaveBeenCalledWith([f]));
      expect(onPickedMany).toHaveBeenCalledTimes(1);
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
    });

    it('hands a near match over too: a copy mark on the title', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Country Book (1)', SHA_NEW));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      const f = file();
      pickFile(screen.getByLabelText('PDF file'), f);
      await waitFor(() => expect(onPickedMany).toHaveBeenCalledWith([f]));
    });

    it('a file with no hash is still held by its title, and uploads when nothing matches', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Country Book', null));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      const f = file();
      pickFile(screen.getByLabelText('PDF file'), f);
      await waitFor(() => expect(onPickedMany).toHaveBeenCalledWith([f]));
      cleanup();

      reading.readAndGuess.mockResolvedValue(readOf('Blue Bossa', null));
      facts.readPdfFacts.mockResolvedValue({ sha256: null, pages: null });
      const onPickedOther = vi.fn();
      withHeld({ onPickedMany: onPickedOther });
      pickFile(screen.getByLabelText('PDF file'), file());
      await clickAdd();
      await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
      expect(storage.store.uploadPdf.mock.calls[0][2]).not.toHaveProperty('sha256');
      expect(onPickedOther).not.toHaveBeenCalled();
    });

    it('a different PDF that holds none of it uploads as before', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Blue Bossa', SHA_NEW));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      pickFile(screen.getByLabelText('PDF file'), file());
      await clickAdd();
      await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
      expect(onPickedMany).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('uses the file name\'s title when the read gives none', async () => {
      reading.readAndGuess.mockResolvedValue(readOf(undefined, SHA_NEW));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany });
      const f = file('Country Book.pdf');
      pickFile(screen.getByLabelText('PDF file'), f);
      await waitFor(() => expect(onPickedMany).toHaveBeenCalledWith([f]));
    });

    it('a dropped file is held the same way: same bytes refused, same title handed over', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Other Title', SHA_BOOK));
      const onPickedMany = vi.fn();
      withHeld({ onPickedMany, initialFile: file() });
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
      expect(addButton().disabled).toBe(true);
      expect(onPickedMany).not.toHaveBeenCalled();
      cleanup();

      reading.readAndGuess.mockResolvedValue(readOf('Country Book', SHA_NEW));
      const dropped = file();
      const onPickedDrop = vi.fn();
      withHeld({ onPickedMany: onPickedDrop, initialFile: dropped });
      await waitFor(() => expect(onPickedDrop).toHaveBeenCalledWith([dropped]));
    });

    it('a refusal goes away when another file is picked', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Other Title', SHA_BOOK));
      withHeld();
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
      reading.readAndGuess.mockResolvedValue(readOf('Blue Bossa', SHA_NEW));
      pickFile(screen.getByLabelText('PDF file'), file('Blue Bossa.pdf'));
      expect(screen.queryByRole('alert')).toBeNull();
      await waitFor(() => expect(addButton().disabled).toBe(false));
    });

    it('Add rechecks a title typed to a held one: the held-title sentence, no upload', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Blue Bossa', SHA_NEW));
      withHeld();
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(addButton().disabled).toBe(false));
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'COUNTRY BOOK' } });
      fireEvent.click(addButton());
      await waitFor(() => expect(alertText()).toBe(
        'You have a PDF called Country Book with 246 songs. Give this one another title, or remove that PDF first.',
      ));
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
      expect(addButton().disabled).toBe(false);
    });

    it('Add does not check a typed near match', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Blue Bossa', SHA_NEW));
      withHeld();
      pickFile(screen.getByLabelText('PDF file'), file());
      await waitFor(() => expect(addButton().disabled).toBe(false));
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Country Book (2)' } });
      fireEvent.click(addButton());
      await waitFor(() => expect(storage.store.uploadPdf).toHaveBeenCalled());
    });

    it('Add rechecks the bytes it reads itself, when the first read gave no hash', async () => {
      reading.readAndGuess.mockResolvedValue(readOf('Blue Bossa', null));
      facts.readPdfFacts.mockResolvedValue({ sha256: SHA_BOOK, pages: 2 });
      withHeld();
      pickFile(screen.getByLabelText('PDF file'), file());
      await clickAdd();
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
      expect(storage.store.uploadPdf).not.toHaveBeenCalled();
    });

    it('a DuplicateBytesError from the store shows the same-bytes sentence, as it came or after crossing mutate', async () => {
      storage.store.uploadPdf.mockRejectedValueOnce(new DuplicateBytesError('Solo'));
      renderDialog();
      pickBlueBossa();
      await clickAdd();
      await waitFor(() => expect(alertText()).toBe('You already have this exact file, as Solo.'));
      cleanup();

      storage.store.uploadPdf.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'DuplicateBytesError', title: 'Country Book' }));
      renderDialog();
      pickBlueBossa();
      await clickAdd();
      await waitFor(() => expect(alertText()).toBe(BYTES_BOOK));
    });
  });
});
