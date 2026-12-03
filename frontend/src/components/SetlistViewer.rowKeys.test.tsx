// @vitest-environment happy-dom
//
// Every row of a setlist shows its key as soon as the catalog is in, whatever
// the window prefetch has reached. An item added with no key override stores no
// key, so its label used to wait for the window prefetch (first four rows).
// The label with no network is rowKeyLabel (setlistRowLogic.ts).
//
// Harness cloned from SetlistViewer.prefetchTempo.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, within } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import { formatKey, type Instrument, type SongSummary } from '@/types/catalog';
import type { UserProfile } from '@/types/userProfile';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));
const liveProfile = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({
    removeItem: vi.fn(),
    reorderItems: vi.fn(),
    updateItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
}));

vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: liveProfile.value }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const generatePDF = vi.hoisted(() => vi.fn());
const getCachedKeys = vi.hoisted(() => vi.fn());

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF, getCachedKeys } }));
vi.mock('@/services/pdfDownload', () => ({
  downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])),
}));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async () => null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const KEYS = ['c', 'd', 'e', 'f', 'g', 'a', 'bf', 'ef'];
const songs: SongSummary[] = KEYS.map((key, i) => ({
  title: `Moon Song ${i + 1}`,
  song_id: `song-moon-${i + 1}`,
  default_key: key,
  format: 'standard',
  core_modified: '2026-08-01T00:00:00Z',
  available_params: [],
}) as SongSummary);

function makeSetlist(storedKeys: Record<number, string> = {}): Setlist {
  return {
    id: 'sl-moon',
    name: 'moon',
    ownerId: 'nico',
    createdAt: new Date(),
    updatedAt: new Date(),
    items: songs.map((song, i) => ({
      id: `item-${i + 1}`,
      songTitle: song.title,
      songID: song.song_id,
      position: i,
      notes: null,
      ...(storedKeys[i] ? { rendition: { title: song.title, concertKey: storedKeys[i], octaveOffset: 0 } } : {}),
    })),
  } as Setlist;
}

function renderViewer(catalog: SongSummary[]) {
  const props = {
    instrument: piano,
    onOpenPdfUrl: vi.fn(),
    onOpenBarstock: vi.fn(),
    onSetlistNav: vi.fn(),
    onBack: vi.fn(),
    songViewerOpen: false,
  };
  const view = render(<SetlistViewer setlist={liveSetlist.value as Setlist} catalog={catalog} {...props} />);
  return {
    rerenderWith: (next: SongSummary[]) =>
      view.rerender(<SetlistViewer setlist={liveSetlist.value as Setlist} catalog={next} {...props} />),
    /** The items prop changes: the context mock and the prop both carry the new setlist. */
    rerenderSetlist: (next: Setlist) => {
      liveSetlist.value = next;
      view.rerender(<SetlistViewer setlist={next} catalog={catalog} {...props} />);
    },
  };
}

/** The row's own key label: an element whose whole text is the formatted key. */
function rowShowsKey(title: string, key: string): boolean {
  const row = screen.getByText(title).parentElement as HTMLElement;
  return within(row).queryByText(formatKey(key), { exact: true }) !== null;
}

