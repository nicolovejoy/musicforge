// Issue #68: the chart's address carries `?view=chords` so a reload keeps the chords view and a link opens it.
// Rules: (1) the parameter is the literal `view` and the value the literal `chords`, written last in the query;
// (2) every other parameter keeps its raw text and order; (3) nothing here pushes a history entry (callers replace);
// (4) a Groove Sync follower ignores the parameter; (5) a chart with no chords view drops the parameter and stays on the PDF.

export type ChordsAddressShown = 'pdf' | 'chords' | null;

export type ChordsAddressStep =
  | { kind: 'none' }
  | { kind: 'open' }
  | { kind: 'write'; search: string };

function entries(search: string): string[] {
  const body = search.startsWith('?') ? search.slice(1) : search;
  return body === '' ? [] : body.split('&');
}

function isViewEntry(entry: string): boolean {
  return entry === 'view' || entry.startsWith('view=');
}

/** True only for a `view` entry whose value is exactly `chords`. */
export function readViewParam(search: string): 'chords' | null {
  return entries(search).some((e) => e === 'view=chords') ? 'chords' : null;
}

/**
 * The query with every `view` entry dropped and, for 'chords', `view=chords` last.
 * Other entries keep their raw text and order (no URLSearchParams round trip: it re-encodes `/` and spaces).
 */
export function withViewParam(search: string, view: 'chords' | null): string {
  const kept = entries(search).filter((e) => !isViewEntry(e));
  if (view === 'chords') kept.push('view=chords');
  return kept.length === 0 ? '' : `?${kept.join('&')}`;
}

/** Which chart the viewer is showing, as far as the address is concerned. */
export function chordsAddressShown(
  viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null,
): ChordsAddressShown {
  if (!viewer) return null;
  if (viewer.kind === 'pdf') return 'pdf';
  if (viewer.kind === 'barstock' && viewer.derived && viewer.sheetReturn) return 'chords';
  return null;
}

const SONG_PATH = /^\/song\/([^/]+)\/?$/;

/**
 * The slug a `/song/:slug` pathname names, read as the route reads it: one trailing slash dropped, percent-escapes
 * decoded, lower-cased (as `songSlugOfPath` in routes/renameAddressLogic.ts). Null for any other path or a malformed escape.
 */
function songSlugOfPath(pathname: string): string | null {
  const segment = SONG_PATH.exec(pathname)?.[1];
  if (segment === undefined) return null;
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch {
    return null;
  }
}

/** What the address and the viewer should do next, given where each stands. */
export function chordsAddressStep(args: {
  pathname: string;
  search: string;
  chartSlug: string | null;
  shown: ChordsAddressShown;
  following: boolean;
  available: boolean;
  busy: boolean;
  tried: boolean;
}): ChordsAddressStep {
  const { pathname, search, chartSlug, shown, following, available, busy, tried } = args;
  if (following) return { kind: 'none' };
  if (shown === null || chartSlug === null || songSlugOfPath(pathname) !== chartSlug) return { kind: 'none' };
  const asksChords = readViewParam(search) === 'chords';
  if (shown === 'chords') {
    return asksChords ? { kind: 'none' } : { kind: 'write', search: withViewParam(search, 'chords') };
  }
  if (!asksChords) return { kind: 'none' };
  if (!tried && available) return { kind: 'open' };
  if (busy) return { kind: 'none' };
  return { kind: 'write', search: withViewParam(search, null) };
}
