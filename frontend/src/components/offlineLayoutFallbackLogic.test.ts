import { describe, it, expect } from 'vitest';
import {
  chooseOfflineFallback,
  deviceIsOffline,
  networkDidNotAnswer,
  offlineFallbackSignatures,
  PREFERENCE_VARIANTS,
} from './offlineLayoutFallbackLogic';
import { pdfLoadError, type PdfFailureKind } from '@/utils/pdfRetryLogic';
import { itemFetchSignature } from './setlistPrefetch';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import type { SetlistItem } from '@/types/setlist';
import type { Instrument } from '@/types/catalog';
import type { ChartLayout, RenderParams } from '@/utils/chartLayout';

const instrument = { transposition: 'C', clef: 'treble', label: 'Concert' } as Instrument;

function item(params?: RenderParams): SetlistItem {
  return { id: 'A', songTitle: 'A', position: 0, octaveOffset: 0, notes: null, isSetBreak: false, ...(params ? { params } : {}) };
}

const under = (chartLayout: ChartLayout, hideLyrics = false): RenderParams =>
  personalRenderParamsFrom({ chartLayout, hideLyrics });

/** The signer SetlistViewer hands over: everything but the preference is fixed. */
const signerFor = (it: SetlistItem, key: string | null = 'c', who: Instrument = instrument) =>
  (personal: RenderParams) => itemFetchSignature(it, who, 'v1|inc1', key, personal);

describe('PREFERENCE_VARIANTS', () => {
  it('holds every Layout and Hide lyrics preference once: three layouts, lyrics shown and hidden', () => {
    expect(PREFERENCE_VARIANTS).toHaveLength(6);
    const signed = PREFERENCE_VARIANTS.map(signerFor(item()));
    expect(new Set(signed).size).toBe(6);
    for (const layout of ['spacious', 'compact', 'extraCompact'] as const) {
      for (const hidden of [false, true]) {
        expect(signed).toContain(signerFor(item())(under(layout, hidden)));
      }
    }
  });
});

describe('offlineFallbackSignatures', () => {
  const signatures = (sign: (p: RenderParams) => string, current: RenderParams) =>
    offlineFallbackSignatures(sign, current).map((c) => c.signature);

  it('an untouched item: the five signatures of the other preferences, never the current one', () => {
    const sign = signerFor(item());
    const current = sign(under('compact'));
    const candidates = signatures(sign, under('compact'));
    expect(candidates).toHaveLength(5);
    expect(new Set(candidates).size).toBe(5);
    expect(candidates).not.toContain(current);
    expect(candidates).toContain(sign(under('spacious')));
    expect(candidates).toContain(sign(under('extraCompact')));
    expect(candidates).toContain(sign(under('compact', true)));
  });

  it('includes the copy saved before any preference existed (no personal params)', () => {
    const sign = signerFor(item());
    expect(signatures(sign, under('extraCompact', true))).toContain(sign({}));
  });

  it('lists the copies with the current Hide lyrics value before the ones with the other', () => {
    const sign = signerFor(item());
    const candidates = signatures(sign, under('compact', true));
    expect(candidates.slice(0, 2).sort()).toEqual([sign(under('spacious', true)), sign(under('extraCompact', true))].sort());
    expect(candidates.slice(2).sort()).toEqual(
      [sign(under('spacious')), sign(under('compact')), sign(under('extraCompact'))].sort(),
    );
  });

  it('every candidate is for the same item, key, octave and instrument', () => {
    const sign = signerFor(item());
    const fixed = (sig: string) => { const slots = JSON.parse(sig) as unknown[]; slots.splice(4, 1); return JSON.stringify(slots); };
    const current = sign(under('compact'));
    for (const candidate of signatures(sign, under('compact'))) {
      expect(fixed(candidate)).toBe(fixed(current));
    }
    // Another key or instrument is another signer, and shares no candidate.
    const others = [
      ...signatures(signerFor(item(), 'ef'), under('compact')),
      ...signatures(signerFor(item(), 'c', { ...instrument, transposition: 'Bb' }), under('compact')),
    ];
    for (const other of others) expect(signatures(sign, under('compact'))).not.toContain(other);
  });

  // #1030: one key per drawing, so an item whose own choice decides Layout and
  // Lyrics has one key under every preference and no other copy to fall back to.
  it.each([
    ['stored with false values', { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false, hideLyrics: false }],
    ['stored with no false', { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: true, hideLyrics: true }],
  ])('an item with an explicit Layout and Lyrics choice (%s) has one key and no fallback', (_label, params) => {
    const sign = signerFor(item(params));
    for (const variant of PREFERENCE_VARIANTS) expect(sign(variant)).toBe(sign(under('spacious')));
    for (const variant of PREFERENCE_VARIANTS) expect(offlineFallbackSignatures(sign, variant)).toEqual([]);
  });

  it('an item with an explicit Layout only varies in Hide lyrics alone', () => {
    const explicitLayout = item({ noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false });
    const sign = signerFor(explicitLayout);
    expect(offlineFallbackSignatures(sign, under('spacious'))).toEqual([
      { signature: sign(under('spacious', true)) },
    ]);
  });

  it('a preference outside the two-level names (note names) changes nothing', () => {
    const sign = signerFor(item());
    expect(offlineFallbackSignatures(sign, { ...under('compact'), printNoteNames: true }))
      .toEqual(offlineFallbackSignatures(sign, under('compact')));
  });
});

