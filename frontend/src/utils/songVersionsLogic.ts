import copy from '@/content/songVersions.json';
import pagesCopy from '@/content/manySongsPdf.json';
import { isUploadedPdfSong, type Instrument, type SongSummary } from '@/types/catalog';
import { chartPublisher, isDriveSongId, songIdNames } from '@/types/chartRef';
import { titleGroupKey } from '@/utils/importGuessLogic';
import { writtenForDefault } from '@/utils/pdfDetailsLogic';
import { displayKeyWithMode, pdfRowKeyLabel } from '@/components/songListItemLogic';
import { searchRowKeyText } from '@/components/searchOverlayLogic';

/** A song: the charts whose titles read the same. Chart import Phase 3. */
export interface SongGroup {
  /** songGroupKey of the song's titles. */
  key: string;
  /** The song's distinct charts, in the order the input listed them. Never empty. */
  versions: readonly SongSummary[];
}

/** Who is reading: their uid, and the publisher name their account claimed (`useReaderPublisher`), null when it has none or it is not known yet. */
export interface Reader {
  uid: string | null;
  publisher: string | null;
}

export interface VersionContext extends Reader {
  instrument: Pick<Instrument, 'transposition' | 'clef'> | null;
  /** The song id the person pinned for this song, if any. */
  pinnedSongId?: string | null;
}

export type VersionKind = 'score' | 'pdf';

/** titleGroupKey(title): looseTitleKey, or the trimmed, lower-cased title when that is empty. */
export function songGroupKey(title: string): string {
  return titleGroupKey(title);
}

function sameChart(a: SongSummary, b: SongSummary): boolean {
  return (!!a.song_id && a.song_id === b.song_id) || (!!a.chart_id && a.chart_id === b.chart_id);
}

/** Rows grouped by songGroupKey, groups in order of first appearance. Two rows are one chart when they share a
 *  non-empty song_id or a non-empty chart_id: the later row stands, at the earlier row's place. */
export function groupSongs(rows: readonly SongSummary[]): SongGroup[] {
  const groups = new Map<string, SongSummary[]>();
  for (const row of rows) {
    const key = songGroupKey(row.title);
    const versions = groups.get(key);
    if (!versions) {
      groups.set(key, [row]);
      continue;
    }
    const at = versions.findIndex((v) => sameChart(v, row));
    if (at === -1) versions.push(row);
    else versions[at] = row;
  }
  return [...groups].map(([key, versions]) => ({ key, versions }));
}

/** The group, over all of `rows`, that `entry` belongs to; `{ key, versions: [entry] }` when `entry` is not in `rows`. */
export function groupOf(rows: readonly SongSummary[], entry: SongSummary): SongGroup {
  const key = songGroupKey(entry.title);
  return groupSongs(rows).find((g) => g.key === key && g.versions.some((v) => v === entry || sameChart(v, entry))) ?? { key, versions: [entry] };
}

export function versionKind(row: SongSummary): VersionKind {
  return isUploadedPdfSong(row) ? 'pdf' : 'score';
}

/**
 * Whether the reader uploaded or wrote this chart ("Yours"), or it is a
 * publisher's ("Catalog"; ruled 2026-12-01). A hosted row is the reader's when
 * its owner_id is their uid. A Drive row with no chart id is: an upload or a
 * score they saved, never sent in a bundle. A Drive row with a chart id is the
 * reader's when the id's publisher is the reader's publisher name, so a copy of
 * Eric's library (`neonscribe/...`) or a chart from another publisher's bundle
 * is the catalog's. With the publisher name not known (none claimed, not loaded
 * or failed), each kind takes its likelier reading: a PDF is the reader's (an
 * upload mints its id under their own name), a score is the catalog's (a
 * release or a bundle gives a score its id; the reader's own score has one only
 * once they exported it). So neither common case changes word on load.
 */
export function isOwnVersion(row: SongSummary, reader: Reader): boolean {
  if (!isDriveSongId(row.song_id)) return reader.uid !== null && row.owner_id === reader.uid;
  if (!row.chart_id) return true;
  if (reader.publisher === null) return isUploadedPdfSong(row);
  return chartPublisher(row.chart_id) === reader.publisher;
}

