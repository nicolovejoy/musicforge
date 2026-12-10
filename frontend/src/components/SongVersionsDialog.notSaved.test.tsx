// @vitest-environment jsdom
// A PDF with no copy on this device, listed from the kept Drive listing: the chooser says so and does not open it.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';
import { rankVersions, songGroupKey, type SongGroup } from '@/utils/songVersionsLogic';
import copy from '@/content/offlinePdfs.json';
import type { DriveListingSource } from '@/storage/keptListingLogic';

// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/hooks/usePreferredVersion', () => ({
  usePreferredVersion: (instrument: Instrument | null) => ({
    uid: 'u1',
    publisher: null,
    pinnedFor: () => null,
    rank: (group: SongGroup) => rankVersions(group, { instrument, uid: 'u1', publisher: null, pinnedSongId: null }),
    setPinned: vi.fn(),
  }),
}));

import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider } from '@/contexts/KeptPdfsContext';
import { SongVersionsDialog } from './SongVersionsDialog';

const piano = INSTRUMENTS.find((i) => i.id === 'piano') as Instrument;
const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfF2 = row({ title: 'Autumn Leaves', song_id: 'drv:f2', format: 'pdf-upload', pdf_file_id: 'f2', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });
const group: SongGroup = { key: songGroupKey('Autumn Leaves'), versions: [eric, pdfF2] };
// A kept PDF in the same key ranks above this one, which is then no longer the row that "Opens first".
const pdfKept = row({ ...pdfF2, song_id: 'drv:f1', pdf_file_id: 'f1', added_at: '2026-11-30T11:00:00.000Z' });
const pdfsOnly: SongGroup = { key: group.key, versions: [pdfKept, pdfF2] };

const PDF_LINE = 'PDF · G Minor · Yours';
const SCORE_LINE = 'Score · G Minor · Catalog';
const WORDS = copy.row.notSaved;

async function mount(source: DriveListingSource, kept: string[] = [], shown: SongGroup = group) {
  const mirror = new InMemoryScoreMirror();
  for (const fileId of kept) await mirror.putPdf({ fileId, blob: new Blob(['%PDF']), lastUsedAt: 1 });
  const onOpen = vi.fn();
  render(
    <MirrorProvider mirror={mirror}>
      <KeptPdfsProvider source={source}>
        <SongVersionsDialog group={shown} instrument={piano} onOpen={onOpen} onClose={() => {}} />
      </KeptPdfsProvider>
    </MirrorProvider>,
  );
  return { onOpen };
}

const itemOf = (line: string) => screen.getAllByRole('listitem').find((li) => within(li).queryByRole('button', { name: new RegExp(`^${line}`) })) as HTMLElement;

afterEach(cleanup);

describe('SongVersionsDialog: a PDF not saved on this device', () => {
  it('under the kept listing the PDF button is disabled, shows the words and does not open; the score opens', async () => {
    const { onOpen } = await mount('kept');
    await waitFor(() => expect(screen.getByText(WORDS)).toBeTruthy());
    const button = within(itemOf(PDF_LINE)).getAllByRole('button')[0];
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.textContent).toBe(`${PDF_LINE} ${WORDS}`);
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();

    const scoreButton = within(itemOf(SCORE_LINE)).getAllByRole('button')[0];
    expect(scoreButton.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(scoreButton);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(eric);
  });

  it('Make default stays on the PDF row', async () => {
    await mount('kept', ['f1'], pdfsOnly);
    await waitFor(() => expect(screen.getByText(WORDS)).toBeTruthy());
    const notSaved = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(WORDS)) as HTMLElement;
    const makeDefault = within(notSaved).getByRole('button', { name: /^Make default/ });
    expect(makeDefault.getAttribute('aria-disabled')).toBeNull();
  });

  it('a PDF with a kept copy opens and has no words', async () => {
    const { onOpen } = await mount('kept', ['f2']);
    await waitFor(() => expect(screen.queryByText(WORDS)).toBeNull());
    fireEvent.click(within(itemOf(PDF_LINE)).getAllByRole('button')[0]);
    expect(onOpen).toHaveBeenCalledWith(pdfF2);
  });

  it('with Drive listed the PDF opens and has no words', async () => {
    const { onOpen } = await mount('drive');
    expect(screen.queryByText(WORDS)).toBeNull();
    fireEvent.click(within(itemOf(PDF_LINE)).getAllByRole('button')[0]);
    expect(onOpen).toHaveBeenCalledWith(pdfF2);
  });
});
