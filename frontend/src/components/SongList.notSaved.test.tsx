// @vitest-environment happy-dom
// A PDF with no copy on this device, listed from the kept Drive listing: its card says so and does not open.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';
import copy from '@/content/offlinePdfs.json';
import type { DriveListingSource } from '@/storage/keptListingLogic';

// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    getPreferredKey: (_ref: unknown, defaultKey: string) => defaultKey,
    profile: { preferredVersions: undefined },
    setPreferredVersion: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider } from '@/contexts/KeptPdfsContext';
import { SongList } from './SongList';

const piano = INSTRUMENTS.find((i) => i.id === 'piano') as Instrument;
const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const f1 = row({ title: 'Kept Tune', song_id: 'drv:f1', format: 'pdf-upload', pdf_file_id: 'f1', default_key: 'c', written_for: 'C', owner_id: 'u1' });
const f2 = row({ title: 'Missing Tune', song_id: 'drv:f2', format: 'pdf-upload', pdf_file_id: 'f2', default_key: 'c', written_for: 'C', owner_id: 'u1' });
const score = row({ title: 'Blue Bossa', song_id: 'bb-1', format: 'standard', default_key: 'cm' });

const WORDS = copy.row.notSaved;
// The words appear only once the device's PDFs have been read.
const settled = () => waitFor(() => expect(within(cardOf('Missing Tune')).getByText(WORDS)).toBeTruthy());
const cardOf = (title: string) => screen.getByRole('heading', { name: title }).closest('[data-song-index]')?.firstElementChild as HTMLElement;

async function mount(source: DriveListingSource, songs: SongSummary[] = [f1, f2, score], gate?: Promise<void>) {
  const mirror = new InMemoryScoreMirror();
  await mirror.putPdf({ fileId: 'f1', blob: new Blob(['%PDF']), lastUsedAt: 1 });
  if (gate) {
    const realList = mirror.listPdfHeads.bind(mirror);
    mirror.listPdfHeads = async () => { await gate; return realList(); };
  }
  const onOpenSong = vi.fn(async () => true);
  render(
    <MirrorProvider mirror={mirror}>
      <KeptPdfsProvider source={source}>
        <SongList songs={songs} searchQuery="" instrument={piano} onOpenSong={onOpenSong} />
      </KeptPdfsProvider>
    </MirrorProvider>,
  );
  return { onOpenSong };
}

afterEach(cleanup);

describe('SongList: a PDF not saved on this device', () => {
  it('under the kept listing, the card without a copy says so, is disabled and does not open', async () => {
    const { onOpenSong } = await mount('kept');
    await settled();
    const card = cardOf('Missing Tune');
    expect(card.getAttribute('aria-disabled')).toBe('true');
    expect(card.className).toContain('cursor-default');
    expect(card.className).not.toContain('cursor-pointer');
    fireEvent.click(card);
    expect(onOpenSong).not.toHaveBeenCalled();
  });

  it('Enter with that card highlighted does not open it', async () => {
    const { onOpenSong } = await mount('kept', [f2, f1]);
    await settled();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(document.querySelector('[data-highlighted="true"]')).toBe(cardOf('Missing Tune'));
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onOpenSong).not.toHaveBeenCalled();
  });

  it('the card with a kept copy has no such words and opens', async () => {
    const { onOpenSong } = await mount('kept');
    await settled();
    const card = cardOf('Kept Tune');
    expect(within(card).queryByText(WORDS)).toBeNull();
    expect(card.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(card);
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong).toHaveBeenCalledWith(f1);
  });

  it('with Drive listed, neither card has the words and both open', async () => {
    const { onOpenSong } = await mount('drive');
    expect(screen.queryByText(WORDS)).toBeNull();
    fireEvent.click(cardOf('Kept Tune'));
    fireEvent.click(cardOf('Missing Tune'));
    expect(onOpenSong).toHaveBeenCalledTimes(2);
  });

  it('a score row opens under the kept listing', async () => {
    const { onOpenSong } = await mount('kept');
    await settled();
    const card = cardOf('Blue Bossa');
    expect(card.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(card);
    expect(onOpenSong).toHaveBeenCalledWith(score);
  });

  it('the versions button stays live on a card that cannot open', async () => {
    const f2b = row({ ...f2, song_id: 'drv:f2b', pdf_file_id: 'f2b', written_for: 'Bb' });
    const { onOpenSong } = await mount('kept', [f2, f2b]);
    fireEvent.click(screen.getByRole('button', { name: '2 versions of Missing Tune' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onOpenSong).not.toHaveBeenCalled();
  });

  it('no card, kept or not, says it before the device\'s PDFs have been read, and each opens', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { onOpenSong } = await mount('kept', [f1, f2], gate);
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(cardOf('Kept Tune').getAttribute('aria-disabled')).toBeNull();
    expect(cardOf('Missing Tune').getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(cardOf('Kept Tune'));
    expect(onOpenSong).toHaveBeenCalledWith(f1);
    release();
    await settled();
    expect(within(cardOf('Kept Tune')).queryByText(WORDS)).toBeNull();
    expect(cardOf('Missing Tune').getAttribute('aria-disabled')).toBe('true');
  });
});
