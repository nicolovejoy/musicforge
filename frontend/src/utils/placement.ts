// Placement engine — the Edition's octave at any key (octave-only, Phase 2a).
//
// "Placement" is Eric's authored staff octave for a (song, key). Tapping a
// preset button (e.g. "Ella Fitzgerald Key") always renders that wrapper
// verbatim — a different code path from this engine entirely (#259). THIS
// engine computes the PLAIN-KEY curve: what a plain piano-key tap resolves to.
// Only INSTRUMENT anchors — the default wrapper, Standard, and Alternate Key
// presets — sit on that curve; singer-key presets never do, because their
// octave is a vocalist's tessitura, not the instrument's staff placement. At an
// instrument anchor, Placement is verbatim (the wrapper's whatKey octave,
// stored relative to the default). At keys with no instrument anchor,
// Placement is filled by NEAREST-PITCH from the nearest instrument anchor:
// place the target key's tonic in the octave closest to that anchor's tonic.
// Because each result is computed directly from a chosen anchor (not via a
// path of steps), it is path-independent: C→D→E == C→E.
//
// This is the octave instance of the Edition + Overlay model
// (docs/edition-overlay-model.md); Placement = the Edition's octave aspect.
//
// STATUS: provisional pending Eric's review of the nearest-pitch rule (#190 /
// docs/octave-model.md). Pure + unwired in Phase 2a — safe to refine. The web and
// iOS implementations (Placement.swift) MUST stay in lockstep; shared fixtures
// live in this file's `.test.ts` and `PlacementTests.swift`.

import type { WrapperPreset } from '../types/catalog';
import { normalizeKeyToApi } from './keyConvert';

/** Pitch class (0–11) of an API key root, ignoring major/minor — the tonic only. */
const ROOT_PITCH_CLASS: Record<string, number> = {
  c: 0, cs: 1, df: 1, d: 2, ds: 3, ef: 3, e: 4, f: 5,
  fs: 6, gf: 6, g: 7, gs: 8, af: 8, a: 9, as: 10, bf: 10, b: 11,
};

/**
 * Pitch class (0–11) of a key like `ef`, `fsm`, `c`. Strips the minor `m`
 * (the tonic pitch class is the same for E and Em). Returns null for an
 * unrecognized key so callers can fail soft.
 *
 * Tolerant read (#240): also accepts chart form (`Eb`, `F#m`) and word forms,
 * because stored keys reach placement from fields both viewers write. Without
 * this the whole placement calculation silently returns octave 0.
 */
export function keyPitchClass(apiKey: string): number | null {
  if (!apiKey) return null;
  const normalized = normalizeKeyToApi(apiKey);
  const root = normalized.endsWith('m') ? normalized.slice(0, -1) : normalized;
  const pc = ROOT_PITCH_CLASS[root];
  return pc === undefined ? null : pc;
}

/** An authored octave anchor: a tonic pitch class and its Placement octave (relative to default). */
export interface OctaveAnchor {
  pitchClass: number;
  octave: number;
  /** True for the default-wrapper anchor; used only to break ties deterministically. */
  isDefault: boolean;
  /** True for an Eric-designated standard-key preset; tie-break after isDefault. */
  isStandard: boolean;
  /** True for an "Alternate Key" instrument preset. Together with isStandard it
   * marks an INSTRUMENT-register anchor (Eric's staff placement for a reader),
   * as opposed to a singer-key preset (a vocalist's tessitura). #255. */
  isAlternate: boolean;
}

/**
 * Build the anchor set from the default key (octave 0 by definition) plus every
 * INSTRUMENT preset — a Standard or Alternate Key wrapper (each at its key +
 * octave-relative-to-default). Singer-key presets (e.g. "Ella Fitzgerald Key")
 * are skipped: a preset button is a different intent from a plain-key tap (#259)
 * — the singer's wrapper renders verbatim when its own preset is tapped, but it
 * must never anchor the plain-key octave-placement curve, since its octave is a
 * vocalist's tessitura, not the instrument's staff placement. Collapses anchors
 * that share a pitch class to one, deterministically: default wins, then a
 * standard preset, then the smaller |octave|, then the lower octave. (When two
 * authored wrappers at the same key disagree on octave, that is the #170 open
 * question — we pick predictably rather than guess.)
 */
export function deriveAnchors(
  defaultKey: string,
  presets: WrapperPreset[] | undefined
): OctaveAnchor[] {
  const byPc = new Map<number, OctaveAnchor>();

  const consider = (candidate: OctaveAnchor) => {
    const existing = byPc.get(candidate.pitchClass);
    if (!existing || preferAnchor(candidate, existing)) {
      byPc.set(candidate.pitchClass, candidate);
    }
  };

  const defaultPc = keyPitchClass(defaultKey);
  if (defaultPc !== null) {
    consider({ pitchClass: defaultPc, octave: 0, isDefault: true, isStandard: true, isAlternate: false });
  }
  for (const p of presets ?? []) {
    const isStandard = p.isStandard ?? false;
    const isAlternate = p.isAlternate ?? false;
    if (!isStandard && !isAlternate) continue; // singer-key preset — not a plain-key anchor (#259)
    const pc = keyPitchClass(p.key);
    if (pc === null) continue;
    consider({
      pitchClass: pc,
      octave: p.octave ?? 0,
      isDefault: false,
      isStandard,
      isAlternate,
    });
  }
  return [...byPc.values()];
}

