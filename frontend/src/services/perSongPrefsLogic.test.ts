/**
 * PerSongPrefs wire-contract tests (Phase 1, #223/#240).
 *
 * Driven by the SAME fixture file the retired iOS tests used:
 * tests/fixtures/per-song-prefs-contract.json (PerSongPrefsContractTests.swift).
 * If a case fails here, the same scenario would corrupt or lose a preference
 * for the other reader.
 */

import { describe, it, expect } from 'vitest';
import { FieldPath } from 'firebase/firestore';
import contract from '../../../tests/fixtures/per-song-prefs-contract.json';
import {
  ASPECTS,
  SONG_KEYED_ASPECTS,
  pinnedVersionFor,
  fieldPathSegments,
  decodeAspectMap,
  chartRefFor,
  storageKey,
  compatKey,
  writeKeys,
  resolveEntry,
  decodeOctaveOffsetsMap,
  decodeChordNamesMap,
  decodeBarstockDefaults,
  chordNamesFor,
  chordNamesWriteValue,
  type AspectId,
  type PrefRef,
  type SongRef,
} from './perSongPrefsLogic';

const FIELD_TO_ASPECT: Record<string, AspectId> = Object.fromEntries(
  Object.entries(ASPECTS).map(([id, spec]) => [spec.field, id as AspectId])
) as Record<string, AspectId>;

function refFor(aspect: AspectId, title: string): PrefRef {
  return ASPECTS[aspect].scope === 'chart' ? chartRefFor({ title }) : { title };
}

describe('PerSongPrefs contract: write addressing', () => {
  it('produces exactly one flat entry per title (dotted titles stay one segment)', () => {
    for (const c of contract.addressing) {
      const aspect = c.aspect as AspectId;
      const segments = fieldPathSegments(aspect, refFor(aspect, c.title));
      expect(segments).toEqual([c.field, c.title]);
      expect(segments).toHaveLength(2);
      // The FieldPath object form must accept the dotted title as a single segment.
      expect(() => new FieldPath(...segments)).not.toThrow();
    }
  });

  it('documents the failure the object form prevents: interpolated dotted paths', () => {
    // Pre-Phase-0 web built `preferredKeys.${title}`. For "E.S.P." that yields a
    // trailing empty segment, which FieldPath rejects (updateDoc used to throw,
    // silently losing the pref); for "St. Thomas" it silently fragmented.
    const interpolated = 'preferredKeys.E.S.P.'.split('.');
    expect(() => new FieldPath(...interpolated)).toThrow();
    expect('preferredKeys.St. Thomas'.split('.')).toHaveLength(3); // fragment, not one entry
  });

});

describe('PerSongPrefs contract: keying (Phase 1 dual-write)', () => {
  for (const c of contract.keying) {
    it(c.case, () => {
      const ref: SongRef = { songID: c.songID ?? undefined, title: c.title };
      expect(storageKey(ref)).toBe(c.storageKey);
      expect(compatKey(ref) ?? null).toBe(c.compatKey);
      expect(writeKeys(ref)).toEqual(c.writeKeys);
      // A chart ref must key identically to its underlying song ref.
      expect(storageKey(chartRefFor(ref))).toBe(c.storageKey);
      expect(writeKeys(chartRefFor(ref))).toEqual(c.writeKeys);
    });
  }
});

describe('PerSongPrefs contract: resolution (songID-first, title fallback)', () => {
  for (const c of contract.resolution) {
    it(c.case, () => {
      const ref: SongRef = { songID: c.songID ?? undefined, title: c.title };
      expect(resolveEntry(c.map as Record<string, string>, ref) ?? null).toBe(c.expected);
    });
  }
});

describe('PerSongPrefs contract: tolerant decode', () => {
  for (const [field, tc] of Object.entries(contract.tolerantDecode)) {
    it(`${field}: skips exactly the corrupt entries`, () => {
      const aspect = FIELD_TO_ASPECT[field];
      expect(aspect).toBeDefined();
      const decoded = decodeAspectMap(aspect, tc.map);
      expect(decoded).toBeDefined();
      expect(Object.keys(decoded!).sort()).toEqual([...tc.kept].sort());
      for (const skipped of tc.skipped) {
        expect(decoded).not.toHaveProperty([skipped]);
      }
    });
  }

  it('a non-map value decodes to undefined, not a crash', () => {
    expect(decodeAspectMap('preferredKey', 'garbage')).toBeUndefined();
    expect(decodeAspectMap('metronome', null)).toBeUndefined();
    expect(decodeAspectMap('barstockChart', 42)).toBeUndefined();
  });
});

