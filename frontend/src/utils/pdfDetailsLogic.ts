import type { Clef, Instrument, SongSummary, Transposition, WrittenFor } from '@/types/catalog';
import { normalizeKeyToApi } from './keyConvert';
import { transposeRoot, writtenKey } from './writtenKey';

export const WRITTEN_FOR_VALUES: readonly WrittenFor[] = ['C', 'Bb', 'Eb', 'bass'];

const INTERVAL: Record<Transposition, number> = { C: 0, Bb: 2, Eb: 9 };

/** The transposition and clef a "written for" value stands for. Absent means concert, treble. */
export function writtenForParts(w: WrittenFor | null | undefined): { transposition: Transposition; clef: Clef } {
  switch (w) {
    case 'Bb': return { transposition: 'Bb', clef: 'treble' };
    case 'Eb': return { transposition: 'Eb', clef: 'treble' };
    case 'bass': return { transposition: 'C', clef: 'bass' };
    default: return { transposition: 'C', clef: 'treble' };
  }
}

/** The "written for" a player's instrument starts from in the upload dialog. */
export function writtenForDefault(instrument: Pick<Instrument, 'transposition' | 'clef'> | null): WrittenFor {
  if (!instrument) return 'C';
  if (instrument.clef === 'bass') return 'bass';
  return instrument.transposition;
}

/** The 24 keys the key select offers, API form, in this order:
 *  c df d ef e f gf g af a bf b, then cm csm dm efm em fm fsm gm gsm am bfm bm. */
export const PAGE_KEY_CHOICES: readonly string[] = [
  'c', 'df', 'd', 'ef', 'e', 'f', 'gf', 'g', 'af', 'a', 'bf', 'b',
  'cm', 'csm', 'dm', 'efm', 'em', 'fm', 'fsm', 'gm', 'gsm', 'am', 'bfm', 'bm',
];

const MAJOR_RESPELL: Record<string, string> = { cs: 'df', fs: 'gf', gs: 'af', ds: 'ef', as: 'bf' };
const MINOR_RESPELL: Record<string, string> = { dfm: 'csm', gfm: 'fsm', afm: 'gsm', dsm: 'efm', asm: 'bfm' };

/** A key respelled to the choice that names it (cs→df, fs→gf, gs→af, ds→ef, as→bf; dfm→csm, gfm→fsm,
 *  afm→gsm, dsm→efm, asm→bfm); chart or word forms normalised first ('Eb'→'ef'). '' stays ''. */
export function pageKeyChoice(key: string): string {
  const norm = normalizeKeyToApi(key);
  return MAJOR_RESPELL[norm] ?? MINOR_RESPELL[norm] ?? norm;
}

/** The concert key of a key read off the page. '' for ''. */
export function concertKeyOfPageKey(pageKey: string, writtenFor: WrittenFor): string {
  const norm = normalizeKeyToApi(pageKey);
  if (!norm) return '';
  const interval = INTERVAL[writtenForParts(writtenFor).transposition];
  if (interval === 0) return norm;
  const isMinor = norm.length > 1 && norm.endsWith('m');
  const root = isMinor ? norm.slice(0, -1) : norm;
  const concert = transposeRoot(root, -interval);
  if (concert === null) return norm;
  return isMinor ? `${concert}m` : concert;
}

/** The page's key of a concert key, as a PAGE_KEY_CHOICES entry. '' for ''. */
export function pageKeyOfConcertKey(concertKey: string, writtenFor: WrittenFor): string {
  return pageKeyChoice(writtenKey(concertKey, writtenForParts(writtenFor).transposition));
}

export interface PdfDetailsDraft {
  title: string;
  composer: string;
  writtenFor: WrittenFor;
  /** '' = not set */
  pageKey: string;
}

export function draftFromRow(
  row: Pick<SongSummary, 'title' | 'composer' | 'default_key' | 'written_for'>,
): PdfDetailsDraft {
  const writtenFor: WrittenFor = row.written_for ?? 'C';
  return {
    title: row.title,
    composer: row.composer ?? '',
    writtenFor,
    pageKey: row.default_key ? pageKeyOfConcertKey(row.default_key, writtenFor) : '',
  };
}

/** What a save writes: title and composer trimmed, an empty composer or key left out, the key as concert. */
export function detailsFromDraft(d: PdfDetailsDraft): {
  title: string;
  composer?: string;
  key?: string;
  writtenFor: WrittenFor;
} {
  const composer = d.composer.trim();
  const key = concertKeyOfPageKey(d.pageKey, d.writtenFor);
  return {
    title: d.title.trim(),
    ...(composer ? { composer } : {}),
    ...(key ? { key } : {}),
    writtenFor: d.writtenFor,
  };
}

/** What an Edit details save wrote, as the dialog reports it. */
export type SavedPdfDetails = ReturnType<typeof detailsFromDraft>;

type DetailsRow = Pick<SongSummary, 'title' | 'composer' | 'default_key' | 'written_for'>;

/** The key Edit details' last save is held under: a song of a PDF with many songs by its
 *  entry (the same under either form of its song id), any other row by its song id. */
export function savedDetailsKey(row: Pick<SongSummary, 'song_id' | 'collection_id' | 'collection_entry_id'>): string {
  if (row.collection_id && row.collection_entry_id) return `${row.collection_id}/${row.collection_entry_id}`;
  return row.song_id ?? '';
}

/** True when a listed row already shows these saved details (the re-list has landed). */
export function rowShowsSavedDetails(row: DetailsRow, saved: SavedPdfDetails): boolean {
  return row.title === saved.title
    && (row.composer ?? '') === (saved.composer ?? '')
    && (row.default_key ?? '') === (saved.key ?? '')
    && (row.written_for ?? 'C') === saved.writtenFor;
}

/** The row Edit details seeds from: the last saved details laid over a row the
 *  Drive re-list has not reached yet, so a second Save cannot write the old ones back. */
export function withSavedDetails<R extends DetailsRow>(row: R, saved: SavedPdfDetails | undefined): R {
  if (!saved || rowShowsSavedDetails(row, saved)) return row;
  return { ...row, title: saved.title, composer: saved.composer ?? null, default_key: saved.key ?? '', written_for: saved.writtenFor };
}
