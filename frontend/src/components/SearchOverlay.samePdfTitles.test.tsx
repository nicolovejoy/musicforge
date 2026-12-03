// @vitest-environment happy-dom
//
// Chart import Phase 2: two uploaded PDFs of one title each keep their own search row, with their own
// key text, a React key of their own, and a tap that opens that row's own catalog index.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SearchOverlay } from './SearchOverlay';
import type { SongSummary } from '@/types/catalog';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CATALOG = [
  { title: 'Wave', default_key: 'f', written_for: 'C', format: 'pdf-upload', pdf_file_id: 'a', song_id: 'drv:a', composer: null },
  { title: 'Wave', default_key: 'f', written_for: 'Bb', format: 'pdf-upload', pdf_file_id: 'b', song_id: 'drv:b', composer: null },
] as unknown as SongSummary[];

describe('SearchOverlay: two uploaded PDFs with one title', () => {
  it('shows both rows with their own key text, no duplicate-key warning, and opens the one tapped', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onAction = vi.fn();
    render(
      <SearchOverlay
        catalog={CATALOG}
        open
        initialQuery="wave"
        onClose={() => {}}
        context="browse"
        draftTitles={[]}
        onAction={onAction}
      />,
    );
    expect(screen.getAllByText('Wave')).toHaveLength(2);
    expect(screen.getByText('PDF · F · Yours')).toBeTruthy();
    const second = screen.getByText('PDF · F · B♭ part · Yours');
    expect(second).toBeTruthy();
    const duplicateKeyCalls = errors.mock.calls.filter((args) => /same key|unique "key"/i.test(String(args[0])));
    expect(duplicateKeyCalls).toHaveLength(0);

    fireEvent.click(second);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][1]).toBe(1);
  });
});
