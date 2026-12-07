import { describe, it, expect } from 'vitest';
import {
  shouldSkipSongRoute, resolveRouteParams, buildSongUrlSearch, resolveSongRouteDecision,
  renderReadyForRoute, versionParamFor, withVersionParam,
} from './songRouteLogic';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { SongGroup } from '@/utils/songVersionsLogic';

// ============================================================================
// shouldSkipSongRoute
// ============================================================================

describe('shouldSkipSongRoute', () => {
  it('returns proceed when no current PDF and no opened slug', () => {
    expect(shouldSkipSongRoute('blues-in-c', null, null)).toBe('proceed');
  });

  it('returns already-showing when currentTitle matches slug', () => {
    expect(shouldSkipSongRoute('blues-in-c', 'Blues in C', null)).toBe('already-showing');
  });

  it('returns already-opened when openedSlug matches', () => {
    expect(shouldSkipSongRoute('blues-in-c', null, 'blues-in-c')).toBe('already-opened');
  });

  it('prefers already-showing over already-opened', () => {
    expect(shouldSkipSongRoute('blues-in-c', 'Blues in C', 'blues-in-c')).toBe('already-showing');
  });

  it('returns proceed when currentTitle is a different song', () => {
    expect(shouldSkipSongRoute('autumn-leaves', 'Blues in C', null)).toBe('proceed');
  });

  it('returns proceed when openedSlug is a different song', () => {
    expect(shouldSkipSongRoute('autumn-leaves', null, 'blues-in-c')).toBe('proceed');
  });

  it('handles undefined currentTitle', () => {
    expect(shouldSkipSongRoute('blues-in-c', undefined, null)).toBe('proceed');
  });
});

// ============================================================================
// renderReadyForRoute (#970)
// ============================================================================

describe('renderReadyForRoute', () => {
  it('is not ready while the switch is unknown, whatever else is true', () => {
    expect(renderReadyForRoute({ switchKnown: false, switchOn: false, rendererInstalled: false })).toBe(false);
    expect(renderReadyForRoute({ switchKnown: false, switchOn: true, rendererInstalled: true })).toBe(false);
  });

  it('is ready at once when the switch is known and off', () => {
    expect(renderReadyForRoute({ switchKnown: true, switchOn: false, rendererInstalled: false })).toBe(true);
  });

  it('is not ready when the switch is on and the renderer is not yet installed', () => {
    expect(renderReadyForRoute({ switchKnown: true, switchOn: true, rendererInstalled: false })).toBe(false);
  });

  it('is ready when the switch is on and the renderer is installed', () => {
    expect(renderReadyForRoute({ switchKnown: true, switchOn: true, rendererInstalled: true })).toBe(true);
  });
});

// ============================================================================
// resolveRouteParams
// ============================================================================

describe('resolveRouteParams', () => {
  it('uses search params key when present', () => {
    const params = new URLSearchParams('key=bf');
    expect(resolveRouteParams(params, 'c')).toEqual({ key: 'bf', octave: 0 });
  });

  it('falls back to defaultKey when no key param', () => {
    const params = new URLSearchParams('');
    expect(resolveRouteParams(params, 'g')).toEqual({ key: 'g', octave: 0 });
  });

  it('parses octave param', () => {
    const params = new URLSearchParams('octave=1');
    expect(resolveRouteParams(params, 'c')).toEqual({ key: 'c', octave: 1 });
  });

  it('handles negative octave', () => {
    const params = new URLSearchParams('octave=-1');
    expect(resolveRouteParams(params, 'c')).toEqual({ key: 'c', octave: -1 });
  });

  it('defaults octave to 0 when not present', () => {
    const params = new URLSearchParams('key=d');
    expect(resolveRouteParams(params, 'c')).toEqual({ key: 'd', octave: 0 });
  });

  it('defaults octave to NaN for non-numeric', () => {
    const params = new URLSearchParams('octave=abc');
    const result = resolveRouteParams(params, 'c');
    expect(result.key).toBe('c');
    expect(Number.isNaN(result.octave)).toBe(true);
  });

  it('handles both key and octave', () => {
    const params = new URLSearchParams('key=ef&octave=2');
    expect(resolveRouteParams(params, 'c')).toEqual({ key: 'ef', octave: 2 });
  });

  // URL primitive expansion (2026-05-09)
  it('parses ?lyrics=', () => {
    const params = new URLSearchParams('lyrics=es');
    const r = resolveRouteParams(params, 'c');
    expect(r.lyricsLanguage).toBe('es');
  });

  it('treats empty ?lyrics= as absent', () => {
    const params = new URLSearchParams('lyrics=');
    expect(resolveRouteParams(params, 'c').lyricsLanguage).toBeUndefined();
  });

  it('parses ?tempo= as positive integer', () => {
    const params = new URLSearchParams('tempo=120');
    expect(resolveRouteParams(params, 'c').tempoBpm).toBe(120);
  });

  it('drops zero/negative ?tempo=', () => {
    expect(resolveRouteParams(new URLSearchParams('tempo=0'), 'c').tempoBpm).toBeUndefined();
    expect(resolveRouteParams(new URLSearchParams('tempo=-30'), 'c').tempoBpm).toBeUndefined();
  });

  it('drops non-numeric ?tempo=', () => {
    expect(resolveRouteParams(new URLSearchParams('tempo=fast'), 'c').tempoBpm).toBeUndefined();
  });

  it('parses ?ts=', () => {
    const params = new URLSearchParams('ts=4/4');
    expect(resolveRouteParams(params, 'c').timeSignature).toBe('4/4');
  });

  it('parses all five primitives together', () => {
    const params = new URLSearchParams('key=bf&octave=1&lyrics=es&tempo=120&ts=4/4');
    expect(resolveRouteParams(params, 'c')).toEqual({
      key: 'bf',
      octave: 1,
      lyricsLanguage: 'es',
      tempoBpm: 120,
      timeSignature: '4/4',
    });
  });

  it('does NOT parse ?clef= (clef is PersonalPresentation, not URL primitive)', () => {
    const params = new URLSearchParams('clef=alto');
    const r = resolveRouteParams(params, 'c') as unknown as Record<string, unknown>;
    expect(r.clef).toBeUndefined();
  });
});

