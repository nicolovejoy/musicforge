// @vitest-environment happy-dom
//
// #300 — a book-bound setlist takes a per-USER key override, never a shared one.
//
// The Happy Campers / Country Book setlists are projected from Eric's `.book`
// files and every camp attendee opens the SAME document. Before this, a key
// change from the viewer wrote `rendition.concertKey` on the shared item, so
// two attendees transposing the same song clobbered each other. Eric's ruling
// (#300): a book-bound setlist is immutable; a key override is the reader's own
// `preferredKeys` entry.
//
// The write half is pinned in songViewerReducer.test.ts (PERSIST_SETLIST_RENDITION
// withheld, SAVE_PREFERRED_KEY still fired). THIS file pins the read half at
// the surface that actually opens songs: the key SetlistViewer hands to the
// PDF/barstock open path, and the `bookBound` flag it hands to the viewer so
// the write half knows which setlist it is looking at.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { UserProfile } from '@/types/userProfile';

// --- Mocks: keep Firebase out of the module graph (CI has no .env) ---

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
vi.mock('@/services/setlistFirestoreService', () => ({
  copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn(),
}));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: liveProfile.value }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const generatePDF = vi.hoisted(() => vi.fn());

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(),
  api: {
    generatePDF,
    getCachedKeys: vi.fn().mockResolvedValue({ default_key: 'ef' }),
  },
}));

vi.mock('@/services/pdfDownload', () => ({
  downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])),
}));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(undefined),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

// --- Fixtures ---

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const SONG_ID = 'song-happy-1';

// A LilyPond song (Happy Campers) and a barstock one (Country Book) — both
// live on book-bound setlists, and both key paths have to be covered.
const pdfSong: SongSummary = {
  title: 'Willow Weep for Me',
  song_id: SONG_ID,
  default_key: 'g',
  format: 'standard',
  available_params: [],
  has_lyrics: true,
} as SongSummary;

const chartSong: SongSummary = {
  title: 'Amie',
  song_id: 'song-amie',
  default_key: 'c',
  format: 'barstock',
  chart_content: 'Title: Amie\nKey: C\nC | F |',
} as SongSummary;

/** Edition key on the item = 'c' (what the book says). */
function makeSetlist(opts: { bookBound: boolean }): Setlist {
  return {
    id: 'sl-happy',
    name: 'Happy Campers Book',
    ownerId: 'nico',
    groupId: 'band-1',
    ...(opts.bookBound ? { sourceBook: 'Happy Campers' } : {}),
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [
      {
        id: 'item-willow',
        songTitle: pdfSong.title,
        songID: SONG_ID,
        position: 0,
        notes: null,
        rendition: { title: pdfSong.title, concertKey: 'c', octaveOffset: 0 },
      },
      {
        id: 'item-amie',
        songTitle: chartSong.title,
        songID: 'song-amie',
        position: 1,
        notes: null,
        rendition: { title: chartSong.title, concertKey: 'c', octaveOffset: 0 },
      },
    ],
  } as Setlist;
}

function profileWithPrefs(preferredKeys: Record<string, string>): UserProfile {
  return { instrument: 'concert', displayName: 'Nico', preferredKeys } as UserProfile;
}

beforeEach(() => {
  liveProfile.value = null;
  generatePDF.mockResolvedValue({ url: 'https://test.local/chart.pdf', cached: false, generation_time_ms: 1 });
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderViewer() {
  const onSetlistNav = vi.fn();
  const onOpenPdfUrl = vi.fn();
  const onOpenBarstock = vi.fn();
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={[pdfSong, chartSong]}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={onOpenBarstock}
      onSetlistNav={onSetlistNav}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
  return { onSetlistNav, onOpenPdfUrl, onOpenBarstock };
}

/** The concert key SetlistViewer asked the backend to render (arg 2 of generatePDF). */
async function openedPdfKey(): Promise<string> {
  renderViewer();
  fireEvent.click(screen.getByText(pdfSong.title));
  await waitFor(() => expect(generatePDF).toHaveBeenCalled());
  return generatePDF.mock.calls[0][1] as string;
}

describe('SetlistViewer — book-bound per-user key (#300)', () => {
  describe('book-bound setlist', () => {
    beforeEach(() => { liveSetlist.value = makeSetlist({ bookBound: true }); });

    it('renders the reader stored preference instead of the edition key (PDF path)', async () => {
      liveProfile.value = profileWithPrefs({ [SONG_ID]: 'ef' });
      expect(await openedPdfKey()).toBe('ef');
    });

    it('falls back to the edition key when the reader has no preference', async () => {
      liveProfile.value = profileWithPrefs({});
      expect(await openedPdfKey()).toBe('c');
    });

    it('resolves a preference stored under the title (dual-write compat key, #223)', async () => {
      liveProfile.value = profileWithPrefs({ [pdfSong.title]: 'g' });
      expect(await openedPdfKey()).toBe('g');
    });

    it('renders the preference on the barstock path too (Country Book charts)', async () => {
      liveProfile.value = profileWithPrefs({ 'song-amie': 'ef' });
      const { onOpenBarstock } = renderViewer();
      fireEvent.click(screen.getByText(chartSong.title));
      await waitFor(() => expect(onOpenBarstock).toHaveBeenCalled());
      expect(onOpenBarstock.mock.calls[0][1]).toBe('ef');
    });

    it('tells the viewer the setlist is book-bound, so the key write is withheld', async () => {
      liveProfile.value = profileWithPrefs({});
      const { onSetlistNav, onOpenPdfUrl } = renderViewer();
      fireEvent.click(screen.getByText(pdfSong.title));
      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
      const nav = onSetlistNav.mock.calls.filter(([n]) => n !== null)[0][0];
      expect(nav).toMatchObject({ setlistId: 'sl-happy', itemId: 'item-willow', bookBound: true });
    });
  });

  describe('non-book setlist — untouched', () => {
    beforeEach(() => { liveSetlist.value = makeSetlist({ bookBound: false }); });

    it('renders the shared item key even when the reader has a preference (band arrangement wins)', async () => {
      liveProfile.value = profileWithPrefs({ [SONG_ID]: 'ef' });
      expect(await openedPdfKey()).toBe('c');
    });

    it('reports bookBound false to the viewer, so the shared key write still happens', async () => {
      liveProfile.value = profileWithPrefs({ [SONG_ID]: 'ef' });
      const { onSetlistNav, onOpenPdfUrl } = renderViewer();
      fireEvent.click(screen.getByText(pdfSong.title));
      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
      const nav = onSetlistNav.mock.calls.filter(([n]) => n !== null)[0][0];
      expect(nav.bookBound).toBe(false);
    });
  });
});
