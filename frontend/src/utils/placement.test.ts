import { describe, it, expect } from 'vitest';
import type { WrapperPreset } from '../types/catalog';
import { keyPitchClass, deriveAnchors, placementOctave, transposeOctave } from './placement';
import placementContracts from '../../../tests/fixtures/placement-contracts.json';

// Minimal preset builder — only the fields the Placement engine reads.
function preset(key: string, octave: number, opts: Partial<WrapperPreset> = {}): WrapperPreset {
  return { key, octave, subtitle: opts.subtitle ?? `${key} preset`, ...opts };
}

describe('keyPitchClass', () => {
  it('maps natural roots', () => {
    expect(keyPitchClass('c')).toBe(0);
    expect(keyPitchClass('e')).toBe(4);
    expect(keyPitchClass('g')).toBe(7);
    expect(keyPitchClass('b')).toBe(11);
  });

  it('treats enharmonics as the same pitch class', () => {
    expect(keyPitchClass('cs')).toBe(keyPitchClass('df'));
    expect(keyPitchClass('ef')).toBe(keyPitchClass('ds'));
    expect(keyPitchClass('gf')).toBe(keyPitchClass('fs'));
    expect(keyPitchClass('bf')).toBe(10);
  });

  it('ignores the minor suffix (tonic only)', () => {
    expect(keyPitchClass('em')).toBe(keyPitchClass('e'));
    expect(keyPitchClass('fsm')).toBe(6);
  });

  it('returns null for unknown or empty', () => {
    expect(keyPitchClass('')).toBeNull();
    expect(keyPitchClass('h')).toBeNull();
    expect(keyPitchClass('xyz')).toBeNull();
  });
});

describe('deriveAnchors', () => {
  it('always includes the default at octave 0', () => {
    const anchors = deriveAnchors('c', []);
    expect(anchors).toEqual([
      { pitchClass: 0, octave: 0, isDefault: true, isStandard: true, isAlternate: false },
    ]);
  });

  it('adds one anchor per instrument preset pitch class', () => {
    const anchors = deriveAnchors('c', [
      preset('g', -1, { isAlternate: true }),
      preset('ef', 1, { isStandard: true }),
    ]);
    expect(anchors).toHaveLength(3);
    expect(anchors.find((a) => a.pitchClass === 7)?.octave).toBe(-1);
    expect(anchors.find((a) => a.pitchClass === 3)?.octave).toBe(1);
  });

  it('excludes a singer-key preset from the anchor set entirely (#259)', () => {
    // A preset button ("Ella Fitzgerald Key") is a different intent from a plain-
    // key tap: it renders verbatim on its own preset code path, but must not
    // become an anchor on the plain-key curve. Neither isStandard nor isAlternate
    // set → singer preset → skipped outright, not merely deprioritized.
    const anchors = deriveAnchors('c', [preset('g', -1, { subtitle: 'Ella Fitzgerald Key' })]);
    expect(anchors).toHaveLength(1);
    expect(anchors.find((a) => a.pitchClass === 7)).toBeUndefined();
  });

  it('default wins a pitch-class collision with an instrument preset', () => {
    // An Alternate Key preset re-stating the default key at a different octave
    // must not displace the default's octave-0 anchor.
    const anchors = deriveAnchors('c', [preset('c', 2, { isAlternate: true })]);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toMatchObject({ pitchClass: 0, octave: 0, isDefault: true });
  });

  it('standard preset wins a collision between two instrument presets', () => {
    const anchors = deriveAnchors('c', [
      preset('g', 1, { isAlternate: true }),
      preset('g', -1, { isStandard: true }),
    ]);
    expect(anchors.find((a) => a.pitchClass === 7)?.octave).toBe(-1);
  });

  it('an instrument-register preset excludes a singer preset at the same pitch class (#255/#259)', () => {
    // East of the Sun: concert C has BOTH an "Alternate Key" instrument wrapper
    // (whatKey c', octave +1 — the reader's staff placement) AND a singer wrapper
    // ("Ella Fitzgerald Key", whatKey c, octave 0 — a low vocal tessitura). #255
    // resolved this as an instrument-vs-singer tie-break; #259 supersedes that by
    // excluding the singer preset outright, so only the instrument anchor exists.
    const anchors = deriveAnchors('g', [
      preset('c', 0, { subtitle: 'Ella Fitzgerald Key' }), // singer — excluded
      preset('c', 1, { isAlternate: true, subtitle: 'Alternate Key' }), // instrument
    ]);
    expect(anchors.find((a) => a.pitchClass === 0)?.octave).toBe(1);
  });
});