// ============================================================================
// buildSongUrlSearch
// ============================================================================

describe('buildSongUrlSearch', () => {
  it('returns empty string when no field differs from default', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c' })).toBe('');
  });

  it('emits ?key= when concertKey differs from defaultKey', () => {
    expect(buildSongUrlSearch({ concertKey: 'bf', defaultKey: 'c' })).toBe('?key=bf');
  });

  it('omits key when concertKey === defaultKey', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', octave: 1 })).toBe('?octave=1');
  });

  it('emits octave only when non-zero', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', octave: 0 })).toBe('');
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', octave: -1 })).toBe('?octave=-1');
  });

  it('emits ?lyrics= when set', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', lyricsLanguage: 'es' })).toBe('?lyrics=es');
  });

  it('emits ?tempo= when set, omits when undefined', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', tempoBpm: 120 })).toBe('?tempo=120');
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c' })).toBe('');
  });

  // R-1e: skip-emit when tempo/ts equal the catalog default. Lets the URL
  // builder read rendition.tempoBpm directly (always set when catalog has a
  // tempo) without polluting URLs with default values.
  it('omits ?tempo= when tempoBpm equals defaultTempoBpm', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', tempoBpm: 96, defaultTempoBpm: 96 })).toBe('');
  });

  it('emits ?tempo= when tempoBpm differs from defaultTempoBpm', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', tempoBpm: 130, defaultTempoBpm: 96 })).toBe('?tempo=130');
  });

  it('emits ?tempo= when defaultTempoBpm is absent (no skip baseline)', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', tempoBpm: 120 })).toBe('?tempo=120');
  });

  it('omits ?ts= when timeSignature equals defaultTimeSignature', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', timeSignature: '4/4', defaultTimeSignature: '4/4' })).toBe('');
  });

  it('emits ?ts= when timeSignature differs from defaultTimeSignature', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', timeSignature: '3/4', defaultTimeSignature: '4/4' })).toBe('?ts=3%2F4');
  });

  it('emits ?ts= and url-encodes the slash', () => {
    expect(buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', timeSignature: '4/4' })).toBe('?ts=4%2F4');
  });

  it('emits all five in canonical order: key, octave, lyrics, tempo, ts', () => {
    const out = buildSongUrlSearch({
      concertKey: 'bf',
      defaultKey: 'c',
      octave: 1,
      lyricsLanguage: 'es',
      tempoBpm: 120,
      timeSignature: '4/4',
    });
    expect(out).toBe('?key=bf&octave=1&lyrics=es&tempo=120&ts=4%2F4');
  });

  it('round-trips with resolveRouteParams', () => {
    const search = buildSongUrlSearch({
      concertKey: 'bf',
      defaultKey: 'c',
      octave: -1,
      lyricsLanguage: 'pt',
      tempoBpm: 96,
      timeSignature: '3/4',
    });
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const resolved = resolveRouteParams(params, 'c');
    expect(resolved).toEqual({
      key: 'bf',
      octave: -1,
      lyricsLanguage: 'pt',
      tempoBpm: 96,
      timeSignature: '3/4',
    });
  });

  it('does NOT emit clef even when called with extra fields (type-level guarantee)', () => {
    // The function signature doesn't accept clef at all; this is a smoke test
    // that no one accidentally adds clef encoding without going through the
    // full PersonalPresentation review.
    const out = buildSongUrlSearch({ concertKey: 'c', defaultKey: 'c', tempoBpm: 100 });
    expect(out).not.toContain('clef');
  });
});

