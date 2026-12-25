// Reads a MusicXML `score-partwise` document into the plain facts an import
// needs: bars with their chords, words, barlines and marks. Pure: it takes a
// parsed Document and does no I/O. Melody is not read.

import { pitchName } from './musicXmlChords';

/** An exact fraction of a whole note, as the form file writes it: "0", "1/2", "3/8". */
export function wholeNoteFraction(divisions: number, perQuarter: number): string {
  // divisions of a quarter note -> a fraction of a whole note.
  let n = Math.round(divisions);
  let d = Math.round(perQuarter * 4);
  if (d <= 0 || n <= 0) return '0';
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(n, d);
  n /= g;
  d /= g;
  return d === 1 ? String(n) : `${n}/${d}`;
}

/** A degree added or altered, or (`subtract`) taken out of the chord. */
export interface ReadDegree { value: number; alter: number; subtract?: true }

export interface ReadHarmony {
  /** Offset from the bar's start, as a fraction of a whole note. */
  at: string;
  /** Root letter, or null for "no chord". */
  step: string | null;
  alter: number;
  kind: string;
  degrees: ReadDegree[];
  bass: { step: string; alter: number } | null;
  /** `<inversion>` on a chord with no bass: 1 for first inversion, and so on; null when it
   *  is written but is no whole number from 1. Left out for root position (0 or absent)
   *  and when the chord has a bass, which wins. */
  inversion?: number | null;
  /** Written as a scale number or a function (`<numeral>`, `<function>`) in place of a root: not read. */
  numeral?: true;
  /** A chord written as text (kind `none`, its shown text not N.C.): `step` is null and the
   *  text is read as a chord name when the score is written. */
  text?: string;
  /** With `text`, the root shown before it ("F" of F and "7sus"), as written; left out when
   *  the root is shown as nothing. */
  textRoot?: string;
  /** A polychord: only its upper chord is read here. */
  polychord?: true;
  /** A chord with a root whose `<kind>` is empty: the kind's shown text, a whole chord
   *  name or the part after the root, read when the score is written. */
  kindText?: string;
  /** The transposition in force where this chord stands, when an instrument change later in
   *  its bar gives the bar another; null for concert. Left out when it is the bar's. */
  transpose?: Transposition | null;
}

/** The shown text of a true "no chord". */
const NO_CHORD_TEXT = /^(n\.?\s*c\.?|no chord)$/i;

export interface ReadSyllable {
  at: string;
  text: string;
  syllabic: 'single' | 'begin' | 'middle' | 'end';
}

export interface ReadMeasure {
  /** 1, 2, 3 in file order; 0 for a pickup. */
  n: number;
  /** The bar's sounding length when it is not the time signature's (a pickup, a short bar). */
  len: string | null;
  harmonies: ReadHarmony[];
  /** Syllables by verse name, as the file names its verses. */
  lyrics: Record<string, ReadSyllable[]>;
  repeatForward: boolean;
  /** A backward repeat: how many times the passage is played (2 when unsaid). */
  repeatBackward: number | null;
  /** Each ending that starts on this bar: the pass numbers it is played on. */
  endingStarts: number[][];
  /** An ending stops (or is discontinued) on this bar. */
  endingStop: boolean;
  section: string | null;
  texts: string[];
  /** A time signature that starts on this bar. */
  time: string | null;
  /** A jump mark on this bar (D.C., D.S., Coda, Fine). */
  jump: boolean;
  /** A repeat count or an ending number on this bar was past MAX_PASSES and was clamped. */
  formClamped: boolean;
  /** The transposition in force on this bar, when it is not the part's (an instrument change);
   *  null for concert. Left out when it is the part's. */
  transpose?: Transposition | null;
  /** A key signature that starts on this bar, after the first, as written for the part.
   *  `modeless` when it has no `<mode>` (its mode is then read as major). */
  key?: { fifths: number; mode: 'major' | 'minor'; modeless?: true };
}

/** Written pitch plus this is concert. */
export interface Transposition { chromatic: number; diatonic: number | null }

export interface ReadScore {
  ok: true;
  title: string | null;
  composer: string | null;
  /** The first key signature, as written for the part. */
  fifths: number;
  mode: 'major' | 'minor';
  /** The first key signature has no `<mode>` (`mode` is then major). */
  modeless?: true;
  /** The part's transposition: written pitch plus this is concert. Null for a concert part. */
  transpose: Transposition | null;
  time: string | null;
  tempoBpm: number | null;
  measures: ReadMeasure[];
  /** Verse names in the order first met. */
  verses: string[];
}

