// @vitest-environment jsdom
// MusicXML files in the import list (MusicXML import, Task 5): a score row beside PDF rows, read on the device by the
// real importMusicXml from synthetic files, saved through the store's saveScoreWithSource with its source kept. The PDF
// reader is mocked per file name, as in ImportPdfsDialog.test.tsx; the hash is a stand-in (jsdom's SubtleCrypto
// refuses its own buffers on some machines).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { SongSummary } from '@/types/catalog';
import { InMemoryChartStore } from '@/storage/chartStore';
import type { ReadResult } from '@/services/importGuess';
import { musicXmlFixture, type FixtureScore } from '@/lib/musicXml/musicXmlFixture';

vi.mock('@/services/importGuess', () => ({
  readAndGuess: vi.fn(async (file: File): Promise<ReadResult> => ({
    pages: 1, hasText: true, sha256: `pdf-${file.name}`,
    guess: { title: { value: file.name.replace(/\.pdf$/, ''), source: 'fileName' } },
  })),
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
  readPdfFacts: vi.fn(async () => ({ sha256: 'a'.repeat(64), pages: 1 })),
}));
vi.mock('@/utils/bundleHash', () => ({
  sha256Hex: vi.fn(async (bytes: Uint8Array) => `hash-${bytes.length}-${bytes.reduce((a, b) => (a * 31 + b) % 1000003, 7)}`),
}));

import { sha256Hex } from '@/utils/bundleHash';
import { ImportPdfsDialog } from './ImportPdfsDialog';

const BLUE: FixtureScore = {
  title: 'Blue Tune',
  composer: 'A. Writer',
  fifths: 2,
  transpose: { chromatic: -2, diatonic: -1 },
  bars: [{ chords: [{ root: 'D' }] }, { chords: [{ root: 'A', kind: 'dominant' }] }],
};
const NO_CHORDS: FixtureScore = { title: 'Words Only', bars: [{}] };

/** A picked MusicXML file whose bytes can be read: jsdom's File has no arrayBuffer. */
function xmlFile(name: string, score: FixtureScore): File {
  const text = musicXmlFixture(score);
  const f = new File([text], name);
  const bytes = new TextEncoder().encode(text);
  Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.slice().buffer });
  return f;
}
const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

function renderDialog(files: File[], props: Partial<React.ComponentProps<typeof ImportPdfsDialog>> = {}) {
  const onClose = vi.fn();
  render(
    <ImportPdfsDialog files={files} instrument={null} shelf={[]} hostedRows={[]} takenChartIds={new Set()}
      makeSetlist={async () => {}} onClose={onClose} {...props} />,
  );
  return { onClose };
}

const group = (name: string) => screen.getByRole('group', { name });
const importButton = (n: number) => screen.getByRole('button', { name: `Import ${n}` }) as HTMLButtonElement;
const titleOf = (g: HTMLElement) => within(g).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;

async function readAll() {
  await waitFor(() => expect(screen.queryByText(/^Reading \d+ of \d+…$/)).toBeNull());
  await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
}

async function hashOf(file: File): Promise<string> {
  return sha256Hex(new Uint8Array(await file.arrayBuffer()));
}

