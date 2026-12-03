import type { Clef, SongSummary, Transposition } from '@/types/catalog';
import type { CropBounds } from '@/types/pdf';
import type { RenderLilypondInput } from '@/utils/lilypondRender';
import { auth } from '../firebase';
import { API_BASE } from './apiBase';

// Re-exported for existing consumers; the constant itself lives in
// apiBase.ts so Firebase-free modules (usageBeacon.ts) can use it without
// pulling in ../firebase through this file. See apiBase.ts for why.
export { API_BASE };

// Per-user render params applied to every generate call (e.g. printNoteNames
// and multiMeasureChords).
// Set by UserProfileContext; NOT part of any rendition/history/setlist. These
// are a personal "always or never" presentation preference. See #140 Part C.
let personalRenderParams: Record<string, string | boolean> = {};
export function setPersonalRenderParams(p: Record<string, string | boolean>) {
  personalRenderParams = p;
}
/** The same holder, read by renderChart's on-device path so it merges exactly as generatePDF does. */
export function getPersonalRenderParams(): Record<string, string | boolean> {
  return personalRenderParams;
}

/**
 * Get headers with Firebase auth token if user is signed in.
 * Returns plain headers if not authenticated (for iOS compatibility).
 * `forceRefresh` asks Firebase for a new token instead of the one it holds.
 */
export async function getAuthHeaders(forceRefresh = false): Promise<HeadersInit> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  const user = auth.currentUser;
  if (user) {
    try {
      const token = await user.getIdToken(forceRefresh);
      headers['Authorization'] = `Bearer ${token}`;
    } catch (e) {
      console.warn('Failed to get ID token:', e);
    }
  }

  return headers;
}

import { normalizeKey } from '@/utils/normalizeKey';
import { filterParamsForSong } from '@/utils/paramGate';
import { mergeRenderParams } from '@/utils/chartLayout';
import {
  PDF_GENERATE_TIMEOUT_MS,
  shouldRetryGenerate,
  shouldRetryWithFreshToken,
  retryDelayMs,
  outcomeStatus,
  classifyOutcome,
  pdfLoadError,
  type AttemptOutcome,
  type PdfLoadSource,
} from '@/utils/pdfRetryLogic';
import { trackPdfLoadFailed, trackPdfLoadRetried } from './telemetry';
import { beginPdfLoadTiming } from '@/utils/pdfLoadTiming';
import { fetchWithTimeout, isTimeout } from './fetchWithTimeout';

// The render route compiles an uncached Core every time (no S3 cache), and
// the server answers 504 itself when LilyPond runs long; this client-side cap
// only catches a connection that never answers.
const RENDER_LILYPOND_TIMEOUT_MS = 90_000;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function fallbackMessage(outcome: AttemptOutcome): string {
  switch (outcome.kind) {
    case 'timeout':
      return 'Timed out generating PDF';
    case 'network':
      return 'Could not reach the server';
    case 'http':
      return `Failed to generate PDF (${outcome.status})`;
  }
}

export interface GenerateResponse {
  url: string;
  cached: boolean;
  generation_time_ms: number;
  crop?: CropBounds;
  octave_offset?: number;
  /** The Include set the PDF was built against (app.py sends it on every generate). */
  includeVersion?: string | null;
}

export interface CachedKeysResponse {
  default_key: string;
  cached_concert_keys: string[];
}

export interface CatalogResponse {
  songs: SongSummary[];
  total: number;
  providers?: Record<string, { id?: string; name?: string; includeVersion?: string | null } | undefined>;
}

export interface SaveToCatalogResponse {
  success: boolean;
  title: string;
}

/** A non-2xx answer from the ly_source render route: the server's message and the HTTP status (403: not allowlisted). */
export class RenderLilypondHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'RenderLilypondHttpError';
    this.status = status;
  }
}

