import type { WrittenFor } from '@/types/catalog';
import type { Guessed, ImportGuess } from './importGuessLogic';
import { parseKeyWord, parseWrittenForWords } from './importGuessLogic';

/** One text run of page 1, in points: `x` from the left edge, `top` from the top edge to the baseline. */
export interface PageTextItem {
  str: string;
  x: number;
  top: number;
  width: number;
  size: number;
  font: string;
}

export interface FirstPageText {
  width: number;
  height: number;
  items: readonly PageTextItem[];
}

export interface PageLine {
  text: string;
  x: number;
  right: number;
  top: number;
  size: number;
}

/** What the first page's text gives: `ImportGuess`'s page fields plus the key a "Concert Key" line names. */
export type PageGuess = Pick<ImportGuess, 'title' | 'composer' | 'pageKey' | 'writtenFor'> & {
  concertKey?: Guessed<string>;
};

const SAME_BASELINE = 0.3;
const NEW_LINE_GAP = 2;
const JOIN_GAP = 0.15;
const SIZE_CHANGE = 0.15;
const TITLE_FALLBACK_SIZE = 16;
const WRAP_MIN_WIDTH = 0.6;

/** Runs grouped by baseline (|top difference| <= 0.3 x the larger size), each group left to right, groups top down. */
function baselineGroups(items: readonly PageTextItem[]): PageTextItem[][] {
  const sorted = items.filter((i) => i.str.trim() !== '').sort((a, b) => a.top - b.top || a.x - b.x);
  const groups: PageTextItem[][] = [];
  let refTop = 0;
  let groupSize = 0;
  for (const item of sorted) {
    const current = groups[groups.length - 1];
    if (current && Math.abs(item.top - refTop) <= SAME_BASELINE * Math.max(item.size, groupSize)) {
      current.push(item);
      groupSize = Math.max(groupSize, item.size);
    } else {
      groups.push([item]);
      refTop = item.top;
      groupSize = item.size;
    }
  }
  return groups.map((g) => g.sort((a, b) => a.x - b.x));
}

/** Runs on one baseline joined left to right into one line, until a gap of more than 2 x size starts a new line on the
 *  same baseline, and so does a run whose size differs from the line's first run by more than 15% of the larger.
 *  Joined with '' when the gap is under 0.15 x size, else ' '; whitespace collapsed; empty lines dropped.
 *  Ordered by top, then x. */
export function pageLines(items: readonly PageTextItem[]): PageLine[] {
  const lines: PageLine[] = [];
  for (const group of baselineGroups(items)) {
    let parts: PageTextItem[] = [];
    let text = '';
    let right = 0;
    const flush = () => {
      const collapsed = text.replace(/\s+/g, ' ').trim();
      if (parts.length > 0 && collapsed !== '') {
        const biggest = parts.reduce((a, b) => (b.size > a.size ? b : a));
        lines.push({ text: collapsed, x: parts[0].x, right, top: biggest.top, size: biggest.size });
      }
      parts = [];
      text = '';
    };
    for (const item of group) {
      if (parts.length > 0) {
        const size = Math.max(item.size, parts[parts.length - 1].size);
        const gap = item.x - right;
        const differs = Math.abs(item.size - parts[0].size) > SIZE_CHANGE * Math.max(item.size, parts[0].size);
        if (gap > NEW_LINE_GAP * size || differs) flush();
        else text += gap < JOIN_GAP * size ? '' : ' ';
      }
      right = parts.length > 0 ? Math.max(right, item.x + item.width) : item.x + item.width;
      parts.push(item);
      text += item.str;
    }
    flush();
  }
  return lines.sort((a, b) => a.top - b.top || a.x - b.x);
}

