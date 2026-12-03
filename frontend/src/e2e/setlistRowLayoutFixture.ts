import type { SongSummary } from '@/types/catalog';
import type { Setlist } from '@/types/setlist';

export const E2E_SETLIST_ROW_LAYOUT_ID = 'e2e-setlist-row-layout';

const LONG_TITLE = 'Água de Beber (Water to Drink)';
const CONTROL_TITLE = 'Água';
const PLAIN_TITLE = 'Água de Beber — plain row';
const COMPACT_TITLE = 'Samba';

const rendition = {
  concertKey: 'am',
  octaveOffset: 0,
  tempoBpm: 164,
  lyricsLanguage: 'french',
  options: {
    alternateChords: 'newreal',
    singerPreset: 'Astrud Gilberto Key (Am)',
  },
};

export const E2E_SETLIST_ROW_LAYOUT: Setlist = {
  id: E2E_SETLIST_ROW_LAYOUT_ID,
  name: 'Singing',
  ownerId: 'e2e-test-user',
  shares: [],
  createdAt: new Date(0),
  updatedAt: new Date(0),
  items: [
    {
      id: 'long-title',
      songTitle: LONG_TITLE,
      position: 0,
      notes: null,
      rendition: { title: LONG_TITLE, ...rendition },
    },
    {
      id: 'control-title',
      songTitle: CONTROL_TITLE,
      position: 1,
      notes: null,
      rendition: { title: CONTROL_TITLE, ...rendition },
    },
    {
      id: 'plain-title',
      songTitle: PLAIN_TITLE,
      position: 2,
      notes: null,
      rendition: { title: PLAIN_TITLE, concertKey: 'am', octaveOffset: 0 },
    },
    {
      id: 'compact-title',
      songTitle: COMPACT_TITLE,
      position: 3,
      notes: null,
      rendition: { title: COMPACT_TITLE, concertKey: 'am', octaveOffset: 0, lyricsLanguage: 'french' },
    },
  ],
};

export const E2E_SETLIST_ROW_CATALOG: SongSummary[] = [LONG_TITLE, CONTROL_TITLE, PLAIN_TITLE, COMPACT_TITLE].map((title) => ({
  title,
  default_key: 'am',
  format: 'standard',
  available_params: ['lyricsLanguage', 'alternateChords'],
  available_options: {
    toggles: [],
    choices: {
      lyricsLanguage: ['english', 'french'],
      alternateChords: ['simple', 'newreal'],
    },
  },
  has_lyrics: true,
  tempo_bpm: 144,
  time_signature: '4/4',
}));

export const E2E_SETLIST_LONG_ID = 'e2e-setlist-long';

/** #754: a long setlist (past the filter-bar threshold, taller than the viewport) so Spin's sticky position can be checked after scrolling.
 *  Built lazily, inside functions, so the prod bundle neither runs nor keeps it. */
let longSetlist: Setlist | null = null;
export function e2eLongSetlist(): Setlist {
  longSetlist ??= {
    ...E2E_SETLIST_ROW_LAYOUT,
    id: E2E_SETLIST_LONG_ID,
    items: Array.from({ length: 40 }, (_, i) => {
      const title = `Long setlist song ${i + 1}`;
      return { id: `long-${i}`, songTitle: title, position: i, notes: null, rendition: { title, concertKey: 'am', octaveOffset: 0 } };
    }),
  };
  return longSetlist;
}

export function e2eLongCatalog(): SongSummary[] {
  return e2eLongSetlist().items.map((item) => ({
    title: item.songTitle,
    default_key: 'am',
    format: 'standard',
    available_params: [],
    has_lyrics: false,
  }));
}