describe('placementOctave', () => {
  it('returns an anchor octave verbatim at an authored key', () => {
    expect(placementOctave('c', 'c', [])).toBe(0);
    expect(placementOctave('g', 'c', [preset('g', 1, { isAlternate: true })])).toBe(1);
    expect(placementOctave('ef', 'c', [preset('ef', -1, { isAlternate: true })])).toBe(-1);
  });

  it('matches the default anchor regardless of major/minor spelling', () => {
    expect(placementOctave('e', 'em', [])).toBe(0);
  });

  describe('default anchor never extrapolates an octave (#230)', () => {
    // With no presets the default is the only anchor. It must NOT pull any key
    // off octave 0 — wrapping a key down from the single default point guesses
    // DOWN, which is exactly the "key change lands on −1" gig bug (#230). Every
    // key holds at the default's octave until Eric authors a preset anchor.
    it('keeps keys within a tritone above at octave 0', () => {
      expect(placementOctave('d', 'c', [])).toBe(0); // +2
      expect(placementOctave('e', 'c', [])).toBe(0); // +4
      expect(placementOctave('f', 'c', [])).toBe(0); // +5
    });

    it('does NOT wrap keys more than a tritone above down an octave', () => {
      // Pre-#230 these each returned −1 (nearest-pitch down from the default).
      // Bias is now UP per feedback_octave_bias: hold at 0, let the user nudge.
      expect(placementOctave('g', 'c', [])).toBe(0); // +7
      expect(placementOctave('af', 'c', [])).toBe(0); // +8
      expect(placementOctave('b', 'c', [])).toBe(0); // +11
    });

    it('holds the exact tritone at octave 0', () => {
      expect(placementOctave('fs', 'c', [])).toBe(0); // +6
    });
  });

  describe('preset anchors still drive nearest-pitch (#230 only gates the default)', () => {
    // A non-default INSTRUMENT preset is real authored data, so wrapping FROM it
    // is interpolation, not a guess — it stays active. (Singer presets never
    // reach here at all — deriveAnchors excludes them, #259.)
    it('wraps a key down toward a preset anchor an octave below', () => {
      // Default C (pc0, oct0) + a G Alternate-Key preset an octave down (pc7,
      // oct−1). A (pc9) is nearest the G preset, so it snaps into that lower
      // neighborhood.
      const presets = [preset('g', -1, { isAlternate: true })];
      expect(placementOctave('a', 'c', presets)).toBe(-1);
    });

    it('wraps a key up toward a preset anchor an octave above', () => {
      // Default C + an Eb Alternate-Key preset up an octave. D (pc2) is nearest
      // the Eb preset.
      const presets = [preset('ef', 1, { isAlternate: true })];
      expect(placementOctave('d', 'c', presets)).toBe(1);
    });
  });

  it('snaps to the nearest anchor when presets exist', () => {
    // Default C (pc0, oct0) + an Eb Alternate-Key preset up an octave (pc3,
    // oct+1). D (pc2) is closer to Eb than to C, so it adopts the Eb
    // neighborhood.
    const presets = [preset('ef', 1, { isAlternate: true })];
    expect(placementOctave('d', 'c', presets)).toBe(1);
    // Db (pc1) is equidistant-ish but closer to C → stays near C.
    expect(placementOctave('df', 'c', presets)).toBe(0);
  });

  it('is path-independent (stateless): intermediate keys never matter', () => {
    const presets = [preset('g', 1, { isAlternate: true }), preset('ef', -1, { isAlternate: true })];
    const direct = placementOctave('e', 'c', presets);
    // Calling for other keys first cannot change the answer — pure function.
    placementOctave('d', 'c', presets);
    placementOctave('af', 'c', presets);
    expect(placementOctave('e', 'c', presets)).toBe(direct);
  });

  describe('singer keys never drag placement below the instrument register (#255/#259)', () => {
    // Real catalog data. Preset octaves are relative to the default wrapper.
    // Singer presets are excluded from the anchor set entirely (#259) — they
    // never even reach deriveAnchors' pitch-class map, so they cannot be the
    // "nearest anchor" for any target key.
    it('East of the Sun: concert C adopts the Alternate-Key register, not Ella’s low C', () => {
      // default G (whatKey g). Presets: C "Alternate Key" (c', +1) + several
      // Alto-Voice singer keys including C "Ella" (c, 0, excluded). Concert C
      // must place at +1 (the authored instrument C an octave above the low
      // vocal C).
      const presets = [
        preset('bf', -1, { subtitle: 'Diana Krall Key' }),
        preset('c', 0, { subtitle: 'Ella Fitzgerald Key' }),
        preset('c', 1, { isAlternate: true, subtitle: 'Alternate Key' }),
        preset('d', 0, { subtitle: 'Dakota Staton Key' }),
        preset('df', 0, { subtitle: 'Sarah Vaughan Key' }),
        preset('ef', 0, { subtitle: 'Keely Smith Key' }),
        preset('g', 0, { isStandard: true, subtitle: 'Standard Key' }),
      ];
      expect(placementOctave('c', 'g', presets)).toBe(1);
    });

    it('I Remember You: concert B resolves to the Alternate-Key anchor, the only survivor', () => {
      // default F. Presets: G "Alternate Key" (g, 0) + Eb "Ella" singer (ef, 0,
      // excluded). Pre-#259 these were pitch-class-equidistant from B and the
      // instrument anchor won a tie-break (#255); post-#259 the singer preset
      // never becomes an anchor at all, so the Alternate-Key anchor is simply
      // the nearest survivor — same result (0, the staff), different mechanism.
      const presets = [
        preset('ef', 0, { subtitle: 'Ella Fitzgerald Key' }),
        preset('g', 0, { isAlternate: true, subtitle: 'Alternate Key' }),
      ];
      expect(placementOctave('b', 'f', presets)).toBe(0);
    });
  });

  it('fails soft to 0 on unknown target or no anchors', () => {
    expect(placementOctave('h', 'c', [])).toBe(0);
    expect(placementOctave('e', '', [])).toBe(0);
    expect(placementOctave('e', 'zzz', undefined)).toBe(0);
  });
});

