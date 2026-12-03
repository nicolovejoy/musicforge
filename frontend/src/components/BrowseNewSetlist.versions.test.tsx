// @vitest-environment happy-dom
// Chart import Phase 3: New setlist from Browse makes one item per song, the song's preferred version.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { INSTRUMENTS, type Instrument, type SongSummary } from '@/types/catalog';
import type { SetlistItem } from '@/types/setlist';

const h = vi.hoisted(() => ({
  createSetlistFromItems: vi.fn<(name: string, items: SetlistItem[]) => Promise<string>>(),
  pins: undefined as Record<string, string> | undefined,
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ createSetlistFromItems: h.createSetlistFromItems }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: { preferredVersions: h.pins }, setPreferredVersion: vi.fn() }),
}));
vi.mock('@/utils/songVersionsLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/songVersionsLogic')>();
  return { ...actual, groupSongs: vi.fn(actual.groupSongs) };
});

import { BrowseNewSetlist } from './BrowseNewSetlist';
import { groupSongs, songGroupKey } from '@/utils/songVersionsLogic';

const piano = INSTRUMENTS.find((i) => i.id === 'piano') as Instrument;
const row = (r: Record<string, unknown>) => r as unknown as SongSummary;

const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm', first_published_at: '2025-01-01T00:00:00.000Z', owner_id: null });
const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C', owner_id: 'u1', added_at: '2026-11-30T10:00:00.000Z' });
const blue = row({ title: 'Blue Bossa', song_id: 'bb-1', format: 'standard', default_key: 'cm' });

beforeEach(() => {
  h.pins = undefined;
  h.createSetlistFromItems.mockReset();
  vi.mocked(groupSongs).mockClear();
});
afterEach(cleanup);

describe('BrowseNewSetlist with versions (chart import Phase 3)', () => {
  it('counts songs, not versions, and makes one item per song from its preferred version', async () => {
    h.createSetlistFromItems.mockResolvedValue('new-id');
    render(
      <MemoryRouter>
        <BrowseNewSetlist songs={[eric, pdfC, blue]} searchQuery="a" publicDomainOnly={false} instrument={piano} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New setlist from these 2 songs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.createSetlistFromItems).toHaveBeenCalledTimes(1));
    const items = h.createSetlistFromItems.mock.calls[0][1];
    expect(items).toHaveLength(2);
    expect(items[0].songID).toBe('drv:a');
    expect(items[1].songID).toBe('bb-1');
  });

  it('groups the list once: a re-render with the same rows and pins does not regroup, a changed pin does', async () => {
    h.createSetlistFromItems.mockResolvedValue('new-id');
    const songs = [eric, pdfC, blue];
    const tree = () => (
      <MemoryRouter>
        <BrowseNewSetlist songs={songs} searchQuery="a" publicDomainOnly={false} instrument={piano} />
      </MemoryRouter>
    );
    const { rerender } = render(tree());
    const grouped = vi.mocked(groupSongs).mock.calls.length;
    expect(grouped).toBeGreaterThan(0);

    rerender(tree());
    rerender(tree());
    expect(vi.mocked(groupSongs).mock.calls.length).toBe(grouped);

    h.pins = { [songGroupKey('Autumn Leaves')]: eric.song_id as string };
    rerender(tree());
    expect(vi.mocked(groupSongs).mock.calls.length).toBe(grouped + 1);

    fireEvent.click(screen.getByRole('button', { name: 'New setlist from these 2 songs' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.createSetlistFromItems).toHaveBeenCalledTimes(1));
    expect(h.createSetlistFromItems.mock.calls[0][1].map((i) => i.songID)).toEqual([eric.song_id, 'bb-1']);
  });
});