export const api = {
  async generatePDF(
    song: string,
    concertKey: string,
    transposition: Transposition,
    clef: Clef,
    instrumentLabel?: string,
    octaveOffset?: number,
    params?: Record<string, string | boolean>,
    // Song's declared param vocabulary (SongSummary.available_params /
    // PdfMetadata.availableParams). Gates the outgoing params so a stored
    // choice that a song no longer declares can't 400 the whole request
    // (#277 param-gating fix). Undefined = not hydrated yet, fails open.
    availableParams?: string[] | null,
    // Telemetry context only — never sent to the backend. `prefetch` marks a
    // fetch nobody is waiting on, so dashboards can separate "a chart failed
    // to open" from "a background warm missed".
    telemetry?: { source?: PdfLoadSource }
  ): Promise<GenerateResponse> {
    const body: Record<string, unknown> = {
      song,
      concert_key: normalizeKey(concertKey),
      transposition,
      clef,
    };
    if (instrumentLabel) {
      body.instrument_label = instrumentLabel;
    }
    // Always send octave_offset so backend doesn't auto-calculate
    // (auto-octave conflicts with static wrapper base octaves)
    body.octave_offset = octaveOffset ?? 0;
    // Personal params merge into every render; explicit
    // rendition params win on collision. Keeps personal prefs out of the
    // rendition system while still applying them universally.
    const mergedParams = filterParamsForSong(
      mergeRenderParams(personalRenderParams, params),
      availableParams
    );
    if (mergedParams && Object.keys(mergedParams).length > 0) {
      body.params = mergedParams;
    }

    // Retry + timeout live at this chokepoint so every one of the eleven
    // generatePDF call sites gets them (and emits telemetry) without eleven
    // edits. Policy — one retry, only for network/timeout/5xx — is pure and
    // pinned in utils/pdfRetryLogic.ts.
    const source: PdfLoadSource = telemetry?.source ?? 'tap';
    const startedAt = Date.now();
    const payload = JSON.stringify(body);

    let freshToken = false;
    for (let attempt = 0; ; attempt++) {
      let outcome: AttemptOutcome;
      let errorBody: { error?: string; details?: string } | null = null;

      try {
        // Headers are rebuilt per attempt; after a 401 the token is fetched new.
        const response = await fetchWithTimeout(
          `${API_BASE}/v2/generate`,
          { method: 'POST', headers: await getAuthHeaders(freshToken), body: payload },
          PDF_GENERATE_TIMEOUT_MS,
        );
        if (response.ok) {
          const result: GenerateResponse = await response.json();
          // Success-path timing (docs/archive.md): the viewer
          // that eventually renders this URL takes the entry and emits
          // pdf_load_ok — see utils/pdfLoadTiming.ts for why it is keyed by
          // URL rather than threaded through the call sites.
          beginPdfLoadTiming(result.url, {
            title: song,
            source,
            startedAt,
            generatedAt: Date.now(),
            cached: result.cached,
            serverMs: result.generation_time_ms,
          });
          return result;
        }
        errorBody = await response.json().catch(() => null);
        outcome = { kind: 'http', status: response.status };
      } catch (err) {
        outcome = isTimeout(err) ? { kind: 'timeout' } : { kind: 'network' };
      }

      // The route needs a signed-in user: a 401 gets one attempt with a new token, at once.
      if (shouldRetryWithFreshToken(outcome, attempt, !!auth.currentUser)) {
        trackPdfLoadRetried({ title: song, status: outcomeStatus(outcome), attempt: attempt + 1 });
        freshToken = true;
        continue;
      }

      if (shouldRetryGenerate(outcome, attempt)) {
        trackPdfLoadRetried({ title: song, status: outcomeStatus(outcome), attempt: attempt + 1 });
        await sleep(retryDelayMs(attempt));
        continue;
      }

      const elapsedMs = Date.now() - startedAt;
      const status = outcomeStatus(outcome);
      trackPdfLoadFailed({
        title: song,
        stage: 'generate',
        kind: outcome.kind,
        status,
        ms: elapsedMs,
        source,
      });
      const msg = errorBody?.error || fallbackMessage(outcome);
      const details = errorBody?.details ? `\n${errorBody.details}` : '';
      throw pdfLoadError(msg + details, {
        stage: 'generate',
        kind: classifyOutcome(outcome),
        status,
        elapsedMs,
        reported: true,
      });
    }
  },

  /**
   * Compile a Drive-held LilyPond Core file (format 'lilypond', bundle
   * redesign Task 10) through POST /api/v2/render/lilypond and return the PDF
   * bytes. Diskless on the server: nothing is cached, so every key/clef/
   * octave change calls this again (the catalog path regenerates at the same
   * points). Personal params merge in exactly as generatePDF does, gated to
   * the song's vocabulary when the caller names it (a Drive row that won over
   * its hosted twin), else the always-allowed set.
   *
   * Non-2xx throws an Error carrying the server's own message — the 403
   * allowlist text, or the 422 compile failure plus its details — so the
   * viewer can show it.
   */
  async renderLilypond(input: RenderLilypondInput): Promise<Blob> {
    const body: Record<string, unknown> = {
      ly_source: input.lySource,
      concert_key: input.concertKey === null ? null : normalizeKey(input.concertKey),
      clef: input.clef,
      octave_offset: input.octaveOffset,
      instrument: input.instrument,
    };
    // #684: the catalog song's base octave, a field of its own (the route adds
    // it for treble clef); absent means 0, today's request.
    if (input.baseOctave) body.base_octave = input.baseOctave;
    const mergedParams = filterParamsForSong(mergeRenderParams(personalRenderParams, input.params), input.availableParams ?? []);
    if (mergedParams && Object.keys(mergedParams).length > 0) {
      body.params = mergedParams;
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(
        `${API_BASE}/v2/render/lilypond`,
        { method: 'POST', headers: await getAuthHeaders(), body: JSON.stringify(body) },
        RENDER_LILYPOND_TIMEOUT_MS,
      );
    } catch (err) {
      throw new Error(isTimeout(err) ? 'Timed out rendering the chart' : 'Could not reach the server');
    }
    if (response.ok) return response.blob();

    const errorBody: { error?: string; details?: string } | null = await response.json().catch(() => null);
    const msg = errorBody?.error || `Failed to render the chart (${response.status})`;
    const details = errorBody?.details ? `\n${errorBody.details}` : '';
    throw new RenderLilypondHttpError(msg + details, response.status);
  },

  async getCachedKeys(
    songTitle: string,
    transposition: Transposition,
    clef: string
  ): Promise<CachedKeysResponse> {
    const params = new URLSearchParams({
      transposition,
      clef,
    });
    const response = await fetch(
      `${API_BASE}/v2/songs/${encodeURIComponent(songTitle)}/cached?${params}`,
      { headers: await getAuthHeaders() }
    );
    if (!response.ok) {
      throw new Error('Failed to fetch cached keys');
    }
    return response.json();
  },

  /**
   * A short-lived (600 s) presigned S3 URL for Eric's library release zip.
   * Needs the signed-in user's token. Throws on any refusal (400 bad tag,
   * 404 not uploaded, 502 S3) with the status only: the URL is never logged.
   */
  async getReleaseZipUrl(tag: string, signal?: AbortSignal): Promise<string> {
    const response = await fetch(`${API_BASE}/v2/library/releases/${encodeURIComponent(tag)}/zip`, {
      headers: await getAuthHeaders(),
      signal,
    });
    if (!response.ok) throw new Error(`Release zip URL refused: ${response.status}`);
    const body: unknown = await response.json();
    const url = (body as { url?: unknown } | null)?.url;
    if (typeof url !== 'string') throw new Error('Release zip URL missing from the answer');
    return url;
  },

  async getCatalog(): Promise<CatalogResponse> {
    const response = await fetch(`${API_BASE}/v2/catalog`, {
      headers: await getAuthHeaders(),
      cache: 'no-cache',
    });
    if (!response.ok) throw new Error('Failed to fetch catalog');
    return response.json();
  },

  async saveToCatalog(
    draftId: string,
    title: string,
    content: string,
    key: string,
    overwrite?: boolean,
    tempo?: number | null,
    timeSignature?: string | null,
    createdAt?: Date,
    updatedAt?: Date,
    oldTitle?: string,
  ): Promise<SaveToCatalogResponse> {
    const response = await fetch(`${API_BASE}/v2/songwriter/save`, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify({
        draft_id: draftId,
        title,
        content,
        key,
        overwrite: overwrite || false,
        ...(tempo != null && { tempo }),
        ...(timeSignature && { time_signature: timeSignature }),
        ...(createdAt && { created_at: createdAt.toISOString() }),
        ...(updatedAt && { updated_at: updatedAt.toISOString() }),
        ...(oldTitle && oldTitle !== title && { old_title: oldTitle }),
      }),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Save failed' }));
      throw new Error(error.error || 'Failed to save to catalog');
    }
    return response.json();
  },

  async unpublishSong(title: string): Promise<{ success: boolean }> {
    const response = await fetch(`${API_BASE}/v2/songwriter/unpublish`, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify({ title }),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: 'Unpublish failed' }));
      // #947: the status travels with the error; 404 "Song not found" means
      // the song is already gone from the catalog (isGoneFromCatalog).
      throw Object.assign(new Error(err.error || 'Unpublish failed'), { status: response.status });
    }
    return response.json();
  },
};
