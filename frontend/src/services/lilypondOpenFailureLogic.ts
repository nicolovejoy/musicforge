// How a failed open of a person's own LilyPond chart is told to them.
//
// Off the render switch the Core goes to the server's ly_source render route,
// which answers 403 for an account it does not draw for yet. That is not a
// fault of the chart or of the person, so it reads as a plain notice. Every
// other failure (a 422 compile error, a Drive read, the network) keeps the
// danger toast with its own message.
//
// On the switch renderChart has already turned the route's 403 into
// CHART_UNAVAILABLE_HERE, a plain Error with no status, so it stays a danger
// toast here.
import { OWN_LILYPOND_NOT_AVAILABLE_YET } from './renderChartCopy';

export type LilypondOpenFailure =
  | { tone: 'notice'; text: string }
  | { tone: 'danger'; text: string };

/** api.ts's RenderLilypondHttpError, matched by shape: only the render route throws it, so a 403 from Drive never matches. */
function renderRouteStatus(error: unknown): number | undefined {
  if (!(error instanceof Error) || error.name !== 'RenderLilypondHttpError') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

export function lilypondOpenFailure(error: unknown): LilypondOpenFailure {
  if (renderRouteStatus(error) === 403) return { tone: 'notice', text: OWN_LILYPOND_NOT_AVAILABLE_YET };
  return { tone: 'danger', text: error instanceof Error ? error.message : String(error) };
}

/**
 * Tell the person about a failed draw, by tone: the one place that decides
 * which of a caller's two surfaces gets it (useSongViewer's opens, App's Spin).
 * A caller with no notice surface gets the notice wording on its danger one.
 */
export function reportLilypondOpenFailure(
  error: unknown,
  show: { notice?: (text: string) => void; danger?: (text: string) => void },
): void {
  const failure = lilypondOpenFailure(error);
  if (failure.tone === 'notice' && show.notice) show.notice(failure.text);
  else show.danger?.(failure.text);
}

/**
 * What a surface that shows its own failure line puts there (Chart Options):
 * the error unchanged, or, for the route's 403, one carrying the notice
 * wording in place of the server's text.
 */
export function lilypondFailureForDisplay(error: unknown): unknown {
  const failure = lilypondOpenFailure(error);
  return failure.tone === 'notice' ? new Error(failure.text, { cause: error }) : error;
}
