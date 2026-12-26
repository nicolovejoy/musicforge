import type { WrittenFor } from '@/types/catalog';
import { titleSortKey } from '@/storage/catalogMergeLogic';
import { normalizeKeyToApi } from './keyConvert';
import { PAGE_KEY_CHOICES, pageKeyChoice } from './pdfDetailsLogic';

export type GuessSource =
  | 'properties'
  | 'fileName'
  | 'pageTop'
  | 'pageCredit'
  | 'pageChords'
  | 'pageKeyLine'
  | 'catalog'
  /** A MusicXML file's own title, composer or key (MusicXML import). */
  | 'scoreFile';

export interface Guessed<T> {
  value: T;
  source: GuessSource;
  /** 'pageCredit' only: the words the name followed on the page, as written ("Music by"). */
  label?: string;
  /** A page key only: the concert key it was derived from (a "Concert Key" line, or a file name key next to a B♭ or
   *  E♭ part, Decision 4). Such a key follows a corrected "written for" until the person changes the key. */
  concertKey?: string;
}

/** What the guessers found for one file. `pageKey` is a PAGE_KEY_CHOICES entry, the key as written on the page. */
export interface ImportGuess {
  title?: Guessed<string>;
  composer?: Guessed<string>;
  pageKey?: Guessed<string>;
  writtenFor?: Guessed<WrittenFor>;
}

export interface FileNameGuess {
  title: string;
  key?: string;
  writtenFor?: WrittenFor;
}

export interface PdfInfo {
  title?: string;
  author?: string;
}

const WRITTEN_FOR_WORDS: ReadonlyMap<string, WrittenFor> = new Map<string, WrittenFor>([
  ...[
    'bb', 'bb inst', 'bb instrument', 'bb instruments', 'bb tenor', 'bb tenor sax', 'bb soprano', 'bb soprano sax',
    'bb trumpet', 'bb clarinet', 'tenor', 'tenor sax', 'tenor saxophone', 'soprano sax', 'trumpet', 'clarinet',
    'flugelhorn',
  ].map((w): [string, WrittenFor] => [w, 'Bb']),
  ...[
    'eb', 'eb inst', 'eb instrument', 'eb instruments', 'eb alto', 'eb alto sax', 'eb bari', 'eb baritone', 'alto',
    'alto sax', 'alto saxophone', 'bari', 'bari sax', 'baritone sax',
  ].map((w): [string, WrittenFor] => [w, 'Eb']),
  ...['bass', 'bass clef', 'bass inst', 'trombone', 'cello', 'bassoon', 'tuba'].map((w): [string, WrittenFor] => [w, 'bass']),
  ...[
    'concert', 'concert pitch', 'c inst', 'c instrument', 'c instruments', 'c treble', 'piano', 'guitar', 'vocal',
    'voice', 'flute', 'violin',
  ].map((w): [string, WrittenFor] => [w, 'C']),
]);

/** A whole phrase that names what a part is written for ("Bb tenor", "Alto Sax", "bass clef", "Concert"), or null. */
export function parseWrittenForWords(text: string): WrittenFor | null {
  let norm = text
    .trim()
    .toLowerCase()
    .replace(/♭/g, 'b')
    .replace(/♯/g, '#')
    .replace(/\bb-flat\b/g, 'bb')
    .replace(/\be-flat\b/g, 'eb')
    .replace(/\s+/g, ' ');
  norm = norm.replace(/ (?:lead sheet|part|parts|edition|version|chart)$/, '');
  return WRITTEN_FOR_WORDS.get(norm) ?? null;
}

