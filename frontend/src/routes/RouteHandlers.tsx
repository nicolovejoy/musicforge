import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { isDriveLilypondSong, type Instrument, type SongSummary } from '@/types/catalog';
import { resolveSongRouteDecision, resolveRouteParams } from './songRouteLogic';
import type { SongGroup } from '@/utils/songVersionsLogic';
import { groundProps } from '@/utils/theme';
import { CATALOG_ADDRESS } from '@/utils/catalogAddress';
import homeCopy from '@/content/home.json';

// /join/:code has no dedicated Route element — App.tsx captures the code
// from location.pathname directly (pendingJoinLogic.ts) so it survives
// sign-in and onboarding, then resolves it once a profile exists and falls
// through to the `*` → `/` (home) redirect. See #252.

// Route component for /song/:slug
interface SongRouteProps {
  catalog: SongSummary[];
  instrument: Instrument | null;
  /** Opens the catalog row the route resolved: the version `?v=` names, else
   *  the song's preferred version (chart import Phase 3, Decision 10). A row,
   *  not a title, since two versions of one song share a title. */
  onOpenSong: (
    song: SongSummary,
    concertKey: string,
    octaveOffset: number,
    extras?: { lyricsLanguage?: string; tempoBpm?: number; timeSignature?: string },
  ) => void;
  // A single stable setter, not two separately-wrapped zero-arg callbacks
  // (`onLoadingStart`/`onLoadingEnd`). App.tsx's `songViewer.setLoadingFromRoute`
  // is already referentially stable (useCallback over a stable dispatch), and
  // passing it straight through means this effect's dependency array only
  // changes when it's genuinely supposed to — no wrapper closure recreated on
  // every App.tsx render to falsely destabilize it. See #293.
  onLoadingChange: (loading: boolean) => void;
  /** The title of the chart on screen, in either viewer (PDF or BarStock). The
   *  route skips a slug that is already showing, so an open from Browse, Spin
   *  or a version swap, which moves the address here, is not opened twice. */
  currentTitle?: string | null;
  /** The user's Drive list has merged into `catalog`, or never will. Until
   *  then a slug the hosted catalog lacks is still loading, not missing
   *  (see resolveSongRouteDecision). Omitted: treated as ready. */
  shelfReady?: boolean;
  /** The render switch has settled and, with it on, the on-device renderer is
   *  installed. Until then a chart is not opened: the request would go to the
   *  server and fail offline (#970). Omitted: treated as ready. */
  renderReady?: boolean;
  /** The preferred version of a song, the one a tap on it opens. Omitted:
   *  the first row the slug matches, as before. */
  preferredOf?: (group: SongGroup) => SongSummary;
}

export function SongRoute({ catalog, instrument, onOpenSong, onLoadingChange, currentTitle, shelfReady, renderReady, preferredOf }: SongRouteProps) {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  // Slug this route has already finished resolving — for either outcome
  // (opened, or genuinely not-found). Checked BEFORE any side effect runs so
  // that a re-run of this effect for the same slug is always a no-op, no
  // matter what triggered the re-render. See resolveSongRouteDecision's doc
  // comment for why that matters (#293).
  const handledSlugRef = useRef<string | null>(null);
  const [notFoundSlug, setNotFoundSlug] = useState<string | null>(null);

  useEffect(() => {
    const decision = resolveSongRouteDecision({
      slug, instrument, catalog, currentTitle,
      handledSlug: handledSlugRef.current, shelfReady, renderReady,
      version: searchParams.get('v'), preferredOf,
    });

    if (decision.kind === 'wait') return;

    if (decision.kind === 'skip') {
      // Remember the slug regardless of *why* we skipped. On close, viewer
      // state clears (currentTitle → null) BEFORE navigate(-1) propagates
      // the URL change, so this effect re-runs with currentTitle=null
      // while the URL is still /song/:slug. Without this assignment,
      // handledSlugRef stays null on initial 'already-showing' skips and the
      // re-run would proceed to re-open with route defaults — producing an
      // extra default-rendition history row + back-stack push. SongRoute
      // unmounts shortly after when navigate(-1) lands; the ref dies with it.
      handledSlugRef.current = slug as string;
      return;
    }

    // Mark this slug handled BEFORE any side effect. Even with a stable
    // onLoadingChange, App.tsx re-renders for many unrelated reasons (catalog
    // listener churn, auth state, etc.), and this effect's other deps
    // (catalog, searchParams) can legitimately change identity without the
    // slug changing. Without this line first, any such re-run would redo the
    // whole not-found branch from scratch (console.error again, setState
    // again): the #293 loop (1,009 "Song not found" logs from one bad URL in
    // seconds, because the old code only recorded "handled" on success).
    handledSlugRef.current = slug as string;

    if (decision.kind === 'not-found') {
      console.error('Song not found:', slug);
      onLoadingChange(false);
      setNotFoundSlug(slug as string); // eslint-disable-line react-hooks/set-state-in-effect -- resolving a route param against the catalog is inherently post-mount; there's no render-phase signal for "the catalog just finished loading and this slug doesn't match"
      return;
    }

    setNotFoundSlug(null);
    onLoadingChange(true);
    // A Drive-held LilyPond chart's default_key is a placeholder: with no
    // ?key= it must open at the Core's own key, which useSongViewer reads
    // from the file when handed an empty key.
    const { key, octave, lyricsLanguage, tempoBpm, timeSignature } =
      resolveRouteParams(searchParams, isDriveLilypondSong(decision.song) ? '' : decision.song.default_key);
    onOpenSong(decision.song, key, octave, { lyricsLanguage, tempoBpm, timeSignature });
  }, [slug, catalog, instrument, searchParams, onOpenSong, onLoadingChange, currentTitle, shelfReady, renderReady, preferredOf]);

  if (notFoundSlug && notFoundSlug === slug) {
    return <SongNotFound slug={notFoundSlug} />;
  }
  return null;
}

function SongNotFound({ slug }: { slug: string }) {
  let display = slug;
  try {
    display = decodeURIComponent(slug);
  } catch {
    // Malformed percent-escape in the URL — fall back to the raw slug rather
    // than throwing out of a render.
  }
  // The gradient is a fixed near-black, so the tokens inside must resolve to
  // the studio set whatever the appearance: under Paper `text-ink` is dark
  // ink, dark on dark (#840, same class as #831).
  return (
    <div
      {...groundProps('studio')}
      data-testid="song-not-found"
      className="fixed inset-0 bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 flex items-center justify-center z-40"
    >
      <div className="text-center px-6">
        <p className="text-lg text-ink mb-2">Song not found</p>
        <p className="text-sm text-ink-muted mb-6">&ldquo;{display}&rdquo; isn&rsquo;t in the catalog.</p>
        <Link
          to={CATALOG_ADDRESS}
          className="inline-block px-4 py-2 bg-accent-strong hover:bg-accent-press text-on-accent rounded-none font-medium transition-colors"
        >
          {homeCopy.catalog.notFoundLink}
        </Link>
      </div>
    </div>
  );
}
