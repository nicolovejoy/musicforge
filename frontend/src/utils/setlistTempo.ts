// Effective BPM + delta state for a setlist row's tempo badge.
//
// The badge always shows the effective tempo (per-item override, else the
// catalog default); color encodes the delta against the catalog default:
//   default — no override, or override equals the catalog tempo
//   slower  — override below the catalog tempo
//   faster  — override above the catalog tempo
// The number is the primary signal; color (plus ▲/▼ at the render site) is a
// secondary cue so the state never reads as color-only.

import type { SetlistItem } from '@/types/setlist';
import { resolveItemTempoBpm } from '@/types/setlist';

export type TempoBadgeState = 'default' | 'slower' | 'faster';

export interface TempoBadge {
  /** Effective BPM: item override, else the catalog default. */
  bpm: number;
  state: TempoBadgeState;
  hasOverride: boolean;
}

/** Null when neither an override nor a catalog default exists (no badge). */
export function tempoBadge(
  item: SetlistItem,
  catalogTempoBpm: number | null | undefined,
): TempoBadge | null {
  const override = resolveItemTempoBpm(item);
  const effective = override ?? catalogTempoBpm ?? null;
  if (effective == null) return null;

  let state: TempoBadgeState = 'default';
  if (override != null && catalogTempoBpm != null) {
    if (override < catalogTempoBpm) state = 'slower';
    else if (override > catalogTempoBpm) state = 'faster';
  }
  return { bpm: effective, state, hasOverride: override != null };
}