/** True if `a` should win the same-pitch-class slot over `b`. */
function preferAnchor(a: OctaveAnchor, b: OctaveAnchor): boolean {
  // Every anchor deriveAnchors produces is now instrument-grade (default,
  // Standard, or Alternate Key) — singer presets are excluded outright rather
  // than losing a tie-break (#259 supersedes #255's instrument-vs-singer
  // clause here, which is now dead: both candidates are always instrument
  // anchors). Remaining ties: isDefault, then isStandard, then the smaller
  // |octave|, then the lower octave.
  if (a.isDefault !== b.isDefault) return a.isDefault;
  if (a.isStandard !== b.isStandard) return a.isStandard;
  if (Math.abs(a.octave) !== Math.abs(b.octave)) return Math.abs(a.octave) < Math.abs(b.octave);
  return a.octave < b.octave;
}

/** Circular pitch-class distance (0–6). */
function pcDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 12;
  return Math.min(d, 12 - d);
}

/**
 * The Edition octave (relative to default) at `targetKey`.
 *
 * - Target key has an authored anchor → that anchor's octave, verbatim.
 * - Otherwise → nearest-pitch from the nearest anchor: pick the anchor closest in
 *   pitch class (ties broken by isDefault → isStandard → smaller |octave|), then
 *   place the target tonic in the octave nearest that anchor's reference pitch.
 *
 * Returns 0 (the default base) if the target key is unrecognized or there are no
 * anchors — i.e. exactly today's hold-constant behavior, so the engine never
 * makes things worse than the status quo when data is missing.
 */
export function placementOctave(
  targetKey: string,
  defaultKey: string,
  presets: WrapperPreset[] | undefined
): number {
  const targetPc = keyPitchClass(targetKey);
  if (targetPc === null) return 0;

  const anchors = deriveAnchors(defaultKey, presets);
  if (anchors.length === 0) return 0;

  const exact = anchors.find((a) => a.pitchClass === targetPc);
  if (exact) return exact.octave;

  let best: OctaveAnchor | null = null;
  let bestDist = Infinity;
  for (const a of anchors) {
    const dist = pcDistance(a.pitchClass, targetPc);
    if (dist < bestDist || (dist === bestDist && best && preferAnchor(a, best))) {
      best = a;
      bestDist = dist;
    }
  }
  if (!best) return 0;

  // #230: the default anchor NEVER extrapolates a downward octave. Nearest-pitch
  // wrapping only makes sense between real authored octaves (presets); wrapping a
  // key down from the single default point is a guess, and it guesses DOWN — a
  // key more than a tritone above the default (G/Ab/A/Bb/B over C, ~5 of 11 keys)
  // wrapped to −1, so a plain key change from the standard key kept landing on −1.
  // When the nearest authored anchor is the default, hold at its octave (0). This
  // matches feedback_octave_bias (bias UP — below-staff ledger lines read worse
  // than above) and the #219 lesson (don't auto-guess/persist octaves). Only a
  // non-default preset anchor drives nearest-pitch, interpolating between the real
  // octaves Eric authored.
  if (best.isDefault) return 0;

  // Place the target tonic in the octave nearest the chosen anchor's reference.
  // (Math.round ties toward +Infinity, so an exact tritone resolves toward 0.)
  const anchorRef = best.pitchClass + 12 * best.octave;
  const octave = Math.round((anchorRef - targetPc) / 12);
  return octave === 0 ? 0 : octave; // normalize -0 → 0
}

/**
 * The new absolute octave when transposing prevKey → newKey, preserving the
 * user's Offset (their nudge from Placement). This is the Edition + Overlay
 * grammar in one line: rendered octave = Placement(key) + Offset, and Offset is
 * derived as `prevOctave − Placement(prevKey)` rather than stored — so nothing
 * about the persisted field changes.
 *
 * At an anchor the Offset is exactly the user's deliberate nudge; at a
 * non-anchor key it's their nudge relative to the nearest-pitch placement. When
 * the caller has Placement disabled it should not call this (or both
 * placementOctave terms collapse to 0 and the result is `prevOctave` — today's
 * hold-constant behavior).
 */
export function transposeOctave(
  prevKey: string,
  newKey: string,
  prevOctave: number,
  defaultKey: string,
  presets: WrapperPreset[] | undefined
): number {
  const offset = prevOctave - placementOctave(prevKey, defaultKey, presets);
  return placementOctave(newKey, defaultKey, presets) + offset;
}
