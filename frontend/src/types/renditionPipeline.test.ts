/**
 * Rendition pipeline coverage (part of #589, ask 2).
 *
 * One table, one row per ChartRendition field, one cell per layer the field
 * passes through. Each cell says what happens TODAY:
 *
 *   'carried'  changing only this field changes the layer's output, whatever
 *              the song declares;
 *   'gated'    it changes the output only when the song declares the param;
 *   { dropped } changing only this field leaves the output byte-identical;
 *              the string names the file and line that drops it.
 *
 * Nothing here judges whether a drop is right. Several are by design (tempo
 * is not engraved), several are the #589 mismatch (a chip for a setting that
 * never reaches the render). The table is the record; the schema work decides.
 *
 * The table is typed over every key of ChartRendition except `title`
 * (identity, not a setting), so a new field does not compile until it has a
 * row with a cell for every layer. `tsc -b` (npm run build) checks this file:
 * tsconfig.app.json includes all of `src`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// api.ts and grooveSyncService.ts import '../firebase', which initializes
// Firebase at import time.
vi.mock('../firebase', () => ({ db: {}, auth: { currentUser: null } }));
// For the one case that engraves through createChartRenderer (the engraved
// key at its call site): the crop measurement and the PDF cache are stubbed,
// as in services/renderChart.test.ts. Nothing else here reaches either.
vi.mock('@/engine/lilypond/measureCrop', () => ({
  measureCrop: vi.fn(async () => ({ top: 1, bottom: 2, left: 3, right: 4 })),
}));
vi.mock('@/components/pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async () => null),
  putCachedPdf: vi.fn(async () => true),
}));

import type { ChartRendition } from './chartRendition';
import { decodeFromHistoryEntryIos, decodeFromSharedSong, renditionToGenerateParams } from './chartRendition';
import {
  decodeHistoryEntry,
  decodeSetlistItem,
  encodeGenerateRequest,
  encodeHistoryEntry,
  encodeSetlistItemPatch,
  encodeSharedSong,
} from './renditionCodec';
import {
  resolveItemKey,
  resolveItemLyricsLanguage,
  resolveItemOctaveOffset,
  resolveItemPdfConfig,
  resolveItemTempoBpm,
  resolveItemTimeSignature,
  type SetlistItem,
} from './setlist';
import type { AvailableOptions, Instrument } from './catalog';
import { allowedParamsForSong } from '@/utils/paramGate';
import { renditionTags } from '@/hooks/historyCardLabels';
import { itemFetchSignature } from '@/components/setlistPrefetch';
import { engravedCacheKey, renderParamsFor } from '@/services/renderChartLogic';
import { createChartRenderer, renderChart, type ChartRendererDeps } from '@/services/renderChart';
import { api, getPersonalRenderParams, setPersonalRenderParams } from '@/services/api';
import { putCachedPdf } from '@/components/pdfCacheStorage';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { lilypondRenderInput } from '@/utils/lilypondRender';
import type { SongSummary } from './catalog';
import { applyRenditionPatch } from '@/services/setlistItemsLogic';
import { parseSharedSong, serializeSharedSong } from '@/services/grooveSyncService';
import { FALLBACK } from '@/services/chartOptionsRegistry';

// ---------------------------------------------------------------------------
// Songs: what the catalog row declares
// ---------------------------------------------------------------------------

interface Song {
  available_params?: string[] | null;
  available_options?: AvailableOptions | null;
}

const LANGUAGES = ['portuguese', 'french', 'english'];

/** The issue's song: Água de Beber declares only `lyricsLanguage`. */
const AGUA: Song = {
  available_params: ['lyricsLanguage'],
  available_options: { toggles: [], choices: { lyricsLanguage: LANGUAGES } },
};

/** A song that also declares `alternateChords` ('newreal' is not its default). */
const DECLARES_ALTERNATE_CHORDS: Song = {
  available_params: ['lyricsLanguage', 'alternateChords'],
  available_options: {
    toggles: [],
    choices: { lyricsLanguage: LANGUAGES, alternateChords: ['original', 'newreal'] },
  },
};

/** Metadata is loaded and the song declares no param at all. */
const DECLARES_NOTHING: Song = { available_params: [], available_options: { toggles: [], choices: {} } };

/** Metadata not hydrated: neither field present. The gate fails open. */
const VOCABULARY_UNKNOWN: Song = {};

const PIANO: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BASE: ChartRendition = { title: 'Água de Beber (Water to Drink)', concertKey: 'c', octaveOffset: 0 };