const KEY_WORD_RE = /^([A-G])([b♭#♯]?)(?:\s*(m|min|minor|-|maj|major))?$/;

/** A whole phrase that names a key ("G", "Gm", "F#m", "Eb major"), as a PAGE_KEY_CHOICES entry, or null. Root upper case. */
export function parseKeyWord(text: string): string | null {
  const m = KEY_WORD_RE.exec(text.trim());
  if (!m) return null;
  const accidental = m[2].replace('♭', 'b').replace('♯', '#');
  const minor = m[3] === 'm' || m[3] === 'min' || m[3] === 'minor' || m[3] === '-';
  const key = pageKeyChoice(normalizeKeyToApi(m[1] + accidental + (minor ? 'm' : '')));
  return PAGE_KEY_CHOICES.includes(key) ? key : null; // "Cb", "Fb", "E#": no key the select offers
}

const ABBREVIATION_BEFORE_DOT_RE = /(?:^|[^A-Za-z])(?:st|mr|mrs|ms|dr|mt|ft|jr|sr|no|vs)$/i;
const SINGLE_LETTER_BEFORE_DOT_RE = /(?:^|[^A-Za-z])[A-Za-z]$/;
const DASH_SEPARATOR_RE = /\s+[-–—]\s+/;
const IN_KEY_RE = /^in\s*([A-G][b♭#♯]?m?)$/i;

/** Split on runs of full stops, except one that belongs to an abbreviation, a single letter or a number. */
function splitOnDots(text: string): string[] {
  const pieces: string[] = [];
  let current = '';
  let last = 0;
  for (const m of text.matchAll(/\.+/g)) {
    const at = m.index ?? 0;
    const before = text.slice(0, at);
    const after = text[at + m[0].length] ?? '';
    const keeps =
      m[0].length === 1 &&
      (ABBREVIATION_BEFORE_DOT_RE.test(before) ||
        SINGLE_LETTER_BEFORE_DOT_RE.test(before) ||
        (/\d$/.test(before) && /^\d/.test(after)));
    if (keeps) {
      current += text.slice(last, at + 1);
    } else {
      pieces.push(current + text.slice(last, at));
      current = '';
    }
    last = at + m[0].length;
  }
  pieces.push(current + text.slice(last));
  return pieces;
}

/** The parts of a file name (extension already stripped): brackets, full stops and " - " separate them. */
function nameParts(name: string): string[] {
  const raw: string[] = [];
  let last = 0;
  for (const m of name.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g)) {
    const at = m.index ?? 0;
    raw.push(...splitOnDots(name.slice(last, at)).flatMap((p) => p.split(DASH_SEPARATOR_RE)));
    raw.push(m[1] ?? m[2] ?? '');
    last = at + m[0].length;
  }
  raw.push(...splitOnDots(name.slice(last)).flatMap((p) => p.split(DASH_SEPARATOR_RE)));
  return raw.map((p) => p.trim()).filter((p) => p !== '' && !/^\d+$/.test(p) && !/^pdf$/i.test(p));
}

const ONE_WORD_WRITTEN_FOR_RE = /^[be](?:b|♭|-flat)$/i;
/** "Am", "Em", "Gm": also words ("Here I Am"), so peeled only when three words or more are left. */
const BARE_MINOR_KEY_RE = /^[A-G]m$/;

/** Up to three times, words at the end of a title that say what the part is written for or its key. */
function peelTitle(title: string): { title: string; key?: string; writtenFor?: WrittenFor } {
  let words = title.split(/\s+/);
  let key: string | undefined;
  let writtenFor: WrittenFor | undefined;
  for (let round = 0; round < 3; round++) {
    let peeled = 0;
    for (const n of [3, 2]) {
      if (words.length <= n) continue;
      const w = parseWrittenForWords(words.slice(-n).join(' '));
      if (w) {
        writtenFor ??= w;
        peeled = n;
        break;
      }
    }
    if (!peeled && words.length > 1) {
      const last = words[words.length - 1];
      if (ONE_WORD_WRITTEN_FOR_RE.test(last)) {
        writtenFor ??= parseWrittenForWords(last) ?? undefined;
        peeled = 1;
      } else if (last.length > 1 && !(BARE_MINOR_KEY_RE.test(last) && words.length - 1 < 3)) {
        const k = parseKeyWord(last);
        if (k) {
          key ??= k;
          peeled = 1;
        }
      }
    }
    if (!peeled) break;
    words = words.slice(0, -peeled);
  }
  return { title: words.join(' '), key, writtenFor };
}

export function guessFromFileName(fileName: string): FileNameGuess {
  const name = fileName
    .replace(/\.pdf$/i, '')
    .replace(/(?<=[A-Za-z])_(?=(?:s|ll|t|m|re|ve|d)(?![A-Za-z0-9]))/g, "'")
    .replace(/_/g, ' ');
  const parts = nameParts(name);

  let key: string | undefined;
  let writtenFor: WrittenFor | undefined;
  const titleParts: string[] = [];
  parts.forEach((part, i) => {
    if (i > 0 && /concert/i.test(part)) {
      writtenFor ??= 'C';
      key ??= parseKeyWord(part.replace(/concert/gi, '').replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')) ?? undefined;
      return;
    }
    const inKey = i > 0 ? IN_KEY_RE.exec(part) : null;
    if (inKey) {
      const spelled = inKey[1][0].toUpperCase() + inKey[1].slice(1).toLowerCase();
      key ??= parseKeyWord(spelled) ?? undefined;
      return;
    }
    const w = parseWrittenForWords(part);
    if (w) {
      writtenFor ??= w;
      return;
    }
    const k = parseKeyWord(part);
    if (k) {
      key ??= k;
      return;
    }
    titleParts.push(part);
  });

  if (titleParts.length === 0) return { title: name.trim() || fileName };

  const stripped = titleParts[0].replace(/^\d{1,3}[\s.)-]+/, '').trim() || titleParts[0];
  const peeled = peelTitle(stripped);
  key ??= peeled.key;
  writtenFor ??= peeled.writtenFor;
  return {
    title: peeled.title,
    ...(key ? { key } : {}),
    ...(writtenFor ? { writtenFor } : {}),
  };
}

const DASH_COPY_MARK_RE = /\s+([-–—]\s+copy(?:\s*\(\d{1,2}\))?)$/i;
const NUMBER_COPY_MARK_RE = /\s*(\(\d{1,2}\))$/;

/**
 * The copy mark a file name ends in that `guessFromFileName` leaves out of the title: "(1)" to "(99)" as a browser or
 * Windows numbers a second download, or Windows' "- Copy" and "- Copy (2)". As written, for a title that has to tell
 * the copy apart ("Gig Book (1)"). Null for a name with none, for one that is only the mark, and for marks the title
 * keeps itself ("Gig Book copy", "Copy of Gig Book"). A year "(2019)", "(Vol 2)" and a mark before other words
 * ("Wave (1) - Bb") are not copy marks. The title guess is not changed by any of this.
 */
export function copyMarkOfFileName(fileName: string): string | null {
  const name = fileName.replace(/\.pdf$/i, '').replace(/_/g, ' ').trim();
  const m = DASH_COPY_MARK_RE.exec(name) ?? NUMBER_COPY_MARK_RE.exec(name);
  if (!m || name.slice(0, m.index).trim() === '') return null;
  return m[1].replace(/\s+/g, ' ');
}

/**
 * A name that says nothing: scan0042, IMG_1234, Document1, Untitled, page 3, or no letters. Also a layout program's
 * default document name, which QuarkXPress leaves in a PDF's Title: "Layout 1 (Page 1)".
 */
export function looksUntitled(title: string): boolean {
  const t = title.trim();
  return (
    !/\p{L}/u.test(t) ||
    /^(scan|img|image|document|doc|untitled|page|file|pdf|layout)[\s_-]*\d*(\s*\((page\s*)?\d+\))?$/i.test(t)
  );
}

const JUNK_TITLE_ENDINGS_RE = /\.(pdf|doc|docx|sib|mscz|mus|musx|xml|ptb)$/i;
const JUNK_AUTHORS = new Set(['administrator', 'admin', 'owner', 'user', 'unknown']);

/** Title and Author unless empty or junk (Decision 3). */
export function guessFromProperties(info: PdfInfo, fileName: string): { title?: string; composer?: string } {
  const title = (info.title ?? '').trim();
  const author = (info.author ?? '').trim();
  const lowerFile = fileName.trim().toLowerCase();
  const lowerTitle = title.toLowerCase();
  const titleJunk =
    title === '' ||
    looksUntitled(title) ||
    lowerTitle.startsWith('microsoft word - ') ||
    JUNK_TITLE_ENDINGS_RE.test(title) ||
    lowerTitle === lowerFile ||
    lowerTitle === lowerFile.replace(/\.pdf$/, '');
  const authorJunk = author === '' || !/\p{L}/u.test(author) || JUNK_AUTHORS.has(author.toLowerCase());
  return {
    ...(titleJunk ? {} : { title }),
    ...(authorJunk ? {} : { composer: author }),
  };
}

/** titleSortKey, then apostrophes removed and every other run of non-letters and non-digits as one space, trimmed. */
export function looseTitleKey(title: string): string {
  return titleSortKey(title)
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The key Browse groups a song's titles by (songGroupKey): looseTitleKey, or the trimmed, lower-cased title when
 *  that is empty. */
export function titleGroupKey(title: string): string {
  return looseTitleKey(title) || title.trim().toLowerCase();
}
