// @vitest-environment happy-dom
// A PDF with no copy on this device, listed from the kept Drive listing: its search row says so and does nothing.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import type { SongSummary } from '@/types/catalog';
import copy from '@/content/offlinePdfs.json';
import type { DriveListingSource } from '@/storage/keptListingLogic';
import type { SearchAction } from './searchOverlayLogic';

// MirrorContext reaches AuthContext, which reaches src/firebase.ts: neither is under test.
vi.mock('@/firebase', () => ({ db: { __db: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));

import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { MirrorProvider } from '@/contexts/MirrorContext';
import { KeptPdfsProvider } from '@/contexts/KeptPdfsContext';
import { SearchOverlay } from './SearchOverlay';

const F1 = { title: 'Wave Kept', default_key: 'f', written_for: 'C', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1', composer: null };
const F2 = { title: 'Wave Missing', default_key: 'f', written_for: 'C', format: 'pdf-upload', pdf_file_id: 'f2', song_id: 'drv:f2', composer: null };

const WORDS = copy.row.notSaved;
const rowOf = (title: string) => screen.getByText(title).closest('div[class*="cursor-"]') as HTMLElement;

async function mount(source: DriveListingSource, context: 'browse' | 'setlist' = 'browse') {
  const mirror = new InMemoryScoreMirror();
  await mirror.putPdf({ fileId: 'f1', blob: new Blob(['%PDF']), lastUsedAt: 1 });
  const onAction = vi.fn<(a: SearchAction, i: number, t: string) => void>();
  render(
    <MirrorProvider mirror={mirror}>
      <KeptPdfsProvider source={source}>
        <SearchOverlay
          catalog={[F1, F2] as unknown as SongSummary[]}
          open
          initialQuery="wave"
          onClose={() => {}}
          context={context}
          draftTitles={[]}
          onAction={onAction}
          setlistItems={context === 'setlist' ? [] : null}
          canWriteSetlist
        />
      </KeptPdfsProvider>
    </MirrorProvider>,
  );
  return { onAction };
}

afterEach(cleanup);

describe('SearchOverlay: a PDF not saved on this device', () => {
  it('under the kept listing the row without a copy says so and a click does nothing; the kept row acts', async () => {
    const { onAction } = await mount('kept');
    await waitFor(() => expect(screen.getByText(WORDS)).toBeTruthy());
    expect(screen.getAllByText(WORDS)).toHaveLength(1);
    const missing = rowOf('Wave Missing');
    expect(missing.getAttribute('aria-disabled')).toBe('true');
    expect(missing.textContent).toContain(WORDS);
    fireEvent.click(missing);
    expect(onAction).not.toHaveBeenCalled();

    const kept = rowOf('Wave Kept');
    expect(kept.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(kept);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('Enter on a top row that cannot open does nothing', async () => {
    const { onAction } = await mount('kept');
    await waitFor(() => expect(screen.getByText(WORDS)).toBeTruthy());
    // The rows come in catalog order: "Wave Kept" first. Drop it from the query so "Wave Missing" is on top.
    fireEvent.change(screen.getByPlaceholderText('Search songs...'), { target: { value: 'missing' } });
    await waitFor(() => expect(screen.queryByText('Wave Kept')).toBeNull());
    fireEvent.keyDown(screen.getByPlaceholderText('Search songs...'), { key: 'Enter' });
    expect(onAction).not.toHaveBeenCalled();
  });

  it('in a setlist a PDF that cannot open is not added, by its row or its button', async () => {
    const { onAction } = await mount('kept', 'setlist');
    await waitFor(() => expect(screen.getByText(WORDS)).toBeTruthy());
    const missing = rowOf('Wave Missing');
    fireEvent.click(missing);
    for (const button of Array.from(missing.querySelectorAll('button'))) fireEvent.click(button);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('with Drive listed, no row has the words and the row with no kept copy acts', async () => {
    const { onAction } = await mount('drive');
    await waitFor(() => expect(screen.getByText('Wave Missing')).toBeTruthy());
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(rowOf('Wave Missing').getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(rowOf('Wave Missing'));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