// ============================================================================
// resolveSongRouteDecision (#293)
// ============================================================================

describe('resolveSongRouteDecision', () => {
  const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

  const lushLife: SongSummary = {
    title: 'Lush Life',
    default_key: 'af',
    format: 'standard',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: true,
  };

  const emptyCatalog: SongSummary[] = [];
  const catalog: SongSummary[] = [lushLife];

  it('waits when catalog has not loaded yet (length 0)', () => {
    const decision = resolveSongRouteDecision({
      slug: 'lush-life', instrument: piano, catalog: emptyCatalog,
      currentTitle: null, handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'wait' });
  });

  it('waits when instrument is not resolved yet', () => {
    const decision = resolveSongRouteDecision({
      slug: 'lush-life', instrument: null, catalog,
      currentTitle: null, handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'wait' });
  });

  it('waits when slug is undefined', () => {
    const decision = resolveSongRouteDecision({
      slug: undefined, instrument: piano, catalog,
      currentTitle: null, handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'wait' });
  });

  it('resolves to open once catalog and instrument are both ready and the slug matches', () => {
    const decision = resolveSongRouteDecision({
      slug: 'lush-life', instrument: piano, catalog,
      currentTitle: null, handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'open', song: lushLife });
  });

  it('reports not-found once catalog is loaded but has no matching song — never before', () => {
    const decision = resolveSongRouteDecision({
      slug: 'not-a-real-song', instrument: piano, catalog,
      currentTitle: null, handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'not-found' });
  });

  it('never reports not-found while the catalog is still empty, even for a bogus slug', () => {
    const decision = resolveSongRouteDecision({
      slug: 'not-a-real-song', instrument: piano, catalog: emptyCatalog,
      currentTitle: null, handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'wait' });
  });

  // The #293 regression: a slug already handled (as a failure) must come
  // back 'skip', not 'not-found' again, no matter how many times this is
  // called with the same slug — this is what makes repeated effect re-runs
  // (from unstable parent callback props) idempotent instead of a log flood.
  it('skips re-processing a slug already marked handled after a not-found outcome', () => {
    const decision = resolveSongRouteDecision({
      slug: 'not-a-real-song', instrument: piano, catalog,
      currentTitle: null, handledSlug: 'not-a-real-song',
    });
    expect(decision).toEqual({ kind: 'skip' });
  });

  it('skips re-processing a slug already marked handled after a successful open', () => {
    const decision = resolveSongRouteDecision({
      slug: 'lush-life', instrument: piano, catalog,
      currentTitle: null, handledSlug: 'lush-life',
    });
    expect(decision).toEqual({ kind: 'skip' });
  });

  it('skips when the slug is already the showing PDF', () => {
    const decision = resolveSongRouteDecision({
      slug: 'lush-life', instrument: piano, catalog,
      currentTitle: 'Lush Life', handledSlug: null,
    });
    expect(decision).toEqual({ kind: 'skip' });
  });

  it('proceeds to resolve a different slug even when another one was already handled', () => {
    const decision = resolveSongRouteDecision({
      slug: 'lush-life', instrument: piano, catalog,
      currentTitle: null, handledSlug: 'not-a-real-song',
    });
    expect(decision).toEqual({ kind: 'open', song: lushLife });
  });

  // #970: a direct link must not open a chart before the render switch has
  // settled and the on-device renderer is installed, or the request goes to
  // the server (and fails offline).
  describe('renderReady (render switch pending)', () => {
    it('waits for a slug the catalog holds while the renderer is not ready', () => {
      const decision = resolveSongRouteDecision({
        slug: 'lush-life', instrument: piano, catalog,
        currentTitle: null, handledSlug: null, renderReady: false,
      });
      expect(decision).toEqual({ kind: 'wait' });
    });

    it('still skips a chart that is already showing', () => {
      const decision = resolveSongRouteDecision({
        slug: 'lush-life', instrument: piano, catalog,
        currentTitle: 'Lush Life', handledSlug: null, renderReady: false,
      });
      expect(decision).toEqual({ kind: 'skip' });
    });

    it('still skips a slug already handled', () => {
      const decision = resolveSongRouteDecision({
        slug: 'lush-life', instrument: piano, catalog,
        currentTitle: null, handledSlug: 'lush-life', renderReady: false,
      });
      expect(decision).toEqual({ kind: 'skip' });
    });

    it('waits rather than reporting not-found while the renderer is not ready', () => {
      const decision = resolveSongRouteDecision({
        slug: 'not-a-real-song', instrument: piano, catalog,
        currentTitle: null, handledSlug: null, renderReady: false,
      });
      expect(decision).toEqual({ kind: 'wait' });
    });

    it('opens when renderReady is true', () => {
      const decision = resolveSongRouteDecision({
        slug: 'lush-life', instrument: piano, catalog,
        currentTitle: null, handledSlug: null, renderReady: true,
      });
      expect(decision).toEqual({ kind: 'open', song: lushLife });
    });

    it('behaves as before when renderReady is omitted', () => {
      const decision = resolveSongRouteDecision({
        slug: 'lush-life', instrument: piano, catalog,
        currentTitle: null, handledSlug: null,
      });
      expect(decision).toEqual({ kind: 'open', song: lushLife });
    });
  });

  // A hard refresh on a Drive-held chart: the hosted catalog lands before the
  // Drive list, so the slug is missing from the first non-empty catalog. That
  // is not "not found" until the shelf has been listed (or cannot be).
  describe('shelfReady (Drive list pending)', () => {
    it('waits, not not-found, when the slug is missing and the shelf is not ready', () => {
      const decision = resolveSongRouteDecision({
        slug: 'smoke-723', instrument: piano, catalog,
        currentTitle: null, handledSlug: null, shelfReady: false,
      });
      expect(decision).toEqual({ kind: 'wait' });
    });

    it('opens a hosted chart without waiting for the shelf', () => {
      const decision = resolveSongRouteDecision({
        slug: 'lush-life', instrument: piano, catalog,
        currentTitle: null, handledSlug: null, shelfReady: false,
      });
      expect(decision).toEqual({ kind: 'open', song: lushLife });
    });

    it('reports not-found once the shelf is ready and the slug is still missing', () => {
      const decision = resolveSongRouteDecision({
        slug: 'smoke-723', instrument: piano, catalog,
        currentTitle: null, handledSlug: null, shelfReady: true,
      });
      expect(decision).toEqual({ kind: 'not-found' });
    });

    it('opens the Drive chart once the list has merged in', () => {
      const smoke723: SongSummary = {
        ...lushLife, title: 'Smoke 723', default_key: 'c', format: 'barstock',
        chart_content: 'Title: Smoke 723\nKey: C\nTempo: 96\nTime: 3/4\n\n| C | Am | F | G |',
      };
      const decision = resolveSongRouteDecision({
        slug: 'smoke-723', instrument: piano, catalog: [lushLife, smoke723],
        currentTitle: null, handledSlug: null, shelfReady: true,
      });
      expect(decision).toEqual({ kind: 'open', song: smoke723 });
    });
  });
});