const CHORD_RE =
  /^([A-G])([b♭#♯]?)(maj|ma|M|mi|min|m|-|dim|°|ø|aug|\+)?((?:\d|sus|add|alt|maj|[b#♭♯+-](?=\d)|[()])*)(?:\/[A-G][b♭#♯]?)?$/;

/** A notation program's chord font read as text: ¨ is a flat, © a sharp, ‹ minor, Œ„Š maj. */
function normalizeChordText(text: string): string {
  return text.trim().replace(/Œ„Š/g, 'maj').replace(/¨/g, 'b').replace(/©/g, '#').replace(/‹/g, 'm');
}

function isChordText(text: string): boolean {
  return CHORD_RE.test(normalizeChordText(text));
}

const MINOR_QUALITIES = new Set(['mi', 'min', 'm', '-']);
const NOT_A_KEY_QUALITIES = new Set(['dim', '°', 'ø', 'aug', '+']);

/** The key a chord symbol names: its root (never the slash bass), minor for m, mi, min, - (not maj, ma); null for
 *  diminished, half-diminished (m7b5, ø), augmented, and anything that is not one chord. A PAGE_KEY_CHOICES entry. */
export function chordKey(chord: string): string | null {
  const m = CHORD_RE.exec(normalizeChordText(chord));
  if (!m) return null;
  const quality = m[3] ?? '';
  if (NOT_A_KEY_QUALITIES.has(quality)) return null;
  const minor = MINOR_QUALITIES.has(quality);
  if (minor && /[b♭]5/.test(m[4])) return null;
  return parseKeyWord(m[1] + m[2] + (minor ? 'm' : ''));
}

/** True when the page has at least one run with a letter. */
export function pageHasText(page: FirstPageText | null): boolean {
  return !!page && page.items.some((i) => /\p{L}/u.test(i.str));
}

const CREDIT_RE = /^(words and music by|music and lyrics by|music by|composed by|by)\s*:?\s+(.+)$/i;
const NAME_CUT_RE = /\s+\/(?=\s)|\s+(?:lyrics by|words by|arr\.?|arranged by)\b/i;
const TRAILING_YEAR_RE = /[\s,–-]*\(?\d{4}(\s*[-–]\s*\d{4})?\)?\s*$/;
const KEY_LINE_RE = /\bconcert\s+key\s*:?\s*([A-G][b♭#♯]?)\s*(m|min|minor)?(?![A-Za-z])/i;
/** A line at the right that names someone other than the composer: rule 2 never takes it. */
const NOT_A_COMPOSER_RE =
  /^(?:transcribed by|transcription by|arranged by|arr\.|arr |played by|as recorded by|lyrics by|words by)/i;
const STYLE_RE = /\b(swing|ballad|bossa|latin|medium|fast|slow|tempo|rock|funk|waltz|shuffle|groove|feel)\b/i;
export const MUSIC_FONT_RE = /[œ˙™‰¨‹›°¢]/;
export const THREE_LETTERS_RE =/[A-Za-zÀ-ÿ]{3,}/;
const WRITTEN_FOR_BARE_CHORD_RE = /^(b[b♭]|e[b♭])$/i;
/** With a Concert Key line on the page, only a part that names its pitch or reads as concert says what it is written for. */
const EXPLICIT_PART_RE = /^(?:[be](?:b|♭|-flat)(?![a-z])|concert\b|c\s+(?:inst|treble))/i;

/** A line that cannot be a title or a composer, a credit line aside. */
export function isJunkText(text: string): boolean {
  const t = text.trim();
  if (!/\p{L}/u.test(t) || t.length < 2) return true;
  if (/©|copyright/i.test(t)) return true;
  if (parseWrittenForWords(t) !== null) return true;
  if (t.split(/\s+/).every(isChordText)) return true;
  if (/=\s*\d|\bbpm\b/i.test(t) || /^\d+$/.test(t)) return true;
  if (KEY_LINE_RE.test(t)) return true;
  if (/\bconcert\b/i.test(t) && t.split(/\s+/).length <= 3) return true;
  if (MUSIC_FONT_RE.test(t)) return true;
  return !THREE_LETTERS_RE.test(t);
}

export function isJunkTitle(text: string): boolean {
  return isJunkText(text) || CREDIT_RE.test(text.trim());
}

/** A credit's name with what follows it, a trailing year and trailing punctuation removed. */
function cleanName(raw: string): string {
  const stripPunctuation = (s: string) => {
    let out = s.replace(/[\s,;:/&–—-]+$/, '');
    // A last dot stays after an initial or an abbreviation ("W. C.", "Jr."), goes after a longer word.
    if (/[^\s.]{4,}\.$/.test(out)) out = out.slice(0, -1);
    return out.trim();
  };
  const cut = raw.split(NAME_CUT_RE)[0];
  return stripPunctuation(stripPunctuation(cut).replace(TRAILING_YEAR_RE, ''));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface TitleFound {
  /** The title as one line: both lines of a wrapped title joined. */
  line: PageLine;
  parts: readonly PageLine[];
}

/** `isJunk` says which lines can never be a title; the song-start guesser passes its own, having filtered already. */
export function guessTitle(
  lines: readonly PageLine[],
  medianSize: number,
  pageWidth: number,
  isJunk: (text: string) => boolean = isJunkTitle,
): TitleFound | undefined {
  let candidates = lines.filter((l) => l.size >= 1.15 * medianSize && !isJunk(l.text));
  // A page whose only words are the title has no smaller text to stand out from: take the largest line of 16 pt or more.
  if (candidates.length === 0) candidates = lines.filter((l) => l.size >= TITLE_FALLBACK_SIZE && !isJunk(l.text));
  if (candidates.length === 0) return undefined;
  const largest = Math.max(...candidates.map((l) => l.size));
  const biggest = candidates.filter((l) => l.size >= largest - 0.5);
  const distance = (l: PageLine) => Math.abs((l.x + l.right) / 2 - pageWidth / 2);
  const chosen = biggest.reduce((a, b) => (distance(b) < distance(a) ? b : a));

  // A title wrapped onto two lines: the nearest line above or below with the same size, within 1.6 x size.
  const partners = lines.filter((l) => {
    const apart = Math.abs(l.top - chosen.top);
    return (
      l !== chosen &&
      Math.abs(l.size - chosen.size) <= 0.5 &&
      apart > SAME_BASELINE * chosen.size &&
      apart <= 1.6 * chosen.size &&
      !isJunk(l.text)
    );
  });
  if (partners.length === 0) return { line: chosen, parts: [chosen] };
  const partner = partners.reduce((a, b) => (Math.abs(b.top - chosen.top) < Math.abs(a.top - chosen.top) ? b : a));
  const parts = [chosen, partner].sort((a, b) => a.top - b.top);
  // Only a wide upper line wraps; a short one is a title with a subtitle or an alternative title under it.
  if (parts[0].right - parts[0].x <= WRAP_MIN_WIDTH * pageWidth) return { line: chosen, parts: [chosen] };
  return {
    line: {
      text: parts.map((l) => l.text).join(' '),
      x: Math.min(...parts.map((l) => l.x)),
      right: Math.max(...parts.map((l) => l.right)),
      top: parts[1].top,
      size: chosen.size,
    },
    parts,
  };
}

function guessComposer(
  lines: readonly PageLine[],
  title: TitleFound | undefined,
  pageWidth: number,
): Guessed<string> | undefined {
  for (const line of lines) {
    const m = CREDIT_RE.exec(line.text.trim());
    if (!m || isJunkText(line.text)) continue;
    const name = cleanName(m[2]);
    if (name !== '') return { value: name, source: 'pageCredit', label: m[1] };
  }
  if (!title) return undefined;
  for (const line of lines) {
    if (title.parts.includes(line) || line.top < title.line.top - title.line.size) continue;
    if (line.size >= title.line.size || (line.x + line.right) / 2 <= 0.6 * pageWidth) continue;
    if (isJunkTitle(line.text) || STYLE_RE.test(line.text) || NOT_A_COMPOSER_RE.test(line.text.trim())) continue;
    const name = cleanName(line.text);
    if (name !== '') return { value: name, source: 'pageCredit' };
  }
  return undefined;
}

function guessConcertKey(lines: readonly PageLine[]): Guessed<string> | undefined {
  for (const line of lines) {
    const m = KEY_LINE_RE.exec(line.text);
    if (!m) continue;
    const root = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    const minor = m[2] !== undefined && m[2] !== '';
    const key = parseKeyWord(root + (minor ? 'm' : ''));
    if (key) return { value: key, source: 'pageKeyLine' };
  }
  return undefined;
}

function guessWrittenFor(
  topItems: readonly PageTextItem[],
  lines: readonly PageLine[],
  hasKeyLine: boolean,
): Guessed<WrittenFor> | undefined {
  const candidates: { text: string; top: number; x: number }[] = [
    ...topItems.map((i) => ({ text: i.str, top: i.top, x: i.x })),
    ...lines.map((l) => ({ text: l.text, top: l.top, x: l.x })),
  ].sort((a, b) => a.top - b.top || a.x - b.x);
  for (const c of candidates) {
    const text = c.text.trim();
    if (WRITTEN_FOR_BARE_CHORD_RE.test(text)) continue;
    if (hasKeyLine && !EXPLICIT_PART_RE.test(text)) continue;
    const value = parseWrittenForWords(text);
    if (value) return { value, source: 'pageTop' };
  }
  return undefined;
}

/** The key of each chord of the page's chord font, in reading order (chords with no key left out). Empty when fewer
 *  than four runs count: the chord font is the most common `font` among chord runs of two or more characters, and only
 *  runs in that font count (a lyric "A" in another font is not a chord). */
export function pageChordKeys(items: readonly PageTextItem[]): string[] {
  const chordRuns = items.filter((i) => isChordText(i.str));
  const votes = new Map<string, number>();
  for (const run of chordRuns) {
    if (run.str.trim().length >= 2) votes.set(run.font, (votes.get(run.font) ?? 0) + 1);
  }
  let chordFont: string | undefined;
  let best = 0;
  for (const [font, count] of votes) {
    if (count > best) {
      best = count;
      chordFont = font;
    }
  }
  if (chordFont === undefined) return [];
  const counting = baselineGroups(chordRuns.filter((i) => i.font === chordFont)).flat();
  if (counting.length < 4) return [];
  return counting.map((i) => chordKey(i.str)).filter((k): k is string => k !== null);
}

function guessKeyFromChords(items: readonly PageTextItem[]): Guessed<string> | undefined {
  const keys = pageChordKeys(items);
  if (keys.length === 0) return undefined;
  // Only when the first and the last chord agree. On 29 real lead sheets that print their concert key, the last chord
  // alone was right 18 times and wrong 11; agreement was right 11 of 14 times. A wrong prefilled key is worse than none.
  const last = keys[keys.length - 1];
  return keys[0] === last ? { value: last, source: 'pageChords' } : undefined;
}

export function guessFromFirstPage(page: FirstPageText): PageGuess {
  if (!page.items.some((i) => /\p{L}/u.test(i.str))) return {};

  // The median is over word runs only: a notation program's music font comes out as many large runs of "letters".
  const wordRuns = page.items.filter((i) => !MUSIC_FONT_RE.test(i.str) && THREE_LETTERS_RE.test(i.str));
  const quarter = page.height / 4;
  const topItems = page.items.filter((i) => i.top < quarter);
  const topLines = pageLines(page.items).filter((l) => l.top < quarter);

  const result: PageGuess = {};
  const title = wordRuns.length > 0 ? guessTitle(topLines, median(wordRuns.map((i) => i.size)), page.width) : undefined;
  if (title) result.title = { value: title.line.text, source: 'pageTop' };
  const composer = guessComposer(topLines, title, page.width);
  if (composer) result.composer = composer;
  const concertKey = guessConcertKey(topLines);
  if (concertKey) result.concertKey = concertKey;
  const writtenFor = guessWrittenFor(topItems, topLines, concertKey !== undefined);
  if (writtenFor) result.writtenFor = writtenFor;
  else if (concertKey) result.writtenFor = { value: 'C', source: 'pageKeyLine' };
  const pageKey = guessKeyFromChords(page.items);
  if (pageKey) result.pageKey = pageKey;
  return result;
}