describe('chooseOfflineFallback', () => {
  const candidates = ['a', 'b', 'c'].map((signature) => ({ signature }));
  const choose = (stored: Parameters<typeof chooseOfflineFallback>[1], from = candidates) =>
    chooseOfflineFallback(from, stored)?.signature ?? null;

  it('nothing stored: null', () => {
    expect(choose([])).toBeNull();
  });

  it('ignores a stored signature that is not a candidate', () => {
    expect(choose([{ signature: 'other-item', pinned: true, storedAt: 9 }])).toBeNull();
  });

  it('the one stored candidate', () => {
    expect(choose([{ signature: 'c', pinned: false, storedAt: 1 }])).toBe('c');
  });

  it('a saved-offline (pinned) copy before a newer one the window prefetch kept', () => {
    expect(choose([
      { signature: 'a', pinned: false, storedAt: 200 },
      { signature: 'c', pinned: true, storedAt: 100 },
    ])).toBe('c');
  });

  it('within a tier, the copy stored last', () => {
    expect(choose([
      { signature: 'a', pinned: true, storedAt: 100 },
      { signature: 'b', pinned: true, storedAt: 300 },
      { signature: 'c', pinned: true, storedAt: 200 },
    ])).toBe('b');
  });

  it('a tie, or no usable stored time, falls to candidate order', () => {
    expect(choose([
      { signature: 'c', pinned: true, storedAt: 100 },
      { signature: 'b', pinned: true, storedAt: 100 },
    ])).toBe('b');
    expect(choose([
      { signature: 'c', pinned: false, storedAt: Number.NaN },
      { signature: 'a', pinned: false },
    ])).toBe('a');
  });
});

describe('deviceIsOffline', () => {
  it('only the literal false reads as offline', () => {
    expect(deviceIsOffline({ onLine: false })).toBe(true);
    expect(deviceIsOffline({ onLine: true })).toBe(false);
    expect(deviceIsOffline({})).toBe(false);
    expect(deviceIsOffline(undefined)).toBe(false);
  });
});

describe('networkDidNotAnswer', () => {
  const failed = (kind: PdfFailureKind, status?: number) =>
    pdfLoadError('x', { stage: 'generate', kind, status, elapsedMs: 1, reported: true });
  const online = { onLine: true };

  it('a device that says it is offline counts, whatever the failure', () => {
    expect(networkDidNotAnswer(new Error('anything'), { onLine: false })).toBe(true);
  });

  it('online, a request that got no answer counts: wifi with no internet', () => {
    expect(networkDidNotAnswer(failed('network'), online)).toBe(true);
    expect(networkDidNotAnswer(failed('timeout'), online)).toBe(true);
  });

  it('online, an answer from the server does not count', () => {
    expect(networkDidNotAnswer(failed('server', 500), online)).toBe(false);
    expect(networkDidNotAnswer(failed('missing', 404), online)).toBe(false);
    expect(networkDidNotAnswer(failed('client', 403), online)).toBe(false);
    expect(networkDidNotAnswer(failed('unknown'), online)).toBe(false);
  });

  it('online, a failure that is not a load failure does not count', () => {
    expect(networkDidNotAnswer(new TypeError('Failed to fetch'), online)).toBe(false);
    expect(networkDidNotAnswer(undefined, online)).toBe(false);
  });
});
