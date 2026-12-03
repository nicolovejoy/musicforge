// @vitest-environment happy-dom
//
// Chart import Phase 3: a search row says which version it is when its song has two or more, and inside a setlist
// only the version the setlist names is "in this setlist". The overlay never groups (Decision 9): each version stays
// its own row, with its own action.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SearchOverlay } from './SearchOverlay';
import { compileSetlistMembership, type SearchAction } from './searchOverlayLogic';
import type { RowPointer } from '@/types/chartRef';
import type { SongSummary } from '@/types/catalog';
import { ReaderPublisherContext } from '@/contexts/ReaderPublisherContext';

vi.mock('./searchOverlayLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./searchOverlayLogic')>();
  return { ...actual, compileSetlistMembership: vi.fn(actual.compileSetlistMembership) };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

afterEach(() => {
  cleanup();
  vi.mocked(compileSetlistMembership).mockClear();
});

const HOSTED = { title: 'Wave', default_key: 'f', song_id: 'h1', composer: null };
const PDF = { title: 'Wave', default_key: 'f', written_for: 'Bb', format: 'pdf-upload', pdf_file_id: 'b', song_id: 'drv:b', composer: null };

function renderOverlay(catalog: unknown[], over?: { context?: 'setlist' | 'browse'; setlistItems?: RowPointer[]; onAction?: (a: SearchAction, i: number, t: string) => void; publisher?: string }) {
  render(
    <ReaderPublisherContext.Provider value={over?.publisher ?? null}>
    <SearchOverlay
      catalog={catalog as SongSummary[]}
      open
      initialQuery="wave"
      onClose={() => {}}
      context={over?.context ?? 'browse'}
      draftTitles={[]}
      onAction={over?.onAction ?? vi.fn()}
      setlistItems={over?.setlistItems ?? null}
      canWriteSetlist
    />
    </ReaderPublisherContext.Provider>,
  );
}

describe('SearchOverlay: versions of one song', () => {
  it('labels each row with its kind, key and whose it is', () => {
    renderOverlay([HOSTED, PDF]);
    expect(screen.getByText('Score · F · Catalog')).toBeTruthy();
    expect(screen.getByText('PDF · F · B♭ part · Yours')).toBeTruthy();
  });

  it('a Drive copy of Eric\'s chart reads Catalog; the reader\'s own score, exported under their publisher name, Yours (ruling 2026-12-01)', () => {
    const ericCopy = { title: 'Wave', default_key: 'f', format: 'lilypond', ly_file_id: 'l', song_id: 'drv:l', chart_id: 'neonscribe/wave', owner_id: 'u1', composer: null };
    const ownScore = { title: 'Wave', default_key: 'g', format: 'barstock', chart_content: '| G |', song_id: 'drv:x', chart_id: 'nico/wave', owner_id: 'u1', composer: null };
    renderOverlay([ericCopy, ownScore], { publisher: 'nico' });
    expect(screen.getByText('Score · F · Catalog')).toBeTruthy();
    expect(screen.getByText('Score · G · Yours')).toBeTruthy();
  });

  it('leaves a song with one version reading as before', () => {
    renderOverlay([HOSTED]);
    expect(screen.getByText('F')).toBeTruthy();
    expect(screen.queryByText(/Catalog/)).toBeNull();
  });

  it('keeps one row, with its own action, per version', () => {
    const onAction = vi.fn();
    renderOverlay([HOSTED, PDF], { onAction });
    expect(screen.getAllByText('Wave')).toHaveLength(2);
    fireEvent.click(screen.getByText('PDF · F · B♭ part · Yours'));
    expect(onAction.mock.calls[0][1]).toBe(1);
  });
});

describe('SearchOverlay: setlist membership by chart', () => {
  const setlistItems: RowPointer[] = [{ songTitle: 'Wave', songID: 'h1' }];
  const rowOf = (text: string) => screen.getByText(text).closest('div[class*="cursor-pointer"]') as HTMLElement;

  it('lists the named version above the divider and the other below it', () => {
    renderOverlay([PDF, HOSTED], { context: 'setlist', setlistItems });
    const divider = screen.getByText('Elsewhere in the catalog');
    expect(divider.compareDocumentPosition(rowOf('Score · F · Catalog')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(divider.compareDocumentPosition(rowOf('PDF · F · B♭ part · Yours')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens the named version', () => {
    const onAction = vi.fn();
    renderOverlay([PDF, HOSTED], { context: 'setlist', setlistItems, onAction });
    fireEvent.click(rowOf('Score · F · Catalog'));
    expect(onAction.mock.calls[0][0].type).toBe('open');
    expect(onAction.mock.calls[0][1]).toBe(1);
  });

  it('adds the other version', () => {
    const onAction = vi.fn();
    renderOverlay([PDF, HOSTED], { context: 'setlist', setlistItems, onAction });
    fireEvent.click(rowOf('PDF · F · B♭ part · Yours'));
    expect(onAction.mock.calls[0][0].type).toBe('add-to-setlist');
    expect(onAction.mock.calls[0][1]).toBe(0);
  });

  it('compiles the membership once, not on each keystroke', () => {
    renderOverlay([PDF, HOSTED], { context: 'setlist', setlistItems });
    const input = screen.getByPlaceholderText('Search songs...');
    for (const text of ['wav', 'wa', 'wave', 'wave ']) fireEvent.change(input, { target: { value: text } });
    expect(compileSetlistMembership).toHaveBeenCalledTimes(1);
  });
});