describe('ImportPdfsDialog with MusicXML files', () => {
  beforeEach(() => {
    storage.store = new InMemoryChartStore();
    storage.mutate = vi.fn((fn: (s: InMemoryChartStore) => Promise<unknown>) => fn(storage.store));
  });

  it('shows a score row with what the file says and the lines a PDF does not have; asks no written for', async () => {
    renderDialog([pdf('One.pdf'), xmlFile('blue.musicxml', BLUE)]);
    expect(screen.getByRole('heading', { name: 'Import 2 files' })).toBeTruthy();
    await readAll();

    const row = group('blue.musicxml');
    expect(titleOf(row).value).toBe('Blue Tune');
    expect((within(row).getByRole('textbox', { name: 'Composer' }) as HTMLInputElement).value).toBe('A. Writer');
    const key = within(row).getByRole('combobox', { name: 'Key' }) as HTMLSelectElement;
    expect(key.selectedOptions[0].textContent).toBe('C Major');
    expect(within(key).queryByRole('option', { name: 'Not set' })).toBeNull();
    expect(titleOf(row).title).toBe('Read from the MusicXML file');
    expect(within(row).queryByRole('combobox', { name: 'Written for' })).toBeNull();
    expect(within(row).getByText('Chord chart, changes key')).toBeTruthy();
    expect(within(row).getByText('Melody is not kept')).toBeTruthy();
    expect(within(row).getByText('Read from a part in B♭, stored in concert C')).toBeTruthy();

    expect(within(group('One.pdf')).getByRole('combobox', { name: 'Written for' })).toBeTruthy();
    expect(within(group('One.pdf')).queryByText('Melody is not kept')).toBeNull();
    expect(importButton(2).disabled).toBe(false);
  });

  describe('the column headers follow the rows listed', () => {
    const headers = () => within(screen.getByTestId('import-columns'));

    it('only PDFs: the headers are Key on the page and Written for', async () => {
      renderDialog([pdf('One.pdf'), pdf('Two.pdf')]);
      await readAll();
      expect(headers().getByText('Key on the page')).toBeTruthy();
      expect(headers().getByText('Written for')).toBeTruthy();
      expect(screen.queryByText('Concert')).toBeNull();
    });

    it('only scores: the key header is Key, there is no Written for and no Concert cell', async () => {
      renderDialog([xmlFile('blue.musicxml', BLUE)]);
      await readAll();
      expect(headers().queryByText('Written for')).toBeNull();
      expect(headers().queryByText('Key on the page')).toBeNull();
      expect(headers().getByText('Key')).toBeTruthy();
      expect(screen.queryByText('Written for')).toBeNull();
      expect(screen.queryByText('Key on the page')).toBeNull();
      expect(screen.queryByText('Concert')).toBeNull();
    });

    it('PDFs and scores: Written for stays, and the score row shows Concert in that column', async () => {
      renderDialog([pdf('One.pdf'), xmlFile('blue.musicxml', BLUE)]);
      await readAll();
      expect(headers().getByText('Written for')).toBeTruthy();
      expect(headers().queryByText('Key on the page')).toBeNull();
      expect(headers().getByText('Key')).toBeTruthy();
      expect(within(group('blue.musicxml')).getByText('Concert')).toBeTruthy();
      // A screen reader hears what the cell is for before its value.
      expect(within(group('blue.musicxml')).getByText('Written for')).toBeTruthy();
      expect(within(group('blue.musicxml')).getByText('Concert').textContent).toBe('Written forConcert');
      expect(within(group('One.pdf')).queryByText('Concert')).toBeNull();
      // The Leave out button keeps its own column: it is placed there, not after the row's last cell.
      expect(within(group('blue.musicxml')).getByRole('button', { name: 'Leave this file out' }).parentElement?.className)
        .toContain('md:col-start-6');
    });

    it('a refused file does not shape the headers: a score and a refused non-MusicXML file have no Written for and no Concert', async () => {
      renderDialog([xmlFile('blue.musicxml', BLUE), new File(['x'], 'notes.txt')]);
      await readAll();
      expect(within(group('notes.txt')).queryByRole('textbox')).toBeNull();
      expect(headers().queryByText('Written for')).toBeNull();
      expect(headers().getByText('Key')).toBeTruthy();
      expect(screen.queryByText('Concert')).toBeNull();
    });

    it('a refused .xml does not shape the headers: a PDF keeps Key on the page', async () => {
      renderDialog([pdf('One.pdf'), xmlFile('words.xml', NO_CHORDS)]);
      await readAll();
      expect(within(group('words.xml')).getByText('No chord symbols in this file')).toBeTruthy();
      expect(headers().getByText('Key on the page')).toBeTruthy();
      expect(headers().getByText('Written for')).toBeTruthy();
      expect(screen.queryByText('Concert')).toBeNull();
    });

    it('a PDF row the person left out still counts: beside a score, Written for stays', async () => {
      renderDialog([pdf('One.pdf'), xmlFile('blue.musicxml', BLUE)]);
      await readAll();
      fireEvent.click(within(group('One.pdf')).getByRole('button', { name: 'Leave this file out' }));
      expect(headers().getByText('Written for')).toBeTruthy();
      expect(within(group('blue.musicxml')).getByText('Concert')).toBeTruthy();
    });
  });

  it('Import saves the PDF and the score, with the row’s edits in the score’s header and its source kept', async () => {
    const blue = xmlFile('blue.musicxml', BLUE);
    const { onClose } = renderDialog([pdf('One.pdf'), blue]);
    await readAll();
    const row = group('blue.musicxml');
    fireEvent.change(titleOf(row), { target: { value: 'Blue Again' } });
    fireEvent.change(within(row).getByRole('combobox', { name: 'Key' }), { target: { value: 'd' } });

    fireEvent.click(importButton(2));
    await waitFor(() => expect(screen.getByText('2 of 2 saved.')).toBeTruthy());
    expect(storage.mutate).toHaveBeenCalledTimes(2);

    const charts = await storage.store.listCharts();
    expect(charts.map((c) => [c.title, c.format, c.chartId])).toEqual([
      ['One', 'pdf-upload', 'nico/one'],
      ['Blue Again', 'barstock', 'nico/blue-again'],
    ]);
    const text = await storage.store.getChartText(charts[1].id);
    expect(text.split('\n').slice(0, 3)).toEqual(['Title: Blue Again', 'Author: A. Writer', 'Key: D']);
    expect(text).toMatch(/\| C .*\| G7/s);
    const sources = await storage.store.listSources();
    expect(sources.map((s) => [s.fileName, s.sourceOf, s.sha256])).toEqual([['blue.musicxml', charts[1].id, await hashOf(blue)]]);

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('a file with no chord symbols is left out with its reason and no fields', async () => {
    renderDialog([xmlFile('words.musicxml', NO_CHORDS), xmlFile('blue.mxl.musicxml', BLUE)]);
    await readAll();
    const row = group('words.musicxml');
    expect(within(row).getByText('No chord symbols in this file')).toBeTruthy();
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(within(row).queryByRole('button', { name: 'Include this file' })).toBeNull();
    expect(importButton(1).disabled).toBe(false);
  });

  it('a file whose source is kept already is left out: You imported this file already', async () => {
    const blue = xmlFile('blue.musicxml', BLUE);
    await storage.store.saveScoreWithSource({
      title: 'Older', barstock: 'Title: Older', source: { fileName: 'old.musicxml', bytes: new Uint8Array(), sha256: await hashOf(blue) },
    });
    renderDialog([blue]);
    await readAll();
    const row = group('blue.musicxml');
    expect(within(row).getByText('You imported this file already')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Include this file' })).toBeTruthy();
    expect(importButton(0).disabled).toBe(true);
  });

  it('a title held as a score blocks the row until it is renamed; a PDF of the title does not', async () => {
    const shelf = [
      { title: 'Blue Tune', song_id: 'drv:1', format: 'barstock', default_key: 'c' },
    ] as SongSummary[];
    renderDialog([xmlFile('blue.musicxml', BLUE)], { shelf });
    expect(screen.getByRole('heading', { name: 'Import 1 file' })).toBeTruthy();
    await readAll();
    const row = group('blue.musicxml');
    expect(within(row).getByText('You already have a chart with this title. Change it or leave this file out.')).toBeTruthy();
    expect(importButton(1).disabled).toBe(true);
    fireEvent.change(titleOf(row), { target: { value: 'Blue Tune (sax)' } });
    expect(importButton(1).disabled).toBe(false);
  });

  it('a score saved without its source counts as saved, with a line saying the original file was not kept', async () => {
    storage.store.failNextSourceSave();
    renderDialog([xmlFile('blue.musicxml', BLUE)]);
    await readAll();
    fireEvent.click(importButton(1));
    await waitFor(() => expect(screen.getByText('1 of 1 saved.')).toBeTruthy());
    const row = group('blue.musicxml');
    expect(within(row).getByText('Saved')).toBeTruthy();
    expect(within(row).getByText('The chart is saved. The original file was not kept.')).toBeTruthy();
    expect(await storage.store.listSources()).toEqual([]);
  });

  it('a list of PDFs only keeps its heading', async () => {
    renderDialog([pdf('One.pdf'), pdf('Two.pdf')]);
    expect(screen.getByRole('heading', { name: 'Import 2 PDFs' })).toBeTruthy();
    await act(async () => {});
  });
});
