// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SongList } from './SongList';
import type { Instrument, SongSummary } from '@/types/catalog';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    getPreferredKey: (_ref: unknown, defaultKey: string) => defaultKey,
  }),
}));

afterEach(cleanup);

const PIANO: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

function song(title: string): SongSummary {
  return { title, default_key: 'c', composer: null, format: 'standard' } as SongSummary;
}

const SONGS = [song('Autumn Leaves'), song('Body and Soul'), song('Corcovado')];

function highlightedCard(): Element | null {
  return document.querySelector('[data-highlighted="true"]');
}

describe('SongList arrow-key navigation (#269)', () => {
  it('ArrowDown from nothing highlighted selects the first row', () => {
    render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' });

    expect(highlightedCard()?.textContent).toContain('Autumn Leaves');
  });

  it('ArrowDown/ArrowUp move the highlight, clamped at the ends (no wrap)', () => {
    render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> 0
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> 1
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> 2
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // clamped at 2 (last row)

    expect(highlightedCard()?.textContent).toContain('Corcovado');

    fireEvent.keyDown(window, { key: 'ArrowUp' }); // -> 1
    expect(highlightedCard()?.textContent).toContain('Body and Soul');
  });

  it('Enter opens the highlighted song via the same click path as a mouse click', () => {
    const onOpenSong = vi.fn();
    render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={onOpenSong} />
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> Autumn Leaves
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> Body and Soul
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(onOpenSong).toHaveBeenCalledWith(song('Body and Soul'));
  });

  it('stands down while a chart is open over the list, and keeps its highlight', () => {
    const onOpenSong = vi.fn();
    const { rerender } = render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={onOpenSong} />
    );
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> Autumn Leaves

    rerender(<SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={onOpenSong} chartOpen />);
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    window.dispatchEvent(down);
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(down.defaultPrevented).toBe(false);
    expect(highlightedCard()?.textContent).toContain('Autumn Leaves');
    expect(onOpenSong).not.toHaveBeenCalled();
  });

  it('Escape clears the highlight', () => {
    render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(highlightedCard()).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(highlightedCard()).toBeFalsy();
  });

  it('does not hijack arrow keys while a text input has focus', () => {
    render(
      <>
        <input data-testid="search" />
        <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />
      </>
    );

    screen.getByTestId('search').focus();
    fireEvent.keyDown(window, { key: 'ArrowDown' });

    expect(highlightedCard()).toBeFalsy();
  });

  it('resets the highlight when the search query changes', () => {
    const { rerender } = render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(highlightedCard()).toBeTruthy();

    rerender(
      <SongList songs={[song('Corcovado')]} searchQuery="corco" instrument={PIANO} onOpenSong={vi.fn()} />
    );

    expect(highlightedCard()).toBeFalsy();
  });
});

describe('SongList keys and columns (#1019)', () => {
  it('arrows and Enter on a focused button outside the list are that button\'s', () => {
    const onOpenSong = vi.fn();
    render(
      <>
        <button data-testid="outside">Recent</button>
        <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={onOpenSong} />
      </>
    );
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // from the page: highlights row 0
    expect(highlightedCard()?.textContent).toContain('Autumn Leaves');
    screen.getByTestId('outside').focus();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(highlightedCard()?.textContent).toContain('Autumn Leaves');
    expect(onOpenSong).not.toHaveBeenCalled();
  });

  it('an arrow takes focus off a button inside the list, so Enter opens the highlighted card', () => {
    const onOpenSong = vi.fn();
    const { container } = render(<SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={onOpenSong} />);
    const inside = container.querySelector('button') as HTMLElement | null;
    expect(inside).not.toBeNull();
    inside!.focus();
    expect(document.activeElement).toBe(inside);
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> Autumn Leaves
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // -> Body and Soul
    expect(document.activeElement).not.toBe(inside);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onOpenSong).toHaveBeenCalledWith(song('Body and Soul'));
  });

  it('#1019: columns fit the list\'s own width', () => {
    render(
      <SongList songs={SONGS} searchQuery="" instrument={PIANO} onOpenSong={vi.fn()} />
    );
    const grid = document.querySelector('.grid')!;
    expect(grid.className).toContain('grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]');
    expect(grid.className).not.toContain('md:grid-cols-2');
  });
});
