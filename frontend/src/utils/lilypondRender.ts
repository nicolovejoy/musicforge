/**
 * Pure helpers for rendering a Drive-held LilyPond chart (format 'lilypond')
 * through POST /api/v2/render/lilypond (bundle redesign 2026-10-03, Task 10).
 *
 * The render route takes the rendition the way /api/v2/generate does for a
 * catalog song, but in its own vocabulary: `instrument` instead of
 * `transposition`, and a bare `clef` (only an explicit
 * rendition `whatClef` param passes through as such — /generate reads
 * `params.whatClef or clef`, so both paths end up writing the same `whatClef`
 * line into the wrapper).
 */
import type { Instrument, SongSummary } from '@/types/catalog';
import { isDriveSongId } from '@/types/chartRef';

export interface RenderLilypondInput {
  lySource: string;
  /** Any key spelling; null = the Core file's own refrainKey. */
  concertKey: string | null;
  clef: 'treble' | 'bass';
  octaveOffset: number;
  /** 'Standard Key', or 'Bb' / 'Eb' for a transposing instrument. */
  instrument: string;
  params?: Record<string, string | boolean>;
  /**
   * #684: the catalog song's base octave (`whatkey_octave`), sent as
   * `base_octave`; the route adds it for treble clef as the catalog path
   * does. Present only when nonzero. Never part of the rendition: it is
   * looked up from the catalog at render time, not stored or shared.
   */
  baseOctave?: number;
  /**
   * The song's own param vocabulary (`allowedParamsForSong`), so the route
   * keeps its options and lyrics language. Never sent on the wire: it only
   * gates `params`. Absent or null means unknown, and only the always-allowed
   * set passes (the route 400s a name it does not know, so unknown does not
   * fail open).
   */
  availableParams?: string[] | null;
}

/** Same set as the backend's VALID_KEYS (render_lilypond.py). */
const VALID_KEYS = new Set(['c', 'cs', 'df', 'd', 'ds', 'ef', 'e', 'f', 'fs', 'gf', 'g', 'gs', 'af', 'a', 'as', 'bf', 'b']);

/** Mirrors render_lilypond.REFRAIN_KEY_RE. */
const REFRAIN_KEY_RE = /refrainKey\s*=\s*(\w{1,8})(?!\w)/;

/**
 * The Core file's own key (`refrainKey = ef`), API form — the key the route
 * renders at when sent `concert_key: null`. 'c' when the file names none or a
 * key the backend would not accept, which is the backend's own fallback.
 */
export function extractRefrainKey(lySource: string): string {
  const match = REFRAIN_KEY_RE.exec(lySource ?? '');
  const key = match?.[1];
  return key && VALID_KEYS.has(key) ? key : 'c';
}

/** The render route's accepted range for `base_octave` (app.validate_render_request). */
const BASE_OCTAVE_RANGE = 2;

/**
 * #684: the base octave of the catalog song a Drive-held LilyPond chart is a
 * copy of, found by chart id (`neonscribe/<song-id>`). Eric's static wrapper
 * sets it on its `whatKey` line, which a Core alone cannot carry; the catalog
 * serves it as `whatkey_octave`. 0 when the chart has no id, no hosted
 * catalog song shares it (a chart Eric has not published), or the value is
 * not one the route accepts — 0 is today's behaviour. On-device engraving
 * (renderChartLogic.baseOctaveFor) prefers the bundle manifest's baseOctave
 * and keeps this as its fallback. Under Drive wins the hosted row is off the
 * merged catalog; the Drive row that carries it as `hosted_twin` holds its
 * `whatkey_octave` instead, and is read when no hosted row is there. A Drive
 * row without a twin is never read as the catalog song.
 */
export function catalogBaseOctave(
  chartId: string | null | undefined,
  catalog: readonly SongSummary[],
): number {
  if (!chartId) return 0;
  const hosted = catalog.find((s) => s.chart_id === chartId && !isDriveSongId(s.song_id))
    ?? catalog.find((s) => s.chart_id === chartId && s.hosted_twin);
  return acceptedBaseOctave(hosted?.whatkey_octave);
}

/** A catalog `whatkey_octave` as the route accepts it for `base_octave`, else 0. */
export function acceptedBaseOctave(octave: number | null | undefined): number {
  return Number.isInteger(octave) && Math.abs(octave as number) <= BASE_OCTAVE_RANGE ? (octave as number) : 0;
}

/** The route's `instrument` for a player: same split /generate makes on `transposition`. */
export function renderInstrumentFor(instrument: Pick<Instrument, 'transposition'>): string {
  return instrument.transposition === 'C' ? 'Standard Key' : instrument.transposition;
}

/**
 * Build the render request for a player. `concertKey` must already be
 * resolved (no null): the viewer always knows which key it is showing.
 * `baseOctave` is `catalogBaseOctave` for the chart (#684); 0 sends none.
 */
export function lilypondRenderInput(
  lySource: string,
  rendition: { concertKey: string; octaveOffset: number; params?: Record<string, string | boolean> },
  instrument: Pick<Instrument, 'transposition' | 'clef'>,
  baseOctave = 0,
  availableParams?: string[] | null,
): RenderLilypondInput {
  const input: RenderLilypondInput = {
    lySource,
    concertKey: rendition.concertKey,
    clef: instrument.clef,
    octaveOffset: rendition.octaveOffset || 0,
    instrument: renderInstrumentFor(instrument),
  };
  const params: Record<string, string | boolean> = { ...(rendition.params ?? {}) };
  if (Object.keys(params).length > 0) input.params = params;
  if (baseOctave) input.baseOctave = baseOctave;
  if (availableParams) input.availableParams = availableParams;
  return input;
}