// ============================================================================
// Versions (chart import Phase 3, Decision 10)
// ============================================================================

describe('a song with two versions', () => {
  const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
  const row = (r: Record<string, unknown>) => r as unknown as SongSummary;
  const eric = row({ title: 'Autumn Leaves', song_id: '2024-01-01T00:00:00.000000Z', format: 'standard', default_key: 'gm' });
  const pdfC = row({ title: 'Autumn Leaves', song_id: 'drv:a', format: 'pdf-upload', pdf_file_id: 'a', default_key: 'gm', written_for: 'C' });
  const blue = row({ title: 'Blue Bossa', song_id: 'bb-1', format: 'standard', default_key: 'cm' });
  const pickPdfC = (group: SongGroup) => group.versions.find((v) => v === pdfC) ?? group.versions[0];
  const decide = (extra: Partial<Parameters<typeof resolveSongRouteDecision>[0]>) => resolveSongRouteDecision({
    slug: 'autumn-leaves', instrument: piano, catalog: [eric, pdfC],
    currentTitle: null, handledSlug: null, ...extra,
  });

  describe('resolveSongRouteDecision', () => {
    it('opens the preferred version', () => {
      expect(decide({ preferredOf: pickPdfC })).toEqual({ kind: 'open', song: pdfC });
    });

    it('opens the version the address names', () => {
      expect(decide({ preferredOf: pickPdfC, version: eric.song_id })).toEqual({ kind: 'open', song: eric });
    });

    it('opens the preferred version when the shelf does not hold the named one', () => {
      expect(decide({ preferredOf: pickPdfC, version: 'drv:zz' })).toEqual({ kind: 'open', song: pdfC });
    });

    it('waits while the shelf is loading and does not yet hold the named version', () => {
      expect(decide({ preferredOf: pickPdfC, version: 'drv:zz', shelfReady: false })).toEqual({ kind: 'wait' });
    });

    it('opens the named version at once when the shelf already holds it, loading or not', () => {
      expect(decide({ preferredOf: pickPdfC, version: eric.song_id, shelfReady: false })).toEqual({ kind: 'open', song: eric });
    });

    it('opens the first slug match without preferredOf, as before', () => {
      expect(decide({})).toEqual({ kind: 'open', song: eric });
    });

    it('an address written under the plain entry id opens that song of a PDF with many songs (ruled 2026-12-07)', () => {
      const entry = row({
        title: 'Autumn Leaves', song_id: 'drv:b#p7-12.e2', format: 'pdf-upload', pdf_file_id: 'b', default_key: 'gm',
        pdf_pages: { first: 7, last: 12 }, collection_id: 'b', collection_entry_id: 'e2',
      });
      const catalog = [eric, pdfC, entry];
      expect(decide({ catalog, preferredOf: pickPdfC, version: 'drv:b#p7-12' })).toEqual({ kind: 'open', song: entry });
      expect(decide({ catalog, preferredOf: pickPdfC, version: 'drv:b#p7-12.e2' })).toEqual({ kind: 'open', song: entry });
      // An entry that is gone is not another song on its pages: the preferred version.
      expect(decide({ catalog, preferredOf: pickPdfC, version: 'drv:b#p7-12.e9' })).toEqual({ kind: 'open', song: pdfC });
    });
  });

  describe('versionParamFor', () => {
    it('is null for a hosted preferred version', () => {
      expect(versionParamFor([eric, pdfC], eric.song_id, () => eric)).toBeNull();
    });

    it('is a Drive row\'s song id even when it is the preferred version, so a reload waits for the Drive list', () => {
      expect(versionParamFor([eric, pdfC], 'drv:a', pickPdfC)).toBe('drv:a');
    });

    it('is the song id of a version that is not the preferred one', () => {
      expect(versionParamFor([eric, pdfC], eric.song_id, pickPdfC)).toBe(eric.song_id);
    });

    it('is null for a song with one version', () => {
      expect(versionParamFor([eric, blue], eric.song_id, () => blue)).toBeNull();
    });

    it('is null for an id the shelf does not hold, or no id', () => {
      expect(versionParamFor([eric, pdfC], 'drv:zz', pickPdfC)).toBeNull();
      expect(versionParamFor([eric, pdfC], null, pickPdfC)).toBeNull();
    });

    it('is null for a sole Drive row (an own PDF alone)', () => {
      expect(versionParamFor([pdfC, blue], 'drv:a', pickPdfC)).toBeNull();
    });

    it('is a Drive row\'s song id beside a hosted row of the song, preferred or not', () => {
      expect(versionParamFor([eric, pdfC], 'drv:a', pickPdfC)).toBe('drv:a');
      expect(versionParamFor([eric, pdfC], 'drv:a', () => eric)).toBe('drv:a');
    });

    it('is null for a Drive-won row whose hosted row it replaced, by its own id or the hosted id', () => {
      const won = row({
        title: 'Autumn Leaves', song_id: 'drv:w', format: 'standard', default_key: 'gm',
        hosted_twin: { song_id: eric.song_id, title: 'Autumn Leaves' },
      });
      expect(versionParamFor([won, blue], 'drv:w', () => won)).toBeNull();
      expect(versionParamFor([won, blue], eric.song_id, () => won)).toBeNull();
    });
  });

  describe('withVersionParam', () => {
    it('starts a query when there is none', () => {
      expect(withVersionParam('', 'drv:a')).toBe('?v=drv%3Aa');
    });

    it('appends to a query', () => {
      expect(withVersionParam('?key=g', 'drv:a')).toBe('?key=g&v=drv%3Aa');
    });

    it('leaves the query alone for null', () => {
      expect(withVersionParam('?key=g', null)).toBe('?key=g');
      expect(withVersionParam('', null)).toBe('');
    });
  });
});
