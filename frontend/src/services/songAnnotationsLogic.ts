/**
 * Song annotations — pure logic (#288).
 *
 * A song annotation is a PRIVATE, per-user free-text note about a song ("how I
 * think about this song"): capo 3, we take the head twice, Kate sings this one.
 * Every user can annotate every song, including the ~820 catalog songs nobody
 * owns — that is the whole point, and it is what the reverted shared-notes
 * slice (`docs/archive.md`, commit f401415) structurally could not do.
 *
 * Storage: one document per annotated song under
 * `users/{uid}/songAnnotations/{docId}` — NOT a map on the profile doc.
 * Rationale in docs/archive.md; the two load-bearing reasons
 * are that `firestore.rules` makes the whole `users/{uid}` document readable by
 * every signed-in account (so a map there would not be private), and that notes
 * are unbounded free text where the profile doc has a 1MB ceiling shared with
 * every other pref map.
 *
 * Keying follows the PerSongPrefs policy (#223) exactly, dual-write included:
 * songID-first with a title fallback on read, and every write touching BOTH
 * keys.
 *
 * The dual-write is not about older clients — this feature has never shipped,
 * so there are none. It is about THIS build, which does not always know a
 * song's songID. `buildMetadata` leaves `songID` undefined whenever the song
 * did not resolve against the catalog, and that is reachable: /history is
 * interactive before the catalog HTTP fetch lands, and nothing backfills the
 * songID into an already-open viewer. A canonical-only write in that state
 * creates a SECOND document for the same song under its title, which the next
 * (resolved) open cannot see — and which a delete-the-compat-key save would
 * then silently destroy. Writing both keys makes the two views of the same
 * song converge instead of diverge, which is precisely why PerSongPrefs does
 * it.
 *
 * Firestore access lives in songAnnotations.ts; this module stays importable
 * without Firebase so it is testable in isolation.
 */

import type { SongRef } from './perSongPrefsLogic';
import { storageKey, compatKey, writeKeys } from './perSongPrefsLogic';

export type { SongRef };

/**
 * Longest note stored. Not a product opinion — a guard: the annotation
 * collection is subscribed whole for offline availability (see
 * songAnnotations.ts), so an unbounded field is a way to make every cold start
 * slow. 4000 characters is far past "capo 3, watch the tag" and still ~4KB.
 */
export const MAX_ANNOTATION_LENGTH = 4000;

/**
 * Longest document ID we will build. Firestore rejects IDs over 1500 bytes
 * outright (the write throws and the note is lost), and a title anywhere near
 * this is already pathological, so clamping is strictly better than throwing.
 */
const MAX_DOC_ID_LENGTH = 1200;

export interface SongAnnotation {
  /** The note itself. Never empty — an empty note is a deleted document. */
  text: string;
  /** Denormalized for debuggability and for repair scripts; never read for resolution. */
  songID?: string | null;
  title: string;
  updatedAt?: Date | null;
}

/**
 * Firestore document IDs may not contain `/`, may not be exactly `.` or `..`,
 * and may not match `__.*__`. Song titles are user-facing text and songIDs are
 * ISO timestamps, so only the slash rule bites in practice — but a lossy
 * sanitizer would silently merge two songs' notes, so this escape is
 * reversible: `%` first (making it the escape character), then `/`, then the
 * two structural cases.
 *
 * Reversible and mechanical on purpose — the retired iOS app produced byte-identical IDs
 * for the same song, so old and new writers do not write past each other.
 */
export function encodeAnnotationDocId(key: string): string {
  let id = key.replaceAll('%', '%25').replaceAll('/', '%2F');
  if (id === '.' || id === '..') id = id.replaceAll('.', '%2E');
  if (/^__.*__$/.test(id)) id = `%5F${id.slice(1)}`;
  return id.slice(0, MAX_DOC_ID_LENGTH);
}

/** The document ID a write lands on: the songID when present, else the title. */
export function annotationDocId(ref: SongRef): string {
  return encodeAnnotationDocId(storageKey(ref));
}

/**
 * The title-keyed document ID, when it differs from the canonical one. Both a
 * read fallback and a write target — see `annotationDocIds`.
 */
export function annotationCompatDocId(ref: SongRef): string | undefined {
  const compat = compatKey(ref);
  return compat === undefined ? undefined : encodeAnnotationDocId(compat);
}