export type ReadFailure = { ok: false; reason: 'notMusicXml' | 'timewise' | 'noChords' };
export type ReadResult = ReadScore | ReadFailure;

// --- Small DOM helpers (XML documents: no reliance on CSS selectors) ---

function kids(el: Element, name?: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const node = el.childNodes[i];
    if (node.nodeType === 1 && (!name || (node as Element).tagName === name)) out.push(node as Element);
  }
  return out;
}

const kid = (el: Element | null | undefined, name: string): Element | null => (el ? kids(el, name)[0] ?? null : null);
const text = (el: Element | null | undefined): string => (el?.textContent ?? '').trim();
const num = (el: Element | null | undefined): number | null => {
  const t = text(el);
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

function firstLine(value: string): string | null {
  for (const line of value.split(/\r?\n/)) {
    const t = line.replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return null;
}

/** What an editor writes in a title or composer field nobody filled in: no title, compared trimmed and case aside. */
export const PLACEHOLDER_TITLES = ['untitled score', 'title'];
export const PLACEHOLDER_COMPOSERS = ['composer / arranger', 'composer'];

/** The first line of `value`, or null when it is blank or one of `placeholders`. */
function realLine(value: string, placeholders: string[]): string | null {
  const line = firstLine(value);
  return line && !placeholders.includes(line.toLowerCase()) ? line : null;
}

function creditOfType(root: Element, type: string, placeholders: string[]): string | null {
  for (const credit of kids(root, 'credit')) {
    if (kids(credit, 'credit-type').some((t) => text(t).toLowerCase() === type)) {
      const words = realLine(kids(credit, 'credit-words').map((w) => w.textContent ?? '').join('\n'), placeholders);
      if (words) return words;
    }
  }
  return null;
}

function readTitle(root: Element): string | null {
  return (
    realLine(kid(kid(root, 'work'), 'work-title')?.textContent ?? '', PLACEHOLDER_TITLES) ??
    realLine(kid(root, 'movement-title')?.textContent ?? '', PLACEHOLDER_TITLES) ??
    creditOfType(root, 'title', PLACEHOLDER_TITLES)
  );
}

function readComposer(root: Element): string | null {
  const creators = kids(kid(root, 'identification') ?? root, 'creator');
  const composer = creators.find((c) => (c.getAttribute('type') ?? '').toLowerCase() === 'composer');
  return realLine(composer?.textContent ?? '', PLACEHOLDER_COMPOSERS) ?? creditOfType(root, 'composer', PLACEHOLDER_COMPOSERS);
}

/** The most passes a repeat or an ending number is read as. */
export const MAX_PASSES = 8;
/** The most bars a part is read with; a longer one is not taken as a score. */
export const MAX_MEASURES = 2000;

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
/** An integer from the file within ±limit; anything else (absent, a fraction, not finite) is 0. */
const boundedInt = (v: number | null, limit: number): number => (v !== null && Number.isInteger(v) ? clamp(v, limit) : 0);

/** Quarter notes in a metronome's beat unit. */
const BEAT_UNIT_QUARTERS: Record<string, number> = {
  breve: 8, whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125, '64th': 0.0625,
};

const SYLLABIC = new Set(['single', 'begin', 'middle', 'end']);
const JUMP_ATTRS = ['dacapo', 'dalsegno', 'segno', 'coda', 'tocoda', 'fine'];
/** Enclosures that make a short direction a section letter. */
const BOXES = new Set(['rectangle', 'square', 'oval', 'circle', 'bracket', 'triangle', 'diamond']);

function endingNumbers(value: string | null): { numbers: number[]; clamped: boolean } {
  const read = (value ?? '')
    .split(/[\s,]+/)
    .map((t) => Number(t))
    .filter((n) => Number.isInteger(n) && n > 0);
  const clamped = read.some((n) => n > MAX_PASSES);
  const numbers = [...new Set(read.map((n) => Math.min(n, MAX_PASSES)))];
  return { numbers: numbers.length > 0 ? numbers : [1], clamped };
}

const CHORD_STARTS = new Set(['root', 'numeral', 'function']);

function readHarmony(el: Element, at: string): ReadHarmony {
  // A polychord holds a root (or numeral) with its kind, bass and degrees once per chord,
  // the upper chord first: only the upper chord is read, with only its own bass.
  const groups: Element[][] = [];
  for (const child of kids(el)) {
    if (CHORD_STARTS.has(child.tagName)) groups.push([child]);
    else if (groups.length > 0) groups[groups.length - 1].push(child);
  }
  const upper = groups[0] ?? kids(el);
  const first = (name: string) => upper.find((c) => c.tagName === name) ?? null;
  const root = first('root');
  const kindEl = first('kind');
  const kindContent = text(kindEl);
  const kind = kindContent || 'major';
  const shown = (kindEl?.getAttribute('text') ?? '').replace(/\s+/g, ' ').trim();
  const bass = first('bass');
  const rootStep = kid(root, 'root-step');
  const step = text(rootStep).toUpperCase();
  const bassStep = bass ? text(kid(bass, 'bass-step')).toUpperCase() : '';
  // A root shown as nothing (`text=""` on its step) is no root.
  const rootShown = /^[A-G]$/.test(step) && rootStep?.getAttribute('text') !== '';
  const out: ReadHarmony = {
    at,
    // Kind `none` is no chord, whatever root is written under it.
    step: kind === 'none' || !/^[A-G]$/.test(step) ? null : step,
    alter: boundedInt(num(kid(root, 'root-alter')), 2),
    kind,
    degrees: upper.filter((c) => c.tagName === 'degree').flatMap((d) => {
      const value = num(kid(d, 'degree-value'));
      if (value === null) return [];
      const degree: ReadDegree = { value, alter: Math.round(num(kid(d, 'degree-alter')) ?? 0) };
      if (text(kid(d, 'degree-type')).toLowerCase() === 'subtract') degree.subtract = true;
      return [degree];
    }),
    bass: /^[A-G]$/.test(bassStep) ? { step: bassStep, alter: boundedInt(num(kid(bass, 'bass-alter')), 2) } : null,
  };
  const inversionEl = first('inversion');
  if (inversionEl && !out.bass) {
    const inversion = num(inversionEl);
    if (inversion !== 0) out.inversion = inversion !== null && Number.isInteger(inversion) && inversion > 0 ? inversion : null;
  }
  if (!root && (first('numeral') || first('function'))) out.numeral = true;
  if (groups.length > 1) out.polychord = true;
  if (kind === 'none' && shown && !NO_CHORD_TEXT.test(shown)) {
    out.text = shown;
    if (rootShown) out.textRoot = pitchName(step, out.alter);
  }
  if (!kindContent && shown && out.step !== null) out.kindText = shown;
  return out;
}

export function readMusicXml(doc: Document): ReadResult {
  const root = doc.documentElement;
  if (!root) return { ok: false, reason: 'notMusicXml' };
  if (root.tagName === 'score-timewise') return { ok: false, reason: 'timewise' };
  if (root.tagName !== 'score-partwise') return { ok: false, reason: 'notMusicXml' };

  const part = kids(root, 'part').find((p) => p.getElementsByTagName('harmony').length > 0);
  if (!part) return { ok: false, reason: 'noChords' };

  const score: ReadScore = {
    ok: true,
    title: readTitle(root),
    composer: readComposer(root),
    fifths: 0,
    mode: 'major',
    transpose: null,
    time: null,
    tempoBpm: null,
    measures: [],
    verses: [],
  };

  let perQuarter = 1;
  let barLength: { n: number; d: number } | null = null;
  let keySeen = false;
  // The part's transposition is the one in its first bar; a later one (an instrument
  // change) holds from its bar on.
  let transposeSeen = false;
  let transposeNow: Transposition | null = null;
  const measureEls = kids(part, 'measure');
  if (measureEls.length > MAX_MEASURES) return { ok: false, reason: 'notMusicXml' };
  // A first bar marked implicit is the pickup. One written as a full bar of rests with a few
  // notes in its last beat is read as one too, once its notes are known (see the end of the walk).
  let hasPickup = measureEls[0]?.getAttribute('implicit') === 'yes';

  measureEls.forEach((el, index) => {
    const m: ReadMeasure = {
      n: hasPickup ? index : index + 1,
      len: null,
      harmonies: [],
      lyrics: {},
      repeatForward: false,
      repeatBackward: null,
      endingStarts: [],
      endingStop: false,
      section: null,
      texts: [],
      time: null,
      jump: false,
      formClamped: false,
    };
    // The cursor and the furthest point reached, in divisions; `quarters` is the
    // same furthest point in quarter notes, exact across a change of divisions.
    let cursor = 0;
    let reached = 0;
    let lastNoteStart = 0;
    // Where the first sounding note of the bar starts, in quarter notes (null with none).
    let firstSoundAt: number | null = null;
    // Each chord with the transposition in force where it stands.
    const placed: [ReadHarmony, Transposition | null][] = [];
    const at = (divisions: number) => wholeNoteFraction(Math.max(0, divisions), perQuarter);

    for (const child of kids(el)) {
      switch (child.tagName) {
        case 'attributes': {
          const divisions = num(kid(child, 'divisions'));
          if (divisions && divisions > 0) {
            // Rescale what this bar has already counted to the new unit.
            const scale = divisions / perQuarter;
            cursor *= scale;
            reached *= scale;
            lastNoteStart *= scale;
            perQuarter = divisions;
          }
          const key = kid(child, 'key');
          if (key) {
            const fifths = boundedInt(num(kid(key, 'fifths')), 7);
            const mode = text(kid(key, 'mode')).toLowerCase() === 'minor' ? 'minor' : 'major';
            const modeless = !text(kid(key, 'mode'));
            if (!keySeen) {
              keySeen = true;
              score.fifths = fifths;
              score.mode = mode;
              if (modeless) score.modeless = true;
            } else {
              m.key = { fifths, mode };
              if (modeless) m.key.modeless = true;
            }
          }
          const time = kid(child, 'time');
          const beats = num(kid(time, 'beats'));
          const beatType = num(kid(time, 'beat-type'));
          if (beats && beatType) {
            m.time = `${beats}/${beatType}`;
            barLength = { n: beats, d: beatType };
            if (score.time === null) score.time = m.time;
          }
          const transpose = kid(child, 'transpose');
          if (transpose) {
            // A value that is not a finite number is taken as absent (num gives null).
            // Each piece is clamped as read, then the octaves are folded in: clamping the sum
            // would turn a contrabass part (a tone and two octaves down) into a concert one.
            const octaves = clamp(Math.round(num(kid(transpose, 'octave-change')) ?? 0), 3);
            const chromatic = clamp(Math.round(num(kid(transpose, 'chromatic')) ?? 0), 24) + 12 * octaves;
            const diatonicRead = num(kid(transpose, 'diatonic'));
            const diatonic = diatonicRead === null ? null : clamp(Math.round(diatonicRead), 14) + 7 * octaves;
            // Whole octaves (a guitar, a bass, a tenor voice) sound the written key: a concert part.
            transposeNow = chromatic % 12 !== 0 ? { chromatic, diatonic } : null;
            if (!transposeSeen) {
              transposeSeen = true;
              score.transpose = transposeNow;
            }
          }
          break;
        }
        case 'note': {
          if (kid(child, 'grace')) break;
          const duration = num(kid(child, 'duration')) ?? 0;
          const inChord = kid(child, 'chord') !== null;
          const start = inChord ? lastNoteStart : cursor;
          if (!kid(child, 'rest')) {
            const quarters = start / perQuarter;
            firstSoundAt = firstSoundAt === null ? quarters : Math.min(firstSoundAt, quarters);
          }
          for (const lyric of kids(child, 'lyric')) {
            const words = kids(lyric, 'text').map((t) => t.textContent ?? '').join(' ').trim();
            if (!words) continue;
            const verse = lyric.getAttribute('number') ?? lyric.getAttribute('name') ?? '1';
            const syllabic = text(kid(lyric, 'syllabic')).toLowerCase();
            (m.lyrics[verse] ??= []).push({
              at: at(start),
              text: words,
              syllabic: (SYLLABIC.has(syllabic) ? syllabic : 'single') as ReadSyllable['syllabic'],
            });
            if (!score.verses.includes(verse)) score.verses.push(verse);
          }
          if (!inChord) {
            lastNoteStart = cursor;
            cursor += duration;
            reached = Math.max(reached, cursor);
          }
          break;
        }
        case 'backup':
          cursor = Math.max(0, cursor - (num(kid(child, 'duration')) ?? 0));
          break;
        case 'forward':
          cursor += num(kid(child, 'duration')) ?? 0;
          reached = Math.max(reached, cursor);
          break;
        case 'harmony': {
          const h = readHarmony(child, at(cursor + (num(kid(child, 'offset')) ?? 0)));
          m.harmonies.push(h);
          placed.push([h, transposeNow]);
          break;
        }
        case 'direction': {
          for (const type of kids(child, 'direction-type')) {
            for (const mark of kids(type)) {
              if (mark.tagName === 'rehearsal') {
                const name = firstLine(mark.textContent ?? '');
                if (name && m.section === null) m.section = name;
              } else if (mark.tagName === 'words') {
                const words = firstLine(mark.textContent ?? '');
                if (!words) continue;
                const boxed = BOXES.has((mark.getAttribute('enclosure') ?? '').toLowerCase());
                if (boxed && words.length <= 3 && m.section === null) m.section = words;
                else m.texts.push(words);
              } else if (mark.tagName === 'metronome' && score.tempoBpm === null) {
                const perMinute = Number.parseFloat(text(kid(mark, 'per-minute')));
                // Per minute of the beat unit, as quarter notes per minute; each dot adds half the last value.
                let unit = BEAT_UNIT_QUARTERS[text(kid(mark, 'beat-unit')).toLowerCase()] ?? 1;
                let quarters = unit;
                for (const child of kids(mark)) {
                  if (child.tagName === 'beat-unit-dot') {
                    unit /= 2;
                    quarters += unit;
                  } else if (child.tagName === 'beat-unit' && child !== kid(mark, 'beat-unit')) {
                    break; // a second unit is a metric modulation: the first is the tempo's
                  }
                }
                const bpm = Math.round(perMinute * quarters);
                if (Number.isFinite(bpm) && bpm > 0) score.tempoBpm = bpm;
              } else if (mark.tagName === 'segno' || mark.tagName === 'coda') {
                m.jump = true;
              }
            }
          }
          const sound = kid(child, 'sound');
          if (sound) readSound(sound, m, score);
          break;
        }
        case 'sound':
          readSound(child, m, score);
          break;
        case 'barline': {
          const repeat = kid(child, 'repeat');
          const direction = repeat?.getAttribute('direction');
          if (direction === 'forward') m.repeatForward = true;
          if (direction === 'backward') {
            const times = Number(repeat?.getAttribute('times'));
            m.repeatBackward = Number.isInteger(times) && times > 1 ? Math.min(times, MAX_PASSES) : 2;
            if (Number.isInteger(times) && times > MAX_PASSES) m.formClamped = true;
          }
          const ending = kid(child, 'ending');
          const type = ending?.getAttribute('type');
          if (type === 'start') {
            const { numbers, clamped } = endingNumbers(ending!.getAttribute('number'));
            m.endingStarts.push(numbers);
            if (clamped) m.formClamped = true;
          }
          if (type === 'stop' || type === 'discontinue') m.endingStop = true;
          break;
        }
        default:
          break;
      }
    }

    // A bar whose notes do not fill the time signature (a pickup, a split bar) says its length.
    if (reached > 0 && barLength) {
      const full = (barLength.n * 4 * perQuarter) / barLength.d;
      if (Math.abs(reached - full) > 1e-6 && reached < full) m.len = at(reached);
    }
    // The first bar written as a full bar of rests with its notes in the last beat is the pickup.
    if (
      index === 0 &&
      !hasPickup &&
      measureEls.length > 1 &&
      barLength &&
      m.harmonies.length === 0 &&
      firstSoundAt !== null &&
      firstSoundAt >= (barLength.n * 4) / barLength.d - 4 / barLength.d - 1e-6
    ) {
      hasPickup = true;
      m.n = 0;
    }
    const same = (a: Transposition | null, b: Transposition | null) =>
      a === b || (a !== null && b !== null && a.chromatic === b.chromatic && a.diatonic === b.diatonic);
    if (!same(transposeNow, score.transpose)) m.transpose = transposeNow;
    // A chord before an instrument change in its bar keeps the transposition it was written
    // under. The first bar is all the part's.
    if (index > 0) {
      for (const [h, tx] of placed) if (!same(tx, transposeNow)) h.transpose = tx;
    }
    // The part's transposition is the one its first bar sets (none is concert); one met
    // later is an instrument change.
    transposeSeen = true;
    score.measures.push(m);
  });

  return score;
}

function readSound(sound: Element, m: ReadMeasure, score: ReadScore): void {
  if (JUMP_ATTRS.some((a) => sound.hasAttribute(a))) m.jump = true;
  const tempo = Number.parseFloat(sound.getAttribute('tempo') ?? '');
  if (score.tempoBpm === null && Number.isFinite(tempo) && tempo > 0) score.tempoBpm = Math.round(tempo);
}