describe('PerSongPrefs contract: round-trip', () => {
  for (const [field, map] of Object.entries(contract.roundTrip)) {
    it(`${field}: write value -> decode is identity`, () => {
      const aspect = FIELD_TO_ASPECT[field];
      // Web writes the value as-is; decode must return it unchanged (including
      // fields web does not use itself, e.g. the retired iOS app's vSpacing).
      const decoded = decodeAspectMap(aspect, map);
      expect(decoded).toEqual(map);
    });
  }
});

describe('decodeOctaveOffsetsMap (#462)', () => {
  it('keeps numeric entries, drops a corrupt one, and is undefined for a non-object', () => {
    expect(decodeOctaveOffsetsMap({ sng_stella: 1, corrupt: 'nope', sng_allofme: -1 }))
      .toEqual({ sng_stella: 1, sng_allofme: -1 });
    expect(decodeOctaveOffsetsMap(undefined)).toBeUndefined();
  });
});

describe('chord names (#1074)', () => {
  const SONG = { songID: 'sng_sunny', title: 'Sunny' };

  it('decodes only the value numerals; anything else is skipped', () => {
    expect(decodeChordNamesMap({ sng_sunny: 'numerals', Sunny: 'numerals', a: 'letters', b: true, c: 1 }))
      .toEqual({ sng_sunny: 'numerals', Sunny: 'numerals' });
    expect(decodeChordNamesMap(undefined)).toBeUndefined();
    expect(decodeAspectMap('chordNames', { x: 'numerals', y: null })).toEqual({ x: 'numerals' });
  });

  it('reads songID-first with a title fallback; no entry is letters', () => {
    expect(chordNamesFor({ sng_sunny: 'numerals' }, SONG)).toBe('numerals');
    expect(chordNamesFor({ Sunny: 'numerals' }, SONG)).toBe('numerals');
    expect(chordNamesFor({ sng_other: 'numerals' }, SONG)).toBe('letters');
    expect(chordNamesFor(undefined, SONG)).toBe('letters');
    expect(chordNamesFor({ 'My Tune': 'numerals' }, { title: 'My Tune' })).toBe('numerals');
  });

  it('stores numerals and clears for letters', () => {
    expect(chordNamesWriteValue('numerals')).toBe('numerals');
    expect(chordNamesWriteValue('letters')).toBeNull();
  });

  it('is a song-scoped aspect on the users doc, beside the other per-song maps', () => {
    expect(ASPECTS.chordNames).toMatchObject({ field: 'barstockChordNames', scope: 'song' });
    expect(fieldPathSegments('chordNames', SONG)).toEqual(['barstockChordNames', 'sng_sunny']);
  });
});

describe('decodeBarstockDefaults: every web field counts', () => {
  it.each([
    [{ chordsViewLyrics: false }],
    [{ pageTextStep: 2 }],
    [{ barlineStyle: 'chords' }],
    [{ showBarlines: true }],
  ])('keeps %j', (raw) => {
    expect(decodeBarstockDefaults(raw)).toEqual(raw);
  });

  it.each([
    [{ barlineStyle: 'bogus' }],
    [{ chordsViewLyrics: 'no' }],
  ])('drops %j', (raw) => {
    expect(decodeBarstockDefaults(raw)).toBeUndefined();
  });
});

describe('preferredVersion aspect (chart import Phase 3)', () => {
  it('is a song-scoped map on preferredVersions, outside the per-chart reset', () => {
    expect(ASPECTS.preferredVersion).toMatchObject({ field: 'preferredVersions', scope: 'song' });
    expect(SONG_KEYED_ASPECTS).not.toContain('preferredVersion');
  });

  it('decodes only non-empty strings', () => {
    expect(decodeAspectMap('preferredVersion', { 'autumn leaves': 'drv:a', wave: '', x: 3 }))
      .toEqual({ 'autumn leaves': 'drv:a' });
  });

  it('addresses one flat entry by the group key, with no compat key', () => {
    expect(fieldPathSegments('preferredVersion', { title: 'st louis blues' })).toEqual(['preferredVersions', 'st louis blues']);
    expect(writeKeys({ title: 'st louis blues' })).toHaveLength(1);
  });

  it('pinnedVersionFor reads the pinned song id for a group key', () => {
    expect(pinnedVersionFor({ 'autumn leaves': 'drv:a' }, 'autumn leaves')).toBe('drv:a');
    expect(pinnedVersionFor({ 'autumn leaves': 'drv:a' }, 'wave')).toBeNull();
    expect(pinnedVersionFor(undefined, 'wave')).toBeNull();
    expect(pinnedVersionFor(null, 'wave')).toBeNull();
  });
});
