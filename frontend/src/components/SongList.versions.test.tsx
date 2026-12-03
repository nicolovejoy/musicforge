// @vitest-environment happy-dom
// Chart import Phase 3: Browse draws one card per song, opens the preferred version on a tap, and lists
// the others through the chooser.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';
import { songGroupKey } from '@/utils/songVersionsLogic';

const ctx = vi.hoisted(() => ({
  preferredVersions: undefined as Record<string, string> | undefined,
}));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    getPreferredKey: (_ref: unknown, defaultKey: string) => defaultKey,
    profile: { preferredVersions: ctx.preferredVersions },
    setPreferredVersion: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { SongList } from './SongList';

const piano = INSTRUMENTS.find((i) => i.id === 'piano') as Instrument;
const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });
const blue = row({ title: 'Blue Bossa', song_id: 'bb-1', format: 'standard', default_key: 'cm' });

const SONGS = [eric, pdfC, blue];

function mount() {
  const onOpenSong = vi.fn(async () => true);
  render(<SongList songs={SONGS} searchQuery="" instrument={piano} onOpenSong={onOpenSong} />);
  return { onOpenSong };
}

const cards = () => Array.from(document.querySelectorAll('[data-song-index]'));
const cardOf = (title: string) => cards().find((c) => c.querySelector('h3')?.textContent === title) as HTMLElement;

beforeEach(() => { ctx.preferredVersions = undefined; });
afterEach(cleanup);

describe('SongList: one card per song (chart import Phase 3)', () => {
  it('draws one card for the two versions of a title, with a versions button', () => {
    mount();
    expect(cards()).toHaveLength(2);
    expect(screen.getAllByRole('heading', { name: 'Autumn Leaves' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: '2 versions of Autumn Leaves' }).textContent).toBe('2 versions');
  });

  it('a tap on the card opens the preferred version', () => {
    const { onOpenSong } = mount();
    fireEvent.click(screen.getByRole('heading', { name: 'Autumn Leaves' }));
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong).toHaveBeenCalledWith(pdfC);
  });

  it('the versions button opens the chooser, not the song; a version tapped there opens and the chooser closes', () => {
    const { onOpenSong } = mount();
    fireEvent.click(screen.getByRole('button', { name: '2 versions of Autumn Leaves' }));
    expect(onOpenSong).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Versions of Autumn Leaves' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Score · G Minor · Catalog' }));
    expect(onOpenSong).toHaveBeenCalledTimes(1);
    expect(onOpenSong).toHaveBeenCalledWith(eric);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('arrow keys belong to the chooser while it is open', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: '2 versions of Autumn Leaves' }));
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(document.querySelector('[data-highlighted="true"]')).toBeNull();
  });

  it('a song with one version has no versions button', () => {
    mount();
    expect(within(cardOf('Blue Bossa')).queryByRole('button', { name: /versions/ })).toBeNull();
  });

  it('a pinned version is the one a tap opens', () => {
    ctx.preferredVersions = { [songGroupKey('Autumn Leaves')]: eric.song_id as string };
    const { onOpenSong } = mount();
    fireEvent.click(screen.getByRole('heading', { name: 'Autumn Leaves' }));
    expect(onOpenSong).toHaveBeenCalledWith(eric);
  });
});