/** An uploaded PDF whose written_for (absent is 'C') is writtenForDefault(instrument). Never a score (Decision 1). */
export function writtenForReader(row: SongSummary, instrument: VersionContext['instrument']): boolean {
  return isUploadedPdfSong(row) && (row.written_for ?? 'C') === writtenForDefault(instrument);
}

/** added_at, else first_published_at, else null. */
export function versionStamp(row: SongSummary): string | null {
  return row.added_at || row.first_published_at || null;
}

/** Decision 4 without the pin: negative when `a` is preferred. */
export function compareVersions(a: SongSummary, b: SongSummary, ctx: VersionContext): number {
  const reader = Number(writtenForReader(b, ctx.instrument)) - Number(writtenForReader(a, ctx.instrument));
  if (reader !== 0) return reader;
  const kind = Number(versionKind(a) === 'pdf') - Number(versionKind(b) === 'pdf');
  if (kind !== 0) return kind;
  const own = Number(isOwnVersion(b, ctx)) - Number(isOwnVersion(a, ctx));
  if (own !== 0) return own;
  const sa = versionStamp(a);
  const sb = versionStamp(b);
  if (sa === sb) return 0;
  if (sa === null) return 1;
  if (sb === null) return -1;
  return sa < sb ? 1 : -1;
}

/**
 * The version a stored pin names, if it is among these: the one carrying that
 * song id, else, for a pin written under a plain entry id (before 2026-12-07),
 * the song of that PDF on those pages. One song group holds at most one such
 * song: a second with the same title and pages is refused (sameSongOnPages).
 */
export function pinnedVersionIn(versions: readonly SongSummary[], pinnedSongId: string | null | undefined): SongSummary | undefined {
  if (!pinnedSongId) return undefined;
  return versions.find((v) => v.song_id === pinnedSongId) ?? versions.find((v) => songIdNames(pinnedSongId, v.song_id));
}

/** The versions, preferred first: the pinned one (when present) first, then compareVersions, ties in list order. */
export function rankVersions(group: SongGroup, ctx: VersionContext): SongSummary[] {
  const ranked = [...group.versions].sort((a, b) => compareVersions(a, b, ctx));
  const pinnedRow = pinnedVersionIn(ranked, ctx.pinnedSongId);
  const pinned = pinnedRow ? ranked.indexOf(pinnedRow) : -1;
  if (pinned > 0) ranked.unshift(...ranked.splice(pinned, 1));
  return ranked;
}

export function preferredVersion(group: SongGroup, ctx: VersionContext): SongSummary {
  return rankVersions(group, ctx)[0];
}

function whoseWord(row: SongSummary, reader: Reader): string {
  return isOwnVersion(row, reader) ? copy.whose.own : copy.whose.catalog;
}

/** "Score · G Minor · Catalog", "PDF · A Minor · B♭ part · Yours", "PDF · Yours" (the chooser's line). A score's key is
 *  in the reader's pitch; a PDF's is the key on its page, for every reader. */
export function versionLine(row: SongSummary, instrument: Instrument, reader: Reader): string {
  const kind = versionKind(row);
  const key = kind === 'score' ? displayKeyWithMode(row.default_key || 'c', instrument) : pdfRowKeyLabel(row);
  return [copy.kind[kind], key, whoseWord(row, reader), pagesWord(row)].filter((p): p is string => p !== null).join(' · ');
}

/** "p. 7" or "pp. 7–12" for one song of a PDF with many songs; null for any other row. */
function pagesWord(row: SongSummary): string | null {
  const r = row.pdf_pages;
  if (!r) return null;
  const line = r.first === r.last ? pagesCopy.versionPages.one : pagesCopy.versionPages.many;
  return line.replace('{first}', String(r.first)).replace('{last}', String(r.last));
}

/** The search overlay's text for a version of a song with two or more: "Score · G · Catalog", "PDF · G · B♭ part · Yours";
 *  one song of a PDF with many songs ends with its pages, as versionLine does. */
export function searchVersionText(row: SongSummary, reader: Reader): string {
  return [copy.kind[versionKind(row)], searchRowKeyText(row), whoseWord(row, reader), pagesWord(row)]
    .filter((p): p is string => p !== null)
    .join(' · ');
}

/** "1 version", "3 versions". */
export function versionsLabel(count: number): string {
  return count === 1 ? copy.count.one : copy.count.many.replace('{count}', String(count));
}
