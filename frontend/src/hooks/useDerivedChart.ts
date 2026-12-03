import { useEffect, useState } from 'react';
import { fetchDerivedChart } from '@/services/derivedChartService';
import {
  resolveDerivedChartLookup,
  derivedChartLookupKey,
  type DerivedChart,
  type DerivedChartLookup,
} from '@/utils/derivedChart';

/** A derived-chart read in flight or settled. `pending` distinguishes "still
 *  looking" from "this song has none" — the Groove Sync follower (#272) uses it
 *  to hold off the PDF fallback rather than flashing a sheet it's about to
 *  replace with the chart. */
export interface DerivedChartState {
  chart: DerivedChart | null;
  pending: boolean;
}

/**
 * #267 P3 — the derived BarStock chart for a resolved lookup, or null. Queried
 * lazily (only for a lookup that isn't `skip`) and cached per song by the
 * service, so browsing songs with no derived chart costs one read each and
 * nothing after.
 *
 * Keyed on the lookup's stable string key, so a caller may pass a freshly
 * built lookup object on every render without re-firing the effect.
 */
export function useDerivedChartLookup(lookup: DerivedChartLookup): DerivedChartState {
  // Settled results are stored WITH the lookup key they answered, so `pending`
  // is derived at render time rather than set by the effect. A caller acting on
  // pending (the Groove Sync follower's PDF fallback, #272) would otherwise see
  // `false` on the first render — its own effect runs in the same commit, before
  // any state the fetch effect sets can be read.
  const [settled, setSettled] = useState<{ key: string; chart: DerivedChart | null } | null>(null);
  const lookupKey = derivedChartLookupKey(lookup);

  useEffect(() => {
    let cancelled = false;
    if (lookup.kind === 'skip') return;
    fetchDerivedChart(lookup).then((result) => {
      if (!cancelled) setSettled({ key: lookupKey, chart: result });
    });
    return () => { cancelled = true; };
  }, [lookupKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const isSettled = settled?.key === lookupKey;
  return {
    chart: isSettled ? settled!.chart : null,
    pending: lookup.kind !== 'skip' && !isSettled,
  };
}

/**
 * #267 P3 — the derived BarStock chart for the LilyPond song currently open,
 * or null.
 *
 * Takes primitives rather than a song object so the effect can key on values;
 * an object prop would re-fire on every parent render.
 */
export function useDerivedChart(
  title: string | null | undefined,
  songID: string | null | undefined,
  format: string | null | undefined,
): DerivedChart | null {
  return useDerivedChartLookup(resolveDerivedChartLookup({ title, songID, format })).chart;
}