function storedItem(r: ChartRendition): SetlistItem {
  return { id: 'item-1', songTitle: r.title, position: 0, notes: null, rendition: r };
}

/** The same rendition as an item written before the `rendition` field existed:
 *  key, tempo, time signature and language as reserved `params` keys, the
 *  options as the remaining `params` keys, the octave top-level. */
function legacyItem(r: ChartRendition): SetlistItem {
  const params: Record<string, string | boolean> = { ...(r.options ?? {}) };
  if (r.concertKey) params.whatKey = r.concertKey;
  if (r.tempoBpm !== undefined) params.tempoBpm = String(r.tempoBpm);
  if (r.timeSignature !== undefined) params.timeSignature = r.timeSignature;
  if (r.lyricsLanguage !== undefined) params.lyricsLanguage = r.lyricsLanguage;
  return { id: 'item-1', songTitle: r.title, position: 0, notes: null, octaveOffset: r.octaveOffset, params };
}

// ---------------------------------------------------------------------------
// The generate request, read off the wire
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ url: 'https://example.invalid/chart.pdf', cached: true, generation_time_ms: 1 }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  setPersonalRenderParams({});
});

afterEach(() => {
  vi.unstubAllGlobals();
  setPersonalRenderParams({});
});

/** The body POSTed to /api/v2/generate for a request, through renderChart
 *  (no renderer installed: hostedRender, renderChart.ts:136) and
 *  api.generatePDF, where the per-song gate runs (api.ts:176-179). */
