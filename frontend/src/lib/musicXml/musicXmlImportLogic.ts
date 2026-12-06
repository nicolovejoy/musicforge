// The import list's view of a MusicXML file: which picked files are scores, the
// lines a score's row shows, and the BarStock text saved once the person has
// edited the row. Editing the key relabels the chart; it never transposes. Pure.

import copy from '@/content/musicXmlImport.json';
import { formatKey } from '@/types/catalog';
import { apiKeyToAscii } from '@/utils/keyConvert';
import { pageKeyChoice } from '@/utils/pdfDetailsLogic';
import type { ImportedScore, ImportNote } from './musicXmlToBarstock';

const MUSIC_XML_EXTENSION = /\.(musicxml|xml|mxl)$/i;

/** A file the import reads as MusicXML, by its extension; any other file goes the PDF way. */
export function isMusicXmlFile(name: string): boolean {
  return MUSIC_XML_EXTENSION.test(name);
}

/** The `accept` of the import file input. iOS and iPadOS map `accept` to
 * system file types and know none for `.musicxml` or `.mxl`, so the Files
 * picker greys those out (seen 2026-12-04, Safari, Chrome and the installed
 * app). There the input takes any file: the importer routes by extension and
 * refuses what it cannot read. iPadOS Safari reports `Macintosh`, so a
 * multi-touch Mac is an iPad. */
export function importAcceptAttr(userAgent: string, maxTouchPoints: number): string | undefined {
  const appleTouch = /iPad|iPhone|iPod/.test(userAgent) || (userAgent.includes('Macintosh') && maxTouchPoints > 1);
  return appleTouch ? undefined : 'application/pdf,.musicxml,.xml,.mxl';
}

/** Files that open the import list rather than the one-PDF upload dialog: two or more, or any MusicXML file. */
export function opensImportList(files: readonly Pick<File, 'name'>[]): boolean {
  return files.length >= 2 || files.some((f) => isMusicXmlFile(f.name));
}

/** The title a score row starts with before its file is read. */
export function scoreTitleOfFileName(name: string): string {
  return name.replace(MUSIC_XML_EXTENSION, '');
}

/** The read key as the row's key select holds it (a PAGE_KEY_CHOICES entry). */
export function scoreDraftKey(score: Pick<ImportedScore, 'key'>): string {
  return pageKeyChoice(score.key);
}

/** The key the chart is saved in: the read spelling while the select still shows it, else the chosen one. */
function savedKey(score: Pick<ImportedScore, 'key'>, pageKey: string): string {
  if (pageKey === '' || pageKey === scoreDraftKey(score)) return score.key;
  return apiKeyToAscii(pageKey);
}

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
const EDITED_HEADER = /^(title|author|key)\s*:/i;

/**
 * The score's BarStock text with the row's title, composer and key in its
 * header: Title, then Author (left out when the composer is empty), then Key,
 * then the other header lines as they were. The bars are not touched.
 */
export function scoreBarstockForSave(
  score: Pick<ImportedScore, 'key' | 'barstock'>,
  draft: { title: string; composer: string; pageKey: string },
): string {
  const lines = score.barstock.split('\n');
  const blank = lines.indexOf('');
  const headEnd = blank < 0 ? lines.length : blank;
  const rest = lines.slice(0, headEnd).filter((line) => !EDITED_HEADER.test(line.trim()));
  const composer = oneLine(draft.composer);
  const head = [
    `Title: ${oneLine(draft.title)}`,
    ...(composer ? [`Author: ${composer}`] : []),
    `Key: ${savedKey(score, draft.pageKey)}`,
    ...rest,
  ];
  return [...head, ...lines.slice(headEnd)].join('\n');
}

/** The most characters of a file's own text a note shows. */
const FILE_TEXT_SHOWN = 24;

/** A file's text as a note shows it: cut with an ellipsis past FILE_TEXT_SHOWN characters. */
function fileText(value: string): string {
  const chars = [...value];
  return chars.length > FILE_TEXT_SHOWN ? `${chars.slice(0, FILE_TEXT_SHOWN).join('')}…` : value;
}

/** A note's text with `{name}` filled in literally (a `$` in a value is not a replace pattern). */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

function noteLine(note: ImportNote, score: Pick<ImportedScore, 'key' | 'time'>): string {
  const t = copy.readNotes;
  switch (note.kind) {
    case 'transposedPart':
      return t.transposedPart.replace('{part}', formatKey(note.part)).replace('{key}', formatKey(score.key));
    case 'chordSimplified':
      return fill(t.chordSimplified, { bar: String(note.bar), chord: note.chord });
    case 'chordTextNotRead':
      return fill(t.chordTextNotRead, { bar: String(note.bar), chord: fileText(note.chord) });
    case 'chordNotShown':
      return fill(t.chordNotShown, { bar: String(note.bar), chord: note.chord });
    case 'inversionNotRead':
      return fill(t.inversionNotRead, { bar: String(note.bar), chord: note.chord });
    case 'timeChange':
      return t.timeChange.replace('{bar}', String(note.bar)).replace('{time}', score.time);
    case 'keyChange':
      return t.keyChange.replace('{bar}', String(note.bar)).replace('{key}', formatKey(score.key));
    case 'numeralChords':
      return t.numeralChords;
    default:
      return t[note.kind].replace('{bar}', String(note.bar));
  }
}

/** The lines under a score's row: what it becomes, that the melody is not kept, then one per reading note. */
export function scoreLines(score: Pick<ImportedScore, 'key' | 'time' | 'notes'>): string[] {
  return [copy.becomes, copy.melodyNotKept, ...score.notes.map((n) => noteLine(n, score))];
}
