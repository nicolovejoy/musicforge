// Per-song chart-param gating (the "Água de Beber won't open" fix, #277).
// See docs/archive.md. A client that sends a param a song does not
// declare gets the whole /api/v2/generate request 400'd — this filters the
// outgoing params down to what the song will actually accept, before the
// request goes out, so a stored-but-orphaned choice never blocks a render.

import type { AvailableOptions } from '@/types/catalog';

// Mirrors app.py's ALWAYS_ALLOWED_PARAMS. The backend already unions these
// into every song's available_params (`_load_song_metadata`, app.py:1304),
// but they're redeclared here as a defensive floor: a stale or partial
// availableParams source (e.g. an older cached catalog row) can't strip a
// universally-safe param.
export const ALWAYS_ALLOWED_PARAMS = [
  'hideLyrics',
  'multiMeasureChords',
  'noManualBreaks',
  'noManualPageBreaks',
  'noSectionBreaks',
  'printNoteNames',
  'singerPreset',
  'whatClef',
] as const;

/** The two fields a catalog row (or an adapted PdfMetadata) carries the
 *  song's param vocabulary in. Field names match the API/catalog wire
 *  shape (`SongSummary.available_params` / `available_options`) so a
 *  catalog row can be passed straight through without adapting.
 *
 *  `available_options` is `Partial` because that is what the backend sends
 *  (a choices-only song has no `toggles` key at all) — this reader is a raw-
 *  wire consumer by design and already fills both gaps below. */
export interface SongParamAvailability {
  available_params?: string[] | null;
  available_options?: Partial<AvailableOptions> | null;
}

/**
 * Computes the full allowed-param set for a song:
 *   available_params ∪ available_options.toggles ∪ keys(available_options.choices)
 *   ∪ ALWAYS_ALLOWED_PARAMS
 *
 * `available_params` alone is the RAW legacy list. The backend's generate-time
 * validation unions in the Stage-4 Customizer fields too (`_load_song_metadata`,
 * app.py:1291-1298) — 94 live catalog songs declare options ONLY through
 * `available_options` (e.g. All of Me's `alternateChords` choices), not in
 * `available_params`. Gating on `available_params` alone strips those,
 * silently reverting a user's chosen option to the song's default. Matches
 * the retired iOS twin, `ParamGate.allowedParams(for:)`.
 *
 * Returns null when the song carries neither field (metadata not hydrated
 * yet), so the caller can fail open via filterParamsForSong.
 */
export function allowedParamsForSong(
  song: SongParamAvailability | null | undefined,
): string[] | null {
  if (!song) return null;
  const { available_params, available_options } = song;
  if (available_params == null && available_options == null) return null;

  const allowed = new Set<string>(ALWAYS_ALLOWED_PARAMS);
  for (const p of available_params ?? []) allowed.add(p);
  for (const t of available_options?.toggles ?? []) allowed.add(t);
  for (const k of Object.keys(available_options?.choices ?? {})) allowed.add(k);
  return Array.from(allowed);
}

/**
 * Intersects outgoing params with the song's declared set (∪ ALWAYS_ALLOWED_PARAMS).
 *
 * Fails open when `availableParams` is null/undefined — metadata not hydrated
 * yet is not the same as the song declaring zero params, and dropping every
 * param in that case would break legitimate renders. The backend leniency leg
 * (parallel fix) covers clients that can't gate at all.
 */
export function filterParamsForSong(
  params: Record<string, string | boolean> | undefined,
  availableParams: string[] | null | undefined,
): Record<string, string | boolean> | undefined {
  if (!params) return params;
  if (availableParams == null) return params;

  const allowed = new Set<string>(availableParams);
  for (const p of ALWAYS_ALLOWED_PARAMS) allowed.add(p);

  const filtered: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if (allowed.has(key)) filtered[key] = value;
  }
  return filtered;
}