/**
 * Every document ID a write must land on and a clear must delete: the
 * canonical one, plus the title-keyed one when it differs. Mirrors
 * `perSongPrefsLogic.writeKeys` so the two stores cannot drift — a clear that
 * misses one key leaves an entry the read fallback resurrects (#223), and a
 * SET that misses one leaves a stale entry a songID-less session still reads.
 */
export function annotationDocIds(ref: SongRef): string[] {
  return writeKeys(ref).map(encodeAnnotationDocId);
}

/**
 * Resolve one song's annotation out of the loaded collection: newest wins,
 * songID-first as the tiebreak.
 *
 * Positional resolution alone (songID doc, else title doc) leaves half of the
 * divergence problem open even with dual-write. A session that has the songID
 * writes both keys, so an unresolved session reads the fresh text — but the
 * reverse does not hold: an unresolved session can only write the title key,
 * and a strictly songID-first read would then show the resolved session the
 * OLDER note and overwrite the newer one on the next save.
 *
 * Both candidates are documents THIS app writes together for the same song, so
 * comparing `updatedAt` is safe and strictly better than position. A retitle
 * cannot poison it: after a retitle the candidates are the songID doc and the
 * *current* title doc, and the orphaned old-title doc is never a candidate.
 *
 * songID-first remains the tiebreak, and the answer whenever either timestamp
 * is missing — a serverTimestamp() reads back null until the write is acked, so
 * an absent stamp means "too new to compare", not "old".
 */
export function resolveAnnotation(
  byDocId: Record<string, SongAnnotation> | null | undefined,
  ref: SongRef
): SongAnnotation | undefined {
  if (!byDocId) return undefined;
  const primary = byDocId[annotationDocId(ref)];
  const compatId = annotationCompatDocId(ref);
  const compat = compatId === undefined ? undefined : byDocId[compatId];

  if (primary === undefined) return compat;
  if (compat === undefined) return primary;

  const a = primary.updatedAt?.getTime();
  const b = compat.updatedAt?.getTime();
  if (a === undefined || b === undefined) return primary;
  return b > a ? compat : primary;
}

/** Convenience: just the text, or '' when there is no note. */
export function resolveAnnotationText(
  byDocId: Record<string, SongAnnotation> | null | undefined,
  ref: SongRef
): string {
  return resolveAnnotation(byDocId, ref)?.text ?? '';
}

/**
 * Tolerant decode of one stored document. A document missing `text`, or
 * carrying a non-string where text belongs, is skipped rather than crashing the
 * whole subscription — same discipline as the PerSongPrefs entry decoders.
 * Unknown fields pass through untouched so a field written by the retired iOS app survives a
 * read/write cycle... except `text`, which is normalized on the way in.
 */
export function decodeAnnotation(raw: unknown, docId: string): SongAnnotation | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const d = raw as Record<string, unknown>;
  const text = typeof d.text === 'string' ? d.text.trim() : '';
  if (text === '') return undefined;
  const rawUpdated = d.updatedAt as { toDate?: () => Date } | Date | undefined;
  const updatedAt =
    rawUpdated instanceof Date
      ? rawUpdated
      : typeof rawUpdated?.toDate === 'function'
        ? rawUpdated.toDate()
        : null;
  return {
    text: text.slice(0, MAX_ANNOTATION_LENGTH),
    songID: typeof d.songID === 'string' ? d.songID : null,
    // A pre-#288 document could in principle lack a title; the doc ID is the
    // best available stand-in and is only ever used for display/debugging.
    title: typeof d.title === 'string' ? d.title : docId,
    updatedAt,
  };
}

export type AnnotationInputResult =
  | { kind: 'set'; value: string }
  | { kind: 'clear' }
  | { kind: 'unchanged' };

/**
 * Interpret the textarea's contents against what is already stored.
 *
 * Trimmed, because leading/trailing whitespace from a textarea is not content
 * and would otherwise make an untouched note look changed. `unchanged` exists
 * so that opening the editor and tabbing away writes nothing at all.
 */
export function parseAnnotationInput(
  raw: string,
  current: string | null | undefined
): AnnotationInputResult {
  const v = raw.trim().slice(0, MAX_ANNOTATION_LENGTH);
  const stored = (current ?? '').trim();
  if (v === stored) return { kind: 'unchanged' };
  if (v === '') return { kind: 'clear' };
  return { kind: 'set', value: v };
}