describe('transposeOctave', () => {
  it('holds the octave on a plain key change from the standard key (#230)', () => {
    // No presets, no prior nudge: a key change must NOT auto-drop to −1. Placement
    // of both keys is 0 (default never extrapolates), so the octave stays 0.
    expect(transposeOctave('c', 'g', 0, 'c', [])).toBe(0);
    expect(transposeOctave('c', 'b', 0, 'c', [])).toBe(0);
  });

  it('carries the user offset across the transpose (Eric Q1: keep key→keep octave)', () => {
    // User nudged +1 at C (offset = +1 − 0). Moving to G: placement(0) + 1 = 1.
    expect(transposeOctave('c', 'g', 1, 'c', [])).toBe(1);
    // And a −1 nudge rides along too: placement(0) − 1 = -1.
    expect(transposeOctave('c', 'g', -1, 'c', [])).toBe(-1);
  });

  it('round-trips: transposing back restores the original octave', () => {
    const presets = [preset('g', 1, { isAlternate: true }), preset('ef', -1, { isAlternate: true })];
    const there = transposeOctave('c', 'e', 0, 'c', presets);
    expect(transposeOctave('e', 'c', there, 'c', presets)).toBe(0);
  });

  it('is path-independent: C→E direct equals C→D→E', () => {
    const presets = [preset('g', 1, { isAlternate: true }), preset('ef', -1, { isAlternate: true })];
    const direct = transposeOctave('c', 'e', 0, 'c', presets);
    const viaD = transposeOctave('d', 'e', transposeOctave('c', 'd', 0, 'c', presets), 'c', presets);
    expect(viaD).toBe(direct);
  });

  it('is a no-op when prev and new key match', () => {
    expect(transposeOctave('e', 'e', 2, 'c', [preset('g', 1, { isAlternate: true })])).toBe(2);
  });
});

// Contract fixtures (#259): the retired iOS app (PlacementTests.swift) and
// web drive placementOctave from the SAME cases in
// tests/fixtures/placement-contracts.json. If a case fails here, the same
// scenario would disagree between web and the old iOS app.
describe('placement contract fixtures (shared cross-platform cases)', () => {
  for (const c of placementContracts.cases) {
    it(`${c.name}: ${c.description}`, () => {
      const presets = c.presets as WrapperPreset[];
      expect(placementOctave(c.targetKey, c.defaultKey, presets)).toBe(c.expectedOctave);
    });
  }
});
