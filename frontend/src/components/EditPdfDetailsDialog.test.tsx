// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { DuplicateTitleError } from '@/storage/chartStore';
import type { SongSummary } from '@/types/catalog';

const storage = vi.hoisted(() => ({
  status: 'connected', version: 0, error: null, connect: vi.fn(), disconnect: vi.fn(),
  store: { updatePdfDetails: vi.fn(), updateCollectionEntry: vi.fn() },
  mutate: vi.fn(async (fn: (s: unknown) => Promise<unknown>) => fn(storage.store)),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

import { EditPdfDetailsDialog } from './EditPdfDetailsDialog';

const WAVE = {
  title: 'Wave', composer: 'Jobim', default_key: 'f', written_for: 'Bb',
  song_id: 'drv:f1', pdf_file_id: 'f1', format: 'pdf-upload',
} as SongSummary;

function renderDialog(props: Partial<React.ComponentProps<typeof EditPdfDetailsDialog>> = {}) {
  const onClose = vi.fn(); const onSaved = vi.fn();
  render(<EditPdfDetailsDialog chart={WAVE} onClose={onClose} onSaved={onSaved} {...props} />);
  return { onClose, onSaved };
}

const title = () => screen.getByLabelText('Title') as HTMLInputElement;
const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

describe('EditPdfDetailsDialog', () => {
  beforeEach(() => {
    storage.store.updatePdfDetails.mockReset();
    storage.store.updatePdfDetails.mockResolvedValue({ id: 'f1', title: 'Wave 2', format: 'pdf-upload' });
    storage.store.updateCollectionEntry.mockReset();
    storage.store.updateCollectionEntry.mockResolvedValue({ id: 'abc', title: 'Standards Vol 1', entries: [] });
  });
  afterEach(() => { cleanup(); });

  it('opens with the row\'s details', () => {
    renderDialog();
    expect(screen.getByRole('heading', { name: 'Edit details' })).toBeTruthy();
    expect(title().value).toBe('Wave');
    expect((screen.getByLabelText('Composer') as HTMLInputElement).value).toBe('Jobim');
    expect((screen.getByLabelText('B♭ instruments') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Key, as written on the page') as HTMLSelectElement).selectedOptions[0].textContent).toBe('G Major');
  });

  it('saves the new title with the other details, then calls onSaved and onClose', async () => {
    const { onClose, onSaved } = renderDialog();
    fireEvent.change(title(), { target: { value: 'Wave 2' } });
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(storage.store.updatePdfDetails).toHaveBeenCalledWith('f1', { title: 'Wave 2', composer: 'Jobim', key: 'f', writtenFor: 'Bb' });
    expect(onSaved).toHaveBeenCalledWith({
      songID: 'drv:f1', title: 'Wave 2', key: 'f',
      details: { title: 'Wave 2', composer: 'Jobim', key: 'f', writtenFor: 'Bb' },
    });
    expect(onSaved.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });

  it('a switch to Concert with the key left at G saves key g', async () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByLabelText('Concert (C)'));
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(storage.store.updatePdfDetails).toHaveBeenCalledWith('f1', { title: 'Wave', composer: 'Jobim', key: 'g', writtenFor: 'C' });
  });

  it('a cleared composer saves no composer property', async () => {
    const { onClose } = renderDialog();
    fireEvent.change(screen.getByLabelText('Composer'), { target: { value: '' } });
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const details = storage.store.updatePdfDetails.mock.calls[0][1] as Record<string, unknown>;
    expect('composer' in details).toBe(false);
  });

  it('a DuplicateTitleError always names the labels, and stays open', async () => {
    storage.store.updatePdfDetails.mockRejectedValue(new DuplicateTitleError('Wave 2'));
    const { onClose, onSaved } = renderDialog();
    fireEvent.change(title(), { target: { value: 'Wave 2' } });
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You already have Wave 2 with this key and written for. Change one of them.'));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the same key and written for names the labels', async () => {
    storage.store.updatePdfDetails.mockRejectedValue(new DuplicateTitleError('Wave 2', true));
    const { onClose, onSaved } = renderDialog();
    fireEvent.change(title(), { target: { value: 'Wave 2' } });
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You already have Wave 2 with this key and written for. Change one of them.'));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('another failure shows the failed line and stays open', async () => {
    storage.store.updatePdfDetails.mockRejectedValue(new Error('network'));
    const { onClose, onSaved } = renderDialog();
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("Couldn't save the details. Check your connection and try again."));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('an empty title disables Save', () => {
    renderDialog();
    fireEvent.change(title(), { target: { value: '   ' } });
    expect(save().disabled).toBe(true);
  });

  it('Cancel calls onClose and saves nothing', () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(storage.store.updatePdfDetails).not.toHaveBeenCalled();
  });

  it('a song of a PDF with many songs saves through its entry, never the PDF', async () => {
    const entry = {
      ...WAVE, song_id: 'drv:abc#p7-12', pdf_file_id: 'abc',
      pdf_pages: { first: 7, last: 12 }, collection_id: 'abc', collection_title: 'Standards Vol 1', collection_entry_id: 'e2',
    } as SongSummary;
    const { onClose, onSaved } = renderDialog({ chart: entry });
    fireEvent.change(title(), { target: { value: 'Wave 2' } });
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(storage.store.updateCollectionEntry).toHaveBeenCalledWith('abc', 'e2', { title: 'Wave 2', composer: 'Jobim', key: 'f', writtenFor: 'Bb' });
    expect(storage.store.updatePdfDetails).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith({
      songID: 'drv:abc#p7-12', title: 'Wave 2', key: 'f',
      details: { title: 'Wave 2', composer: 'Jobim', key: 'f', writtenFor: 'Bb' },
    });
  });

  it('a row whose song id carries a page range never saves to the whole file, whatever its other fields', async () => {
    const stray = { ...WAVE, song_id: 'drv:abc#p7-12', pdf_file_id: 'abc' } as SongSummary;
    const { onClose, onSaved } = renderDialog({ chart: stray });
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("Couldn't save the details. Check your connection and try again."));
    expect(storage.store.updatePdfDetails).not.toHaveBeenCalled();
    expect(storage.store.updateCollectionEntry).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a title that makes the song the same as another on its pages is refused with a line, and nothing closes', async () => {
    const entry = {
      ...WAVE, song_id: 'drv:abc#p7-12', pdf_file_id: 'abc',
      pdf_pages: { first: 7, last: 12 }, collection_id: 'abc', collection_title: 'Standards Vol 1', collection_entry_id: 'e2',
    } as SongSummary;
    storage.store.updateCollectionEntry.mockRejectedValue(Object.assign(new Error('same song'), { name: 'DuplicateEntryError', title: 'Blue Bossa' }));
    const { onClose, onSaved } = renderDialog({ chart: entry });
    fireEvent.change(title(), { target: { value: 'Blue Bossa' } });
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent)
      .toBe('Another song on these pages of the PDF is called "Blue Bossa". Give this one another title.'));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a plain uploaded PDF never touches an entry', async () => {
    const { onClose } = renderDialog();
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(storage.store.updatePdfDetails).toHaveBeenCalledTimes(1);
    expect(storage.store.updateCollectionEntry).not.toHaveBeenCalled();
  });
});
