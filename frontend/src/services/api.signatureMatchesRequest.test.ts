import { describe, it, expect, vi, afterEach } from 'vitest';
import { api, setPersonalRenderParams } from './api';
import { itemFetchSignature } from '@/components/setlistPrefetch';
import { resolveItemPdfConfig, type SetlistItem } from '@/types/setlist';
import type { Instrument } from '@/types/catalog';
import { layoutToOptions, type ChartLayout, type RenderParams } from '@/utils/chartLayout';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';

// #1030: a saved chart's key is one per drawing only while its params slot is
// exactly what the render request sends. This pins the slot of
// itemFetchSignature against the body api.generatePDF builds, for the same
// item and the same personal holder. The personal names outside the two-level
// set (printNoteNames, multiMeasureChords) are sent but not in the key (the
// known gap from #987), so they are taken out of the body before comparing.

vi.mock('../firebase', () => ({
  auth: { currentUser: null },
}));

const piano = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' } as Instrument;
const OUTSIDE_THE_KEY = ['printNoteNames', 'multiMeasureChords'];

function itemWith(options?: RenderParams): SetlistItem {
  return {
    id: 'item-1', songTitle: 'Basin Street Blues', position: 0, notes: null, isSetBreak: false,
    rendition: { title: 'Basin Street Blues', concertKey: 'c', octaveOffset: 0, ...(options ? { options } : {}) },
  } as SetlistItem;
}

const PREFERENCES: Array<[ChartLayout, boolean]> = [
  ['spacious', false], ['spacious', true],
  ['compact', false], ['compact', true],
  ['extraCompact', false], ['extraCompact', true],
];

const ITEMS: Array<[string, SetlistItem]> = [
  ['explicit Compact stored with false values', itemWith({ ...layoutToOptions('compact'), hideLyrics: false })],
  ['explicit Extra compact with Hide lyrics', itemWith({ ...layoutToOptions('extraCompact'), hideLyrics: true })],
  ['explicit Compact with chord options', itemWith({ ...layoutToOptions('compact'), alternateChords: 'billevans' })],
  ['untouched', itemWith()],
];

async function sentParams(item: SetlistItem): Promise<RenderParams | undefined> {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ url: 'x', cached: false, generation_time_ms: 1 }),
  });
  vi.stubGlobal('fetch', fetchMock);
  await api.generatePDF('Basin Street Blues', 'c', 'C', 'treble', undefined, 0, resolveItemPdfConfig(item).params);
  const body = JSON.parse((fetchMock.mock.calls.at(-1)![1] as RequestInit).body as string) as { params?: RenderParams };
  const params = { ...(body.params ?? {}) };
  for (const name of OUTSIDE_THE_KEY) delete params[name];
  return Object.keys(params).length > 0 ? params : undefined;
}

function keyParams(item: SetlistItem, personal: RenderParams): RenderParams | undefined {
  const slot = (JSON.parse(itemFetchSignature(item, piano, 'v1|inc1', 'c', personal)) as unknown[])[4];
  return (slot ?? undefined) as RenderParams | undefined;
}

describe('the key\'s params slot is the params the request sends (#1030)', () => {
  afterEach(() => {
    setPersonalRenderParams({});
    vi.unstubAllGlobals();
  });

  for (const [label, item] of ITEMS) {
    it.each(PREFERENCES)(`${label}, under the preference %s with Hide lyrics %s`, async (chartLayout, hideLyrics) => {
      const holder = { ...personalRenderParamsFrom({ chartLayout, hideLyrics }), printNoteNames: true, multiMeasureChords: true };
      setPersonalRenderParams(holder);
      expect(await sentParams(item)).toEqual(keyParams(item, holder));
    });
  }
});
