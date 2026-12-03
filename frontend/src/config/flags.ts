// Runtime feature flags. Keep these few and short-lived.

/**
 * Placement octave (Edition + Overlay, Phase 2c). When enabled, transposing a
 * chart adopts the Edition's nearest-pitch staff octave instead of holding the
 * octave constant. DEFAULT ON — Eric approved the nearest-pitch rule on #190
 * (2026-06-20, "Law of Least Astonishment: nearest-pitch probably makes sense").
 *
 * A `localStorage` override (`mf.placementOctave` = "1"/"0") still forces the
 * flag either way; set "0" to fall back to the old hold-constant behavior.
 */
const PLACEMENT_OCTAVE_DEFAULT = true;

export function placementOctaveEnabled(): boolean {
  try {
    const override = localStorage.getItem('mf.placementOctave');
    if (override === '1') return true;
    if (override === '0') return false;
  } catch {
    // localStorage unavailable (SSR / privacy mode) — fall through to default.
  }
  return PLACEMENT_OCTAVE_DEFAULT;
}
