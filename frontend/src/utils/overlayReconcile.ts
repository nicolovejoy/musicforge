// Overlay reconcile — keep/drop a user's per-aspect overrides when the Edition
// is revised (Phase 2b, octave-first but aspect-generic).
//
// Edition + Overlay model (docs/edition-overlay-model.md): the user's Overlay is a
// set of per-aspect OVERRIDES sitting on Eric's read-only Edition. When Eric ships
// a new Edition (a book revision), each override survives iff none of its
// dependencies changed:
//
//   - KEY is a dependency of EVERY override — it's the root, so a key change
//     re-derives the whole Edition and clears the entire Overlay.
//   - Beyond key, an ABSOLUTE aspect depends on ITS OWN authored value (language
//     on the authored language, chords on the authored chords, …).
//   - OCTAVE is RELATIVE (a delta, not a selection), so it depends on KEY ONLY:
//     a re-authored octave just moves the base the nudge sits on, and the nudge
//     rides along. Only a key change clears an octave nudge. (Final decision,
//     #190 2026-06-18.)
//
// Pure + unwired in Phase 2b; Phase 2c calls it on catalog refresh / book
// projection. Ported from the retired iOS app's `OverlayReconcile.swift`.

/** The Edition values an Overlay can override. Extend as aspects are modeled. */
export interface EditionSnapshot {
  /** The song's authored (default) key — the root every override depends on. */
  key: string;
  /** Authored octave (Placement) at the override's key. */
  octave?: number;
  language?: string;
  chords?: string;
}

/** Aspects a user can override. `string` keeps unmodeled future aspects representable. */
export type AspectName = 'octave' | 'language' | 'chords' | 'key' | (string & {});

/**
 * One override in the Overlay. `value` is the user's delta/choice — opaque to
 * reconcile, which only decides keep/drop. `basis` is the snapshot of Edition
 * values this override was made against.
 */
export interface Override<V = unknown> {
  aspect: AspectName;
  value: V;
  basis: EditionSnapshot;
}

/**
 * Non-key Edition fields each aspect depends on. Key is implicit (universal) and
 * NOT listed here. An aspect absent from this map depends on key only — an
 * unmodeled future override is left alone unless the key itself changes.
 */
const ASPECT_DEPENDENCIES: Record<string, (keyof EditionSnapshot)[]> = {
  octave: [], // relative delta — rides along; only a key change clears it (#190)
  language: ['language'],
  chords: ['chords'],
  key: [],
};

/** True if `override` is stale against `fresh` (some dependency, key included, changed). */
export function isStale<V>(override: Override<V>, fresh: EditionSnapshot): boolean {
  if (fresh.key !== override.basis.key) return true; // universal root dependency
  const deps = ASPECT_DEPENDENCIES[override.aspect] ?? [];
  return deps.some((field) => fresh[field] !== override.basis[field]);
}

/** A fresh basis for a surviving override: key + the aspect's own dependency values. */
function refreshedBasis<V>(override: Override<V>, fresh: EditionSnapshot): EditionSnapshot {
  const basis: EditionSnapshot = { key: fresh.key };
  for (const field of ASPECT_DEPENDENCIES[override.aspect] ?? []) {
    if (fresh[field] !== undefined) {
      (basis[field] as EditionSnapshot[typeof field]) = fresh[field];
    }
  }
  return basis;
}

/**
 * Reconcile an Overlay against a fresh Edition. Drops every stale override and
 * returns the survivors with their basis refreshed to the new Edition. Pure.
 */
export function reconcile<V>(fresh: EditionSnapshot, overlay: Override<V>[]): Override<V>[] {
  return overlay
    .filter((ov) => !isStale(ov, fresh))
    .map((ov) => ({ ...ov, basis: refreshedBasis(ov, fresh) }));
}