beforeEach(() => {
  liveProfile.value = null;
  liveSetlist.value = makeSetlist();
  generatePDF.mockResolvedValue({ url: 'https://test.local/moon.pdf', cached: true, generation_time_ms: 1 });
  // The server answers with the catalog's own default key, as it does for real.
  getCachedKeys.mockImplementation(async (title: string) => ({
    default_key: songs.find((s) => s.title === title)?.default_key ?? 'c',
  }));
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('every row shows its key with no network', () => {
  it('eight hosted LilyPond songs with no stored key all show a key; only the window is fetched', async () => {
    renderViewer(songs);

    await waitFor(() => {
      songs.forEach((song) => expect(rowShowsKey(song.title, song.default_key), `${song.title} shows its key`).toBe(true));
    });

    // The window prefetch is unchanged: the first four songs, nothing more.
    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(4));
    expect(getCachedKeys).toHaveBeenCalledTimes(4);
    expect(generatePDF.mock.calls.map((c) => c[0]).sort()).toEqual(songs.slice(0, 4).map((s) => s.title).sort());
  });

  it('a row with a stored key shows it, not default_key', async () => {
    liveSetlist.value = makeSetlist({ 4: 'af' });
    renderViewer(songs);
    await waitFor(() => expect(rowShowsKey(songs[7].title, 'ef')).toBe(true));
    expect(rowShowsKey(songs[4].title, 'af')).toBe(true);
    expect(rowShowsKey(songs[4].title, 'g')).toBe(false);
  });

  it('a book-bound row with the reader preference shows the preference, not default_key', async () => {
    liveSetlist.value = { ...makeSetlist({ 5: 'c' }), groupId: 'band-1', sourceBook: 'Happy Campers' } as Setlist;
    liveProfile.value = { instrument: 'concert', displayName: 'Nico', preferredKeys: { [songs[5].song_id as string]: 'ef' } } as UserProfile;
    renderViewer(songs);
    await waitFor(() => expect(rowShowsKey(songs[7].title, 'ef')).toBe(true));
    expect(rowShowsKey(songs[5].title, 'ef')).toBe(true);
    expect(rowShowsKey(songs[5].title, 'c')).toBe(false);
    // Neither the stored key nor the catalog default_key ('a').
    expect(rowShowsKey(songs[5].title, songs[5].default_key)).toBe(false);
  });

  it('a row whose prefetch resolved to a different key keeps it when the catalog changes identity', async () => {
    // The server says row 1 is in E-flat although the catalog row says C.
    getCachedKeys.mockImplementation(async (title: string) => ({
      default_key: title === songs[0].title ? 'ef' : (songs.find((s) => s.title === title)?.default_key ?? 'c'),
    }));
    const { rerenderWith } = renderViewer(songs);
    await waitFor(() => expect(rowShowsKey(songs[0].title, 'ef')).toBe(true));
    expect(rowShowsKey(songs[0].title, 'c')).toBe(false);

    // A new catalog identity in which row 8's default key changed: the labelling
    // effect has run once row 8 shows the new guess.
    rerenderWith(songs.map((s, i) => (i === 7 ? { ...s, default_key: 'a' } : { ...s })));
    await waitFor(() => expect(rowShowsKey(songs[7].title, 'a')).toBe(true));
    expect(rowShowsKey(songs[0].title, 'ef')).toBe(true);
    expect(rowShowsKey(songs[0].title, 'c')).toBe(false);
  });

  it('a reorder moves each key with its song (a stored key does not stay at the old index)', async () => {
    liveSetlist.value = makeSetlist({ 6: 'af' });
    const { rerenderSetlist } = renderViewer(songs);
    await waitFor(() => expect(rowShowsKey(songs[6].title, 'af')).toBe(true));
    expect(rowShowsKey(songs[7].title, 'ef')).toBe(true);

    const before = liveSetlist.value as Setlist;
    const items = [...before.items];
    [items[6], items[7]] = [items[7], items[6]];
    rerenderSetlist({ ...before, items: items.map((it, position) => ({ ...it, position })) } as Setlist);

    await waitFor(() => expect(rowShowsKey(songs[7].title, 'ef')).toBe(true));
    expect(rowShowsKey(songs[7].title, 'af')).toBe(false);
    expect(rowShowsKey(songs[6].title, 'af')).toBe(true);
  });

  it('a stored key that is cleared leaves the row on its default key', async () => {
    liveSetlist.value = makeSetlist({ 6: 'af' });
    const { rerenderSetlist } = renderViewer(songs);
    await waitFor(() => expect(rowShowsKey(songs[6].title, 'af')).toBe(true));

    rerenderSetlist(makeSetlist());
    await waitFor(() => expect(rowShowsKey(songs[6].title, songs[6].default_key)).toBe(true));
    expect(rowShowsKey(songs[6].title, 'af')).toBe(false);
  });

  it('a removal does not hand the removed song key to the song that shifts into its place', async () => {
    liveSetlist.value = makeSetlist({ 6: 'af' });
    const { rerenderSetlist } = renderViewer(songs);
    await waitFor(() => expect(rowShowsKey(songs[6].title, 'af')).toBe(true));

    const before = liveSetlist.value as Setlist;
    rerenderSetlist({ ...before, items: before.items.filter((_, i) => i !== 6).map((it, position) => ({ ...it, position })) } as Setlist);

    await waitFor(() => expect(screen.queryByText(songs[6].title)).toBeNull());
    expect(rowShowsKey(songs[7].title, 'ef')).toBe(true);
    expect(rowShowsKey(songs[7].title, 'af')).toBe(false);
  });
});
