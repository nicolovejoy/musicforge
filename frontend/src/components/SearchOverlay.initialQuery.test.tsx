// @vitest-environment happy-dom
//
// #940 — the catalog search can open with text already in its box.
//
// "Search the whole catalog" in a setlist hands over what was typed in the
// setlist filter. The overlay takes that text as its query at the moment it
// opens, and at no other time: every other opening starts empty, and a close
// still clears the box.
//
// The last block mounts the overlay the way App.tsx does (the opening state
// from `useSearchOpening`, the `f` key from `useGlobalShortcuts`), because the
// rule "f opens it empty after a carried opening" lives in that wiring.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SearchOverlay } from './SearchOverlay';
import { useSearchOpening } from '@/hooks/useSearchOpening';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import type { SongSummary } from '@/types/catalog';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

afterEach(cleanup);

const CATALOG = [
  { title: 'Autumn Leaves', default_key: 'g', composer: 'Kosma' },
  { title: 'Spring Is Here', default_key: 'ab', composer: 'Rodgers' },
  { title: 'Spring Can Really Hang You Up the Most', default_key: 'c', composer: 'Wolf' },
] as unknown as SongSummary[];

function overlay(props: { open: boolean; initialQuery?: string; onClose?: () => void }) {
  return (
    <SearchOverlay
      catalog={CATALOG}
      open={props.open}
      initialQuery={props.initialQuery}
      onClose={props.onClose ?? (() => {})}
      context="setlist"
      draftTitles={[]}
      onAction={vi.fn()}
      setlistItems={[]}
      canWriteSetlist
    />
  );
}

const input = () => screen.getByPlaceholderText('Search songs...') as HTMLInputElement;

describe('SearchOverlay — opening with text (#940)', () => {
  it('opens holding the text, with its matches listed and nothing typed', () => {
    render(overlay({ open: true, initialQuery: 'spring' }));
    expect(input().value).toBe('spring');
    expect(screen.getByText('Spring Is Here')).toBeTruthy();
    expect(screen.getByText('Spring Can Really Hang You Up the Most')).toBeTruthy();
    expect(screen.queryByText('Autumn Leaves')).toBeNull();
  });

  it('takes the text when it opens after being mounted closed, as it is in the app', () => {
    const { rerender } = render(overlay({ open: false }));
    rerender(overlay({ open: true, initialQuery: 'spring' }));
    expect(input().value).toBe('spring');
    expect(screen.getByText('Spring Is Here')).toBeTruthy();
  });

  it('leaves the text editable', () => {
    render(overlay({ open: true, initialQuery: 'spring' }));
    fireEvent.change(input(), { target: { value: 'spring is' } });
    expect(input().value).toBe('spring is');
    expect(screen.getByText('Spring Is Here')).toBeTruthy();
    expect(screen.queryByText('Spring Can Really Hang You Up the Most')).toBeNull();
  });

  it('does not pull the box back to the opening text while it is open', () => {
    const { rerender } = render(overlay({ open: true, initialQuery: 'spring' }));
    fireEvent.change(input(), { target: { value: 'autumn' } });
    rerender(overlay({ open: true, initialQuery: 'spring' }));
    expect(input().value).toBe('autumn');
  });

  it('is empty when re-opened with no text after a close', () => {
    const { rerender } = render(overlay({ open: true, initialQuery: 'spring' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    rerender(overlay({ open: false }));
    rerender(overlay({ open: true }));
    expect(input().value).toBe('');
    expect(screen.queryByText('Spring Is Here')).toBeNull();
  });

  it('is empty when re-opened with no text, even if the parent closed it without a word', () => {
    const { rerender } = render(overlay({ open: true, initialQuery: 'spring' }));
    rerender(overlay({ open: false }));
    rerender(overlay({ open: true }));
    expect(input().value).toBe('');
  });

  it('opens empty when given no text', () => {
    render(overlay({ open: true }));
    expect(input().value).toBe('');
    expect(screen.getByText('Type to search by title or composer')).toBeTruthy();
  });

  it('focuses the box with the caret after the text and nothing selected', async () => {
    render(overlay({ open: true, initialQuery: 'spring' }));
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.activeElement).toBe(input());
    expect(input().selectionStart).toBe('spring'.length);
    expect(input().selectionEnd).toBe('spring'.length);
  });
});

/** The overlay as App.tsx mounts it: one opening state, the `f` shortcut, and
 *  two buttons standing in for the setlist page's two openers. */
function AppWiring() {
  const search = useSearchOpening();
  useGlobalShortcuts({ onFind: () => search.openSearch() });
  return (
    <>
      <button onClick={() => search.openSearch('spring')}>Search the whole catalog</button>
      <button onClick={() => search.openSearch()}>Add songs</button>
      {overlay({ open: search.open, initialQuery: search.initialQuery, onClose: search.closeSearch })}
    </>
  );
}

function renderWiring() {
  render(<MemoryRouter><AppWiring /></MemoryRouter>);
}

const closeOverlay = () => {
  fireEvent.keyDown(window, { key: 'Escape' });
  // The shortcut is off while an input has focus; the closed overlay's is gone.
  (document.activeElement as HTMLElement | null)?.blur?.();
};

describe('the search openers, wired as in App (#940)', () => {
  it('"Search the whole catalog" opens it holding the text', () => {
    renderWiring();
    fireEvent.click(screen.getByText('Search the whole catalog'));
    expect(input().value).toBe('spring');
    expect(screen.getByText('Spring Is Here')).toBeTruthy();
  });

  it('the f shortcut opens it empty straight after an opening that carried text', () => {
    renderWiring();
    fireEvent.click(screen.getByText('Search the whole catalog'));
    closeOverlay();
    expect(screen.queryByPlaceholderText('Search songs...')).toBeNull();

    fireEvent.keyDown(window, { key: 'f' });
    expect(input().value).toBe('');
    expect(screen.queryByText('Spring Is Here')).toBeNull();
  });

  it('"Add songs" opens it empty straight after an opening that carried text', () => {
    renderWiring();
    fireEvent.click(screen.getByText('Search the whole catalog'));
    closeOverlay();

    fireEvent.click(screen.getByText('Add songs'));
    expect(input().value).toBe('');
  });

  it('the same text is carried again on a second press', () => {
    renderWiring();
    fireEvent.click(screen.getByText('Search the whole catalog'));
    fireEvent.change(input(), { target: { value: 'autumn' } });
    closeOverlay();

    fireEvent.click(screen.getByText('Search the whole catalog'));
    expect(input().value).toBe('spring');
  });
});
