// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { SongSummary } from '@/types/catalog';
import { useSongBrowser } from '@/hooks/useSongBrowser';
import { BrowseSortControl } from './BrowseSortControl';
import { BROWSE_SORT_STORAGE_KEY } from './browseSortLogic';

const catalog: SongSummary[] = [
  { title: 'Avalon', default_key: 'c', first_published_at: '2026-01-10T00:00:00.000Z' },
  { title: 'Blue Bossa', default_key: 'c' },
  { title: 'Monday Comes too Early', default_key: 'af', first_published_at: '2026-11-05T18:00:00.000Z' },
];

/** The Browse route's wiring, minus the rest of App: the real hook feeds the control and the list. */
function Harness() {
  const { sortMode, setSortMode, allSongs } = useSongBrowser(catalog);
  return (
    <>
      <BrowseSortControl mode={sortMode} onChange={setSortMode} />
      <ul aria-label="Songs">{allSongs.map((s) => <li key={s.title}>{s.title}</li>)}</ul>
    </>
  );
}

const titles = () => within(screen.getByRole('list', { name: 'Songs' })).getAllByRole('listitem').map((li) => li.textContent);

describe('BrowseSortControl', () => {
  beforeEach(() => localStorage.clear());

  it('shows Title and Recently added under the name Sort, and the order flips', () => {
    render(<Harness />);
    const group = screen.getByRole('group', { name: 'Sort' });
    const title = within(group).getByRole('button', { name: 'Title' });
    const recent = within(group).getByRole('button', { name: 'Recently added' });
    expect(title.getAttribute('aria-pressed')).toBe('true');
    expect(recent.getAttribute('aria-pressed')).toBe('false');
    expect(titles()).toEqual(['Avalon', 'Blue Bossa', 'Monday Comes too Early']);

    fireEvent.click(recent);
    expect(recent.getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toEqual(['Monday Comes too Early', 'Avalon', 'Blue Bossa']);
    expect(localStorage.getItem(BROWSE_SORT_STORAGE_KEY)).toBe('recent');

    fireEvent.click(title);
    expect(titles()).toEqual(['Avalon', 'Blue Bossa', 'Monday Comes too Early']);
  });

  it('reads the stored choice on mount', () => {
    localStorage.setItem(BROWSE_SORT_STORAGE_KEY, 'recent');
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Recently added' }).getAttribute('aria-pressed')).toBe('true');
    expect(titles()).toEqual(['Monday Comes too Early', 'Avalon', 'Blue Bossa']);
  });
});
