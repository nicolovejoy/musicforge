/**
 * Cross-platform key-form contract (#240 phase 1).
 *
 * Drives tests/fixtures/key-form-contracts.json — the same fixture read by
 * MusicForge/MusicForgeTests/KeyFormContractTests.swift and
 * test_key_form_contracts.py. All three surfaces must agree on what a stored
 * key normalizes to, or a preference written on one platform reads as a
 * different key on another.
 *
 * The read-boundary block below asserts the tolerance where it actually has to
 * hold: the functions that pull a key out of storage.
 */

import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/key-form-contracts.json';
import { normalizeKeyToApi } from './keyConvert';
import { withModeOf } from './keyMode';
import { resolveItemKey } from '@/types/setlist';
import { decodeFromSetlistItem, decodeFromSharedSong } from '@/types/chartRendition';
import { decodeAspectMap, ASPECTS, preferredKeyWriteValue } from '@/services/perSongPrefsLogic';
import { resolveRouteParams } from '@/routes/songRouteLogic';
import type { SetlistItem } from '@/types/setlist';

describe('key-form contract fixture', () => {
  it('declares API form as canonical', () => {
    expect(contract.canonicalForm).toBe('api');
  });

  it('covers both modes', () => {
    expect(new Set(contract.cases.map((c) => c.mode))).toEqual(new Set(['major', 'minor']));
  });

  it('has a unique canonical value per case', () => {
    const canonicals = contract.cases.map((c) => c.canonical);
    expect(new Set(canonicals).size).toBe(canonicals.length);
  });
});

describe('normalizeKeyToApi — every spelling reaches the canonical form', () => {
  // One assertion per case rather than per input: 34 cases x ~7 spellings is
  // ~240 expect() calls, and a collected failure list names every offender.
  it.each(contract.cases.map((c) => [c.canonical, c] as const))(
    '%s',
    (canonical, testCase) => {
      const violations = testCase.inputs
        .map((raw) => ({ raw, got: normalizeKeyToApi(raw) }))
        .filter(({ got }) => got !== canonical);
      expect(violations).toEqual([]);
    },
  );

  it('handles unknown and empty input without producing garbage', () => {
    const violations = contract.passthrough
      .map((c) => ({ input: c.input, want: c.canonical, got: normalizeKeyToApi(c.input) }))
      .filter(({ want, got }) => want !== got);
    expect(violations).toEqual([]);
  });

  it('is idempotent on canonical values', () => {
    const violations = contract.idempotent.inputs
      .map((k) => ({ k, got: normalizeKeyToApi(normalizeKeyToApi(k)) }))
      .filter(({ k, got }) => got !== k);
    expect(violations).toEqual([]);
  });
});

// --- Read boundaries -------------------------------------------------------
// A representative spelling of each form, exercised through the real readers.

const FORMS = [
  { label: 'API form', stored: 'efm', canonical: 'efm' },
  { label: 'chart form', stored: 'Ebm', canonical: 'efm' },
  { label: 'word form', stored: 'Eb minor', canonical: 'efm' },
  { label: 'major chart form', stored: 'Bb', canonical: 'bf' },
  { label: 'padded Unicode form', stored: ' E♭ ', canonical: 'ef' },
];

describe('read boundaries accept every stored form', () => {
  it.each(FORMS)('setlist item rendition.concertKey — $label', ({ stored, canonical }) => {
    const item = { songTitle: 'Sunny', rendition: { concertKey: stored } } as unknown as SetlistItem;
    expect(resolveItemKey(item)).toBe(canonical);
  });

  it.each(FORMS)('setlist item legacy params.whatKey — $label', ({ stored, canonical }) => {
    const item = { songTitle: 'Sunny', params: { whatKey: stored } } as unknown as SetlistItem;
    expect(resolveItemKey(item)).toBe(canonical);
  });

  it.each(FORMS)('setlist item legacy flat concertKey — $label', ({ stored, canonical }) => {
    const item = { songTitle: 'Sunny', concertKey: stored } as unknown as SetlistItem;
    expect(resolveItemKey(item)).toBe(canonical);
  });

  it.each(FORMS)('ChartRendition decodeFromSetlistItem — $label', ({ stored, canonical }) => {
    expect(decodeFromSetlistItem({ songTitle: 'Sunny', concertKey: stored }).concertKey).toBe(canonical);
  });

  it.each(FORMS)('ChartRendition decodeFromSharedSong — $label', ({ stored, canonical }) => {
    expect(decodeFromSharedSong({ title: 'Sunny', concertKey: stored }).concertKey).toBe(canonical);
  });

  it.each(FORMS)('preferredKeys entry decode — $label', ({ stored, canonical }) => {
    expect(ASPECTS.preferredKey.decodeEntry(stored)).toBe(canonical);
  });

  it.each(FORMS)('preferredKeys map decode — $label', ({ stored, canonical }) => {
    expect(decodeAspectMap('preferredKey', { Sunny: stored })).toEqual({ Sunny: canonical });
  });

  it.each(FORMS)('song route ?key= hydration — $label', ({ stored, canonical }) => {
    const params = new URLSearchParams({ key: stored });
    expect(resolveRouteParams(params, 'c').key).toBe(canonical);
  });

  it.each(FORMS)('song route falls back to a tolerant default key — $label', ({ stored, canonical }) => {
    expect(resolveRouteParams(new URLSearchParams(), stored).key).toBe(canonical);
  });

  it('a corrupt preferredKeys entry is still skipped, not normalized', () => {
    expect(ASPECTS.preferredKey.decodeEntry(42)).toBeUndefined();
    expect(decodeAspectMap('preferredKey', { Sunny: 42, Fly: 'Eb' })).toEqual({ Fly: 'ef' });
  });
});

// --- Write boundaries (#275, phase 2) --------------------------------------
// A picker offers one button per pitch; the mode belongs to the song. These
// are the same cases MusicForgeTests/KeyFormContractTests.swift drives.

describe('modeCarrying fixture', () => {
  it('names the helper on both platforms', () => {
    expect(contract.modeCarrying.helper.web).toContain('keyMode.ts');
    expect(contract.modeCarrying.helper.ios).toContain('KeyMode.swift');
  });
});

describe('a picker emits its pick in the song mode', () => {
  it('every case', () => {
    const violations = contract.modeCarrying.pickerEmit
      .map((c) => ({ ...c, got: withModeOf(c.picked, c.songDefaultKey) }))
      .filter((c) => c.got !== c.emit);
    expect(violations).toEqual([]);
  });
});

describe('the preferred-key write stores the canonical form, or clears', () => {
  it('every case', () => {
    const violations = contract.modeCarrying.preferredKeyWrite
      .map((c) => ({ ...c, got: preferredKeyWriteValue(c.written, c.songDefaultKey) }))
      .filter((c) => c.got !== (c.stored ?? null));
    expect(violations).toEqual([]);
  });

  it('what it stores is itself canonical — a re-read normalizes to the same value', () => {
    const violations = contract.modeCarrying.preferredKeyWrite
      .filter((c) => c.stored != null)
      .map((c) => ({ stored: c.stored as string, got: normalizeKeyToApi(c.stored as string) }))
      .filter((c) => c.got !== c.stored);
    expect(violations).toEqual([]);
  });
});