async function sentBody(
  request: { title: string; concertKey: string; octaveOffset: number; params?: Record<string, string | boolean> },
  song: Song,
): Promise<Record<string, unknown>> {
  fetchMock.mockClear();
  await renderChart({
    title: request.title,
    concertKey: request.concertKey,
    instrument: PIANO,
    octaveOffset: request.octaveOffset,
    params: request.params,
    availableParams: allowedParamsForSong(song),
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const init = fetchMock.mock.calls[0][1] as { body: string };
  return JSON.parse(init.body) as Record<string, unknown>;
}

/** The request the viewer, a history re-open and the Groove Sync follower
 *  build from a rendition (useSongViewer.ts:869-879, GrooveSyncFollower.tsx:685-696). */
function requestOfRendition(r: ChartRendition) {
  const req = encodeGenerateRequest(r);
  return { title: req.songTitle, concertKey: req.concertKey, octaveOffset: req.octaveOffset, params: req.params };
}

/** A stored item's request, from the same resolvers SetlistViewer uses for
 *  the octave and the params (SetlistViewer.tsx:785-793). Not the same there:
 *  the key. SetlistViewer passes a separately computed effective key (a
 *  reader's book override, or the catalog default when the item has none);
 *  this takes the item's own key. */
function requestOfItem(item: SetlistItem) {
  return {
    title: item.songTitle,
    concertKey: resolveItemKey(item) ?? '',
    octaveOffset: resolveItemOctaveOffset(item),
    params: resolveItemPdfConfig(item).params,
  };
}

/** The engraved-PDF cache key as renderChart's engrave() composes it
 *  (renderChart.ts, the engravedCacheKey call): params gated to the song first,
 *  then keyed, with the `dated` tag every engrave carries since #232. */
function engravedKeyOf(r: ChartRendition, song: Song): string {
  const req = encodeGenerateRequest(r);
  return engravedCacheKey({
    chartId: 'neonscribe/agua-de-beber',
    version: 'sha-1',
    includeVersion: 'inc-1',
    concertKey: req.concertKey,
    octaveOffset: req.octaveOffset,
    params: renderParamsFor(getPersonalRenderParams(), req.params, allowedParamsForSong(song)),
    instrument: PIANO,
    dated: true,
  });
}

function sharedSongRoundTrip(r: ChartRendition): ChartRendition {
  const wire = serializeSharedSong(encodeSharedSong(r, { source: 'standard', currentPage: 0, pageCount: 2 }));
  return decodeFromSharedSong(parseSharedSong(wire as Parameters<typeof parseSharedSong>[0])!);
}

// ---------------------------------------------------------------------------
// The layers
// ---------------------------------------------------------------------------

type Layer =
  /** 1. decode: a stored setlist item with the canonical `rendition` field. */
  | 'decodeStored'
  /** 1. decode: a legacy item (reserved `params` keys + top-level octave). */
  | 'decodeLegacy'
  /** 2. encode: back onto a setlist item (encodeSetlistItemPatch + applyRenditionPatch). */
  | 'encodeStored'
  /** 3. display: renditionTags, the chips RenditionChips paints. */
  | 'display'
  /** 4. the body POSTed to /api/v2/generate. */
  | 'generateRequest'
  /** 5. cache identity of a server PDF for a setlist item. */
  | 'itemFetchSignature'
  /** 5. cache identity of a PDF engraved on the device. */
  | 'engravedCacheKey'
  /** 6. the history entry. */
  | 'historyEntry'
  /** 6. the Groove Sync song, through the Firestore wire shape. */
  | 'sharedSong';

const OBSERVE: { readonly [L in Layer]: (r: ChartRendition, song: Song) => unknown } = {
  decodeStored: (r) => decodeSetlistItem(storedItem(r)),
  decodeLegacy: (r) => decodeSetlistItem(legacyItem(r)),
  encodeStored: (r) =>
    applyRenditionPatch(storedItem({ title: r.title, concertKey: '', octaveOffset: 0 }), encodeSetlistItemPatch(r)).rendition,
  // What a setlist row and a history card pass: the song's own choices, so a
  // default value shows no chip.
  display: (r, song) =>
    renditionTags(r, { availableOptions: song.available_options ?? null }).map((t) => [t.kind, t.option ?? null, t.text]),
  generateRequest: (r, song) => sentBody(requestOfRendition(r), song),
  itemFetchSignature: (r) => itemFetchSignature(storedItem(r), PIANO, 'core-1|inc-1'),
  engravedCacheKey: (r, song) => engravedKeyOf(r, song),
  historyEntry: (r) => decodeHistoryEntry(encodeHistoryEntry(r, 'piano')),
  sharedSong: (r) => sharedSongRoundTrip(r),
};

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

type Cell = 'carried' | 'gated' | { readonly dropped: string };

interface FieldCase {
  /** What this row is a case of. */
  readonly name: string;
  /** The song the case is stated against. */
  readonly song: Song;
  /** Two renditions that differ in this field only. */
  readonly withField: ChartRendition;
  readonly without: ChartRendition;
  readonly cells: { readonly [L in Layer]: Cell };
}

type SettingField = Exclude<keyof Required<ChartRendition>, 'title'>;

/** A row per field; `options` owes two cases (declared and undeclared). */
type PipelineTable = {
  readonly [F in SettingField]: F extends 'options' ? readonly [FieldCase, FieldCase] : readonly [FieldCase];
};

const ALWAYS: Pick<FieldCase['cells'], 'decodeStored' | 'decodeLegacy' | 'encodeStored' | 'historyEntry' | 'sharedSong'> = {
  decodeStored: 'carried',
  decodeLegacy: 'carried',
  encodeStored: 'carried',
  historyEntry: 'carried',
  sharedSong: 'carried',
};

const NEW_REAL = { alternateChords: 'newreal' } as const;

const TABLE = {
  concertKey: [
    {
      name: 'a transposed key',
      song: AGUA,
      withField: { ...BASE, concertKey: 'bf' },
      without: BASE,
      cells: {
        ...ALWAYS,
        // Not a chip: renditionTags leaves the key to the row's primary line.
        display: { dropped: 'hooks/historyCardLabels.ts:126-128 (key is drawn on the primary line, not as a chip)' },
        generateRequest: 'carried',
        itemFetchSignature: 'carried',
        engravedCacheKey: 'carried',
      },
    },
  ],
  octaveOffset: [
    {
      name: 'an octave down',
      song: AGUA,
      withField: { ...BASE, octaveOffset: -1 },
      without: BASE,
      cells: {
        ...ALWAYS,
        // Not a chip: SetlistViewer draws its own "-1 oct" badge (SetlistViewer.tsx:1900-1904).
        display: { dropped: 'hooks/historyCardLabels.ts:126-128 (octave is drawn by the row, not as a chip)' },
        generateRequest: 'carried',
        itemFetchSignature: 'carried',
        engravedCacheKey: 'carried',
      },
    },
  ],
  tempoBpm: [
    {
      name: 'a tempo override',
      song: AGUA,
      withField: { ...BASE, tempoBpm: 132 },
      without: BASE,
      cells: {
        ...ALWAYS,
        display: 'carried',
        // By design: the engraving does not depend on tempo (renditionCodec.ts:73).
        generateRequest: { dropped: 'types/chartRendition.ts:261-274 (renditionToGenerateParams takes options and lyricsLanguage only)' },
        itemFetchSignature: { dropped: 'components/setlistPrefetch.ts:102-114 (no tempo slot; by design, see :159)' },
        engravedCacheKey: { dropped: 'components/setlistPrefetch.ts:128-137 (renditionCacheKey has no tempo input)' },
      },
    },
  ],
  timeSignature: [
    {
      name: 'a time signature override',
      song: AGUA,
      withField: { ...BASE, timeSignature: '3/4' },
      without: BASE,
      cells: {
        ...ALWAYS,
        display: 'carried',
        // By design: the engraving does not depend on it (renditionCodec.ts:74).
        generateRequest: { dropped: 'types/chartRendition.ts:261-274 (renditionToGenerateParams takes options and lyricsLanguage only)' },
        itemFetchSignature: { dropped: 'components/setlistPrefetch.ts:102-114 (no time signature slot)' },
        engravedCacheKey: { dropped: 'components/setlistPrefetch.ts:128-137 (renditionCacheKey has no time signature input)' },
      },
    },
  ],
  lyricsLanguage: [
    {
      name: 'a non-default language on a song that declares lyricsLanguage',
      song: AGUA,
      withField: { ...BASE, lyricsLanguage: 'french' },
      without: BASE,
      cells: {
        ...ALWAYS,
        // The chip does not ask whether the song declares the option.
        display: 'carried',
        generateRequest: 'gated',
        // The server-PDF signature takes the params BEFORE the gate
        // (setlistPrefetch.ts:107), so it is not gated; the engraved key is.
        itemFetchSignature: 'carried',
        engravedCacheKey: 'gated',
      },
    },
  ],
  options: [
    {
      name: 'an option the song declares (alternateChords: "newreal")',
      song: DECLARES_ALTERNATE_CHORDS,
      withField: { ...BASE, options: NEW_REAL },
      without: BASE,
      cells: {
        ...ALWAYS,
        display: 'carried',
        generateRequest: 'gated',
        itemFetchSignature: 'carried',
        engravedCacheKey: 'gated',
      },
    },
    {
      // #589: stored, shown as a chip, in the server-PDF cache key, never sent.
      name: 'an option the song does not declare (alternateChords: "newreal", available_params ["lyricsLanguage"])',
      song: AGUA,
      withField: { ...BASE, options: NEW_REAL },
      without: BASE,
      cells: {
        ...ALWAYS,
        display: 'carried',
        generateRequest: { dropped: 'utils/paramGate.ts:83-86, applied at services/api.ts:176-179' },
        itemFetchSignature: 'carried',
        engravedCacheKey: { dropped: 'services/renderChartLogic.ts:117 (renderParamsFor gates before the key is built)' },
      },
    },
  ],
} as const satisfies PipelineTable;

const LAYERS = Object.keys(OBSERVE) as Layer[];
const FIELDS = Object.keys(TABLE) as SettingField[];

describe('rendition pipeline: every field at every layer', () => {
  for (const field of FIELDS) {
    for (const fieldCase of TABLE[field] as readonly FieldCase[]) {
      describe(`${field}: ${fieldCase.name}`, () => {
        for (const layer of LAYERS) {
          const cell = fieldCase.cells[layer];
          const label = typeof cell === 'string' ? cell : 'dropped';
          it(`${layer}: ${label}`, async () => {
            const observe = OBSERVE[layer];
            const onSong = [
              await observe(fieldCase.withField, fieldCase.song),
              await observe(fieldCase.without, fieldCase.song),
            ];
            const onSongDeclaringNothing = [
              await observe(fieldCase.withField, DECLARES_NOTHING),
              await observe(fieldCase.without, DECLARES_NOTHING),
            ];
            if (cell === 'carried') {
              expect(onSong[0]).not.toEqual(onSong[1]);
              expect(onSongDeclaringNothing[0]).not.toEqual(onSongDeclaringNothing[1]);
            } else if (cell === 'gated') {
              expect(onSong[0]).not.toEqual(onSong[1]);
              expect(onSongDeclaringNothing[0]).toEqual(onSongDeclaringNothing[1]);
            } else {
              expect(onSong[0]).toEqual(onSong[1]);
            }
          });
        }
      });
    }
  }

  it('every dropped cell names a file and a line', () => {
    for (const field of FIELDS) {
      for (const fieldCase of TABLE[field] as readonly FieldCase[]) {
        for (const layer of LAYERS) {
          const cell: Cell = fieldCase.cells[layer];
          if (typeof cell === 'string') continue;
          expect(cell.dropped, `${field}.${layer}`).toMatch(/\.tsx?:\d+/);
        }
      }
    }
  });

  it('the table is the compile-time guard: a field without a row does not type-check', () => {
    // The real guard is compile-time (tsc -b checks this file); the runtime
    // assertion only makes vitest register the case.
    // @ts-expect-error -- a table that omits a ChartRendition field must not compile
    const incomplete: PipelineTable = { concertKey: TABLE.concertKey };
    expect(incomplete).toBeDefined();
    // @ts-expect-error -- `options` owes two cases, declared and undeclared
    const oneOptionsCase: PipelineTable = { ...TABLE, options: [TABLE.options[0]] };
    expect(oneOptionsCase).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// The same facts, spelled out where the table's "differs / does not differ"
// is too terse to read.
// ---------------------------------------------------------------------------

/** Every field non-default. */
const FULL: Required<ChartRendition> = {
  title: BASE.title,
  concertKey: 'bf',
  octaveOffset: -1,
  tempoBpm: 132,
  timeSignature: '3/4',
  lyricsLanguage: 'french',
  options: { hideLyrics: true, alternateChords: 'newreal' },
};

describe('layer 1: decode from a stored setlist item', () => {
  it('a legacy item (reserved params keys, top-level octave) decodes to the same rendition as the canonical field', () => {
    expect(decodeSetlistItem(legacyItem(FULL))).toEqual(FULL);
    expect(decodeSetlistItem(storedItem(FULL))).toEqual(FULL);
  });

  it('the top-level fallbacks carry key, octave and language; tempo, time signature and options have no top-level form', () => {
    const topLevelOnly: SetlistItem = {
      id: 'item-1', songTitle: BASE.title, position: 0, notes: null,
      concertKey: 'bf', octaveOffset: -1, lyricsLanguage: 'french',
    };
    expect(decodeSetlistItem(topLevelOnly)).toEqual({ ...BASE, concertKey: 'bf', octaveOffset: -1, lyricsLanguage: 'french' });
  });

  it('precedence: params.whatKey and params.lyricsLanguage beat the top-level fields', () => {
    const both: SetlistItem = {
      id: 'item-1', songTitle: BASE.title, position: 0, notes: null,
      concertKey: 'c', lyricsLanguage: 'english',
      params: { whatKey: 'bf', lyricsLanguage: 'french' },
    };
    expect(decodeSetlistItem(both)).toMatchObject({ concertKey: 'bf', lyricsLanguage: 'french' });
  });

  it('the per-field resolvers in setlist.ts agree with the decoder on both shapes', () => {
    for (const item of [storedItem(FULL), legacyItem(FULL)]) {
      expect(resolveItemKey(item)).toBe(FULL.concertKey);
      expect(resolveItemOctaveOffset(item)).toBe(FULL.octaveOffset);
      expect(resolveItemTempoBpm(item)).toBe(FULL.tempoBpm);
      expect(resolveItemTimeSignature(item)).toBe(FULL.timeSignature);
      expect(resolveItemLyricsLanguage(item)).toBe(FULL.lyricsLanguage);
      expect(resolveItemPdfConfig(item).params).toEqual(renditionToGenerateParams(FULL));
    }
  });

  it('a legacy params.whatClef is dropped by the decoder but still sent by the setlist path', () => {
    const item: SetlistItem = { ...legacyItem(BASE), params: { whatKey: 'c', whatClef: 'bass' } };
    // Dropped: RESERVED_PARAM_KEYS holds whatClef (types/chartRendition.ts:40-46).
    expect(decodeSetlistItem(item)).toEqual(BASE);
    // Kept: RESERVED_PARAMS does not (types/setlist.ts:95), so the legacy
    // path forwards it, and whatClef is always allowed (utils/paramGate.ts:19).
    expect(resolveItemPdfConfig(item).params).toEqual({ whatClef: 'bass' });
  });
});

describe('layer 4: the generate request for the issue row (Água de Beber)', () => {
  const ISSUE_ROW: ChartRendition = {
    ...BASE,
    lyricsLanguage: 'french',
    options: { multiMeasureChords: true, singerPreset: 'Astrud Gilberto Key (Am)', alternateChords: 'newreal' },
  };

  it('sends the body captured in #589: alternateChords is stored and never sent', async () => {
    const body = await sentBody(requestOfItem(storedItem(ISSUE_ROW)), AGUA);
    expect(body).toEqual({
      song: BASE.title,
      concert_key: 'c',
      transposition: 'C',
      clef: 'treble',
      instrument_label: 'Piano',
      octave_offset: 0,
      params: { multiMeasureChords: true, singerPreset: 'Astrud Gilberto Key (Am)', lyricsLanguage: 'french' },
    });
  });

  it('shows the chip for it all the same', () => {
    const tags = renditionTags(ISSUE_ROW, { registry: FALLBACK, availableOptions: AGUA.available_options });
    expect(tags.map((t) => t.text)).toContain('New (Sher Music) Real Book Chords');
  });

  it('the setlist path and the rendition path send the same body', async () => {
    const fromItem = await sentBody(requestOfItem(storedItem(ISSUE_ROW)), AGUA);
    const fromRendition = await sentBody(requestOfRendition(ISSUE_ROW), AGUA);
    expect(fromItem).toEqual(fromRendition);
  });

  it('the gate fails open: with the song vocabulary unknown the undeclared option IS sent', async () => {
    expect(allowedParamsForSong(VOCABULARY_UNKNOWN)).toBeNull();
    const body = await sentBody(requestOfRendition(ISSUE_ROW), VOCABULARY_UNKNOWN);
    // utils/paramGate.ts:78 (availableParams == null returns the params untouched).
    expect(body.params).toMatchObject({ alternateChords: 'newreal' });
  });

  it('the Groove Sync follower builds the same request from the leader song', async () => {
    const followed = sharedSongRoundTrip(ISSUE_ROW);
    expect(await sentBody(requestOfRendition(followed), AGUA)).toEqual(await sentBody(requestOfRendition(ISSUE_ROW), AGUA));
  });
});

describe('layer 4: the layout names ride the generate request (#987)', () => {
  // The device wrapper half is in engine/lilypond/wrapperLogic.test.ts: this
  // file has no path to wrapper text.
  it('Compact sends noManualBreaks and noManualPageBreaks through the gate on a song that declares nothing', async () => {
    const compact: ChartRendition = { ...BASE, options: { noManualBreaks: true, noManualPageBreaks: true } };
    const body = await sentBody(requestOfRendition(compact), DECLARES_NOTHING);
    expect(body.params).toEqual({ noManualBreaks: true, noManualPageBreaks: true });
    expect(body.params).not.toHaveProperty('noSectionBreaks');
  });
});

describe('layer 5: cache identity against what is sent', () => {
  it('two items that send the same request have different server-PDF signatures when an undeclared option differs', async () => {
    const withOption = storedItem({ ...BASE, options: NEW_REAL });
    const without = storedItem(BASE);
    expect(await sentBody(requestOfItem(withOption), AGUA)).toEqual(await sentBody(requestOfItem(without), AGUA));
    // components/setlistPrefetch.ts:107 keys on resolveItemPdfConfig(item).params, before the gate.
    expect(itemFetchSignature(withOption, PIANO)).not.toBe(itemFetchSignature(without, PIANO));
    // The engraved key is built after the gate (services/renderChartLogic.ts:117).
    expect(engravedKeyOf(withOption.rendition!, AGUA)).toBe(engravedKeyOf(without.rendition!, AGUA));
  });

  it('personal render params are sent and are in the engraved key, but not in the server-PDF signature', async () => {
    const item = storedItem(BASE);
    const signatureBefore = itemFetchSignature(item, PIANO);
    const engravedBefore = engravedKeyOf(BASE, AGUA);
    const bodyBefore = await sentBody(requestOfItem(item), AGUA);

    setPersonalRenderParams({ printNoteNames: true });

    // Sent: merged under the rendition's params at services/api.ts:176-179.
    expect(bodyBefore).not.toHaveProperty('params');
    expect((await sentBody(requestOfItem(item), AGUA)).params).toEqual({ printNoteNames: true });
    // Not in the signature: itemFetchSignature reads only the two-level names (the three layout names and
    // hideLyrics) from the personal params, never printNoteNames (signatureParams, components/setlistPrefetch.ts).
    expect(itemFetchSignature(item, PIANO)).toBe(signatureBefore);
    // In the engraved key: services/renderChart.ts:243-247 merges them before keying.
    expect(engravedKeyOf(BASE, AGUA)).not.toBe(engravedBefore);
  });
});

describe('layer 5: the engraved key at its call site (createChartRenderer)', () => {
  const CHART_ID = 'neonscribe/agua-de-beber';
  const ENTRY = {
    title: BASE.title, default_key: 'c', song_id: 'S1', chart_id: CHART_ID, whatkey_octave: 0, ...AGUA,
  } as SongSummary;

  /** The key engrave() hands putCachedPdf (services/renderChart.ts:251-254, :297)
   *  for a rendition, on the switch, with a fake engine and an in-memory mirror. */
  async function engravedKeyAtCallSite(r: ChartRendition): Promise<string> {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([{
      key: 'drv:f1', chartId: CHART_ID, fileId: 'f1', form: 'lilypond', version: 'sha-1',
      updatedAt: '2026-11-10T00:00:00Z', text: '% core', includeVersion: 'inc-1',
    }]);
    await mirror.putInclude({ includeVersion: 'inc-1', files: { 'a.ily': 'A' } });
    const engine = {
      load: vi.fn(),
      dispose: vi.fn(),
      stats: vi.fn(),
      compile: vi.fn(async () => ({
        pdf: new TextEncoder().encode('%PDF-engraved'),
        files: { 'score.pagestarts': new TextEncoder().encode('pages 1\nend\n') },
        logs: [],
        ms: 1,
      })),
    };
    const renderer = createChartRenderer({
      api: { generatePDF: vi.fn(), renderLilypond: vi.fn() } as unknown as ChartRendererDeps['api'],
      engine: () => engine as unknown as ReturnType<ChartRendererDeps['engine']>,
      mirror,
      switchOn: () => true,
      catalog: () => [ENTRY],
      pageStartInclude: async () => '% page start',
      notifyOnce: vi.fn(),
    });
    vi.mocked(putCachedPdf).mockClear();
    const req = requestOfRendition(r);
    const result = await renderer.renderChart({
      title: req.title, entry: ENTRY, concertKey: req.concertKey, instrument: PIANO,
      octaveOffset: req.octaveOffset, params: req.params, availableParams: allowedParamsForSong(ENTRY),
    });
    expect(result.engravedHere).toBe(true);
    expect(putCachedPdf).toHaveBeenCalledTimes(1);
    return vi.mocked(putCachedPdf).mock.calls[0][0];
  }

  const originalCreateObjectURL = URL.createObjectURL;
  beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:engraved'); });
  afterEach(() => { URL.createObjectURL = originalCreateObjectURL; });

  it('an undeclared option does not change the key; a declared language and the concert key do', async () => {
    const plain = await engravedKeyAtCallSite(BASE);
    expect(await engravedKeyAtCallSite({ ...BASE, options: NEW_REAL })).toBe(plain);
    expect(await engravedKeyAtCallSite({ ...BASE, lyricsLanguage: 'french' })).not.toBe(plain);
    expect(await engravedKeyAtCallSite({ ...BASE, concertKey: 'bf' })).not.toBe(plain);
    // The table's composition (engravedKeyOf) is the call site's key.
    expect(plain).toBe(engravedKeyOf(BASE, AGUA));
  });
});

describe('layer 4: the Drive ly_source route gates to the floor when no vocabulary is named', () => {
  it('never sends lyricsLanguage or a chart option, whatever the song declares; always-allowed params go', async () => {
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) }));
    const r: ChartRendition = {
      ...BASE,
      lyricsLanguage: 'french',
      options: { alternateChords: 'newreal', hideLyrics: true },
    };
    // The viewer and renderChart's lySourceRender build the input this way
    // (services/renderChart.ts:152-157): the rendition's params go in whole
    // (utils/lilypondRender.ts:104).
    const input = lilypondRenderInput('% core', requestOfRendition(r), PIANO);
    expect(input.params).toEqual({ alternateChords: 'newreal', hideLyrics: true, lyricsLanguage: 'french' });

    await api.renderLilypond(input);

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as Record<string, unknown>;
    // With no vocabulary named on the input (this call builds none), api.renderLilypond's
    // filterParamsForSong(..., []) leaves ALWAYS_ALLOWED_PARAMS only. renderChart passes the
    // song's vocabulary as the fifth argument of lilypondRenderInput, which keeps these two.
    expect(body.params).toEqual({ hideLyrics: true });
    // The chips show both all the same.
    const chips = renditionTags(r, { registry: FALLBACK, availableOptions: DECLARES_ALTERNATE_CHORDS.available_options });
    expect(chips.map((t) => t.text)).toEqual(['French', 'New (Sher Music) Real Book Chords', 'hide lyrics']);
  });
});

describe('options that are not chart options: the BarStock presentation keys', () => {
  const WITH_PREF: ChartRendition = { ...BASE, options: { barstockShowBarlines: true, barstockTextScale: '1.2' } };

  it('stay on the setlist item when Chart Options replaces the options, and ride in the history entry', () => {
    // services/setlistItemsLogic.ts:118-129 (writeItemOptions): a chart-options
    // patch replaces the chart options and keeps the item's presentation keys.
    const saved = applyRenditionPatch(storedItem(WITH_PREF), encodeSetlistItemPatch({ ...BASE, options: { hideLyrics: true } }));
    expect(saved.rendition?.options).toEqual({ barstockShowBarlines: true, barstockTextScale: '1.2', hideLyrics: true });
    expect(decodeHistoryEntry(encodeHistoryEntry(WITH_PREF, 'piano'))).toEqual(WITH_PREF);
  });

  it('never reach the Groove Sync song', () => {
    // types/renditionCodec.ts:133-135.
    expect(sharedSongRoundTrip(WITH_PREF)).toEqual(BASE);
  });

  it('are shown as chips', () => {
    // hooks/historyCardLabels.ts:31-38: HIDDEN_OPTION_KEYS does not list them.
    const tags = renditionTags(WITH_PREF, { availableOptions: AGUA.available_options });
    expect(tags.map((t) => [t.kind, t.text])).toEqual([
      ['toggle', 'barstock show barlines'],
      ['choice', 'barstock text scale: 1.2'],
    ]);
  });

  it('are in the server-PDF signature, gated out of the request, and sent when the vocabulary is unknown', async () => {
    expect(itemFetchSignature(storedItem(WITH_PREF), PIANO)).not.toBe(itemFetchSignature(storedItem(BASE), PIANO));
    expect(await sentBody(requestOfRendition(WITH_PREF), AGUA)).not.toHaveProperty('params');
    expect((await sentBody(requestOfRendition(WITH_PREF), VOCABULARY_UNKNOWN)).params).toEqual(WITH_PREF.options);
  });
});

describe('layer 3: display reads less than the request sends for a legacy item', () => {
  it('a setlist row is handed item.rendition, so a legacy item shows only its language chip', () => {
    const item = legacyItem({ ...BASE, lyricsLanguage: 'french', options: { hideLyrics: true } });
    // components/SetlistViewer.tsx:1905-1914: rendition={item.rendition}, fallbackLang={language}.
    const tags = renditionTags(item.rendition, {
      availableOptions: AGUA.available_options,
      omitTempo: true,
      fallbackLang: resolveItemLyricsLanguage(item),
    });
    expect(tags.map((t) => t.kind)).toEqual(['language']);
    // The request still carries the legacy option (types/setlist.ts:99-109).
    expect(resolveItemPdfConfig(item).params).toEqual({ hideLyrics: true, lyricsLanguage: 'french' });
  });

  it('a false two-level toggle is stored but has no chip and is sent as absent (#987)', async () => {
    const r: ChartRendition = { ...BASE, options: { hideLyrics: false } };
    // hooks/historyCardLabels.ts:178.
    expect(renditionTags(r)).toEqual([]);
    // mergeRenderParams drops a two-level name that is not true, so an explicit
    // off and an untouched chart share one request and one cached PDF.
    expect((await sentBody(requestOfRendition(r), AGUA)).params).toBeUndefined();
  });

  it('a value equal to the song default has no chip but is still sent', async () => {
    const r: ChartRendition = { ...BASE, lyricsLanguage: 'portuguese' };
    // hooks/historyCardLabels.ts:89-96: the first declared choice is the default.
    expect(renditionTags(r, { availableOptions: AGUA.available_options })).toEqual([]);
    expect((await sentBody(requestOfRendition(r), AGUA)).params).toEqual({ lyricsLanguage: 'portuguese' });
  });
});

describe('layer 6: the history entry and the Groove Sync song', () => {
  it('the history entry stores the whole rendition and mirrors key, octave, tempo and time signature flat', () => {
    const entry = encodeHistoryEntry(FULL, 'piano');
    expect(entry.chartRendition).toEqual(FULL);
    expect(entry).toMatchObject({ concertKey: 'bf', octaveOffset: -1, tempoBpm: 132, timeSignature: '3/4' });
    // utils/songViewRecord.ts:66-75 writes no flat lyricsLanguage.
    expect(entry).not.toHaveProperty('lyricsLanguage');
  });

  it('the Groove Sync song round-trips the whole rendition through the wire shape', () => {
    expect(sharedSongRoundTrip(FULL)).toEqual(FULL);
  });

  it('the legacy iOS history decoder has no time signature', () => {
    // types/chartRendition.ts:131-139 and :156-163: no timeSignature in the
    // input shape or the output.
    const decoded = decodeFromHistoryEntryIos({
      songTitle: BASE.title, concertKey: 'bf', octaveOffset: -1, metronomeBpm: 132,
      lyricsLanguage: 'french', params: { hideLyrics: true, timeSignature: '3/4' },
    });
    expect(decoded).toEqual({
      title: BASE.title, concertKey: 'bf', octaveOffset: -1, tempoBpm: 132,
      lyricsLanguage: 'french', options: { hideLyrics: true },
    });
  });
});
