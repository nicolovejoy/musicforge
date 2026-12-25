// A read MusicXML part as a BarStock score: concert pitch, repeats unfolded,
// each verse under its pass. It builds the form shape the chords view uses
// (lib/coreForm.ts) and writes it with the same projection, so an imported
// chart and a catalog chart's chords view lay bars out one way. Pure.

import type { CoreForm, FormHarmony, FormMeasure } from '@/lib/coreForm';
import { formToBarstock } from '@/lib/formProjectionLogic';
import { chordFromText, chordQuality, concertFifths, inversionBass, keyName, pitchName, transposePitch } from './musicXmlChords';
import { readForm, type FormRepeat } from './musicXmlForm';
import type { ReadHarmony, ReadScore, Transposition } from './musicXmlRead';

export type ImportNote =
  /** The file was a transposing part: `part` is its pitch ("Bb"), the chart is in concert. */
  | { kind: 'transposedPart'; part: string }
  | { kind: 'endingsUnclear'; bar: number }
  | { kind: 'nestedRepeat'; bar: number }
  /** A chord with no BarStock name was written more simply. */
  | { kind: 'chordSimplified'; bar: number; chord: string }
  /** The time signature changes here; the chart keeps the first. */
  | { kind: 'timeChange'; bar: number }
  /** A jump mark (D.C., D.S., Coda, Fine) that was not followed. */
  | { kind: 'jumpNotRead'; bar: number }
  /** The pickup held chords: they are named in a comment line, not drawn. */
  | { kind: 'pickupChord'; bar: number }
  /** A verse with no pass to be sung on: its words from `bar` are not written. */
  | { kind: 'versesNotPlaced'; bar: number }
  /** Chords written as numerals (I, V7, 1, 5) are not read: their bars hold no chord. Once per file. */
  | { kind: 'numeralChords' }
  /** A chord written as text that is no chord name: the bar holds no chord there. */
  | { kind: 'chordTextNotRead'; bar: number; chord: string }
  /** A polychord (one chord over another) is written as its upper chord. */
  | { kind: 'polychord'; bar: number }
  /** Two chords fell on one beat (two voices or staves): `chord` is the one left out. */
  | { kind: 'chordNotShown'; bar: number; chord: string }
  /** The key changes here (the first change only); the chart keeps the first key. */
  | { kind: 'keyChange'; bar: number }
  /** A chord's inversion named no bass note: `chord` is written in root position. */
  | { kind: 'inversionNotRead'; bar: number; chord: string };

export interface ImportedScore {
  title: string | null;
  composer: string | null;
  /** Concert key, as a chart writes it ("C", "F#m"). */
  key: string;
  tempoBpm: number | null;
  time: string;
  /** The pitch of the part the file was written for ("Bb"), or null for a concert part. */
  part: string | null;
  barstock: string;
  notes: ImportNote[];
}

/** The comment line formToBarstock writes for a chord it found no beat for. */
const HIDDEN_CHORD_LINE = /^# bar (\d+): (.+) is not shown$/;

/** A header value on one line, with nothing a chart would read as markup. */
const headerValue = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * Each bar of the played order with its pass, counted the way formToBarstock
 * counts it (lib/formProjectionLogic.ts): how often the first bar of the
 * innermost repeat holding it has been met, 1 outside every repeat. A pickup
 * takes the pass of the bar after it.
 */
function playedPasses(order: number[], repeats: FormRepeat[]): { n: number; pass: number }[] {
  const met = new Map<number, number>();
  const out: { n: number; pass: number }[] = [];
  let pickup = false;
  for (const n of order) {
    met.set(n, (met.get(n) ?? 0) + 1);
    if (n === 0) {
      pickup = true;
      continue;
    }
    let inner: FormRepeat | null = null;
    for (const r of repeats) {
      if (r.from <= n && n <= r.to && (!inner || r.to - r.from < inner.to - inner.from)) inner = r;
    }
    const pass = inner ? Math.max(1, met.get(inner.from) ?? 0) : 1;
    if (pickup) out.push({ n: 0, pass });
    pickup = false;
    out.push({ n, pass });
  }
  return out;
}

/** Each note once: two chords in a bar can raise the same note (kind and values alike). */
function uniqueNotes(notes: ImportNote[]): ImportNote[] {
  const seen = new Set<string>();
  return notes.filter((note) => {
    const key = JSON.stringify(note);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function musicXmlToBarstock(score: ReadScore, fallbackTitle = ''): ImportedScore {
  const notes: ImportNote[] = [];
  const chromatic = score.transpose?.chromatic ?? 0;
  const diatonic = score.transpose?.diatonic ?? null;
  // A concert part keeps its written signature (F# stays F#); a transposed one is folded.
  const fifths = score.transpose ? concertFifths(score.fifths, chromatic) : score.fifths;
  const key = keyName(fifths, score.mode);
  const flats = fifths <= 0;
  const part = score.transpose ? transposePitch('C', 0, chromatic, diatonic, true) : null;
  if (part) notes.push({ kind: 'transposedPart', part });

  // Each bar is read with the transposition in force there: an instrument change mid-part
  // moves the bars after it by the new one. Spelling follows the chart's key.
  const concert = (step: string, alter: number, tx: Transposition | null) =>
    tx ? transposePitch(step, alter, tx.chromatic, tx.diatonic, flats) : pitchName(step, alter);

  // A chord with an inversion and no bass takes the bass the inversion names: a note of the
  // chord as it is written, moved to concert with it, a doubled accidental respelled. Where
  // it names none, or the chord was written more simply than the file has it, the chord
  // stays in root position with a note.
  const invert = (
    out: FormHarmony,
    h: ReadHarmony,
    written: { step: string; alter: number; quality: string; exact: boolean },
    bar: number,
    tx: Transposition | null,
  ) => {
    if (h.inversion === undefined || out.bass) return;
    const bass =
      written.exact && h.inversion !== null ? inversionBass(written.step, written.alter, written.quality, h.inversion) : null;
    if (bass) out.bass = transposePitch(bass.step, bass.alter, tx?.chromatic ?? 0, tx ? tx.diatonic : 0, flats);
    else notes.push({ kind: 'inversionNotRead', bar, chord: `${out.root ?? ''}${written.quality}` });
  };

  const harmony = (h: ReadHarmony, bar: number, tx: Transposition | null = score.transpose): FormHarmony => {
    if (h.polychord) notes.push({ kind: 'polychord', bar });
    if (h.step === null && h.text !== undefined) {
      // A chord written as text: its name if it has one BarStock writes, else no chord and a note.
      // The text as a whole name, else after the root shown before it.
      const named = chordFromText(h.text) ?? (h.textRoot === undefined ? null : chordFromText(h.textRoot + h.text));
      if (!named) {
        notes.push({ kind: 'chordTextNotRead', bar, chord: h.text });
        return { at: h.at, root: null, kind: 'none', text: 'N.C.' };
      }
      const out: FormHarmony = { at: h.at, root: concert(named.step, named.alter, tx), kind: named.kind, text: named.quality };
      if (named.bass) out.bass = concert(named.bass.step, named.bass.alter, tx);
      invert(out, h, { step: named.step, alter: named.alter, quality: named.quality, exact: true }, bar, tx);
      return out;
    }
    if (h.step === null) return { at: h.at, root: null, kind: 'none', text: 'N.C.' };
    const root = concert(h.step, h.alter, tx);
    // An empty kind with shown text: the text's name (a whole name, or the part after the
    // root) with this harmony's own root and bass; with no name, the root alone and a note.
    const fromText =
      h.kindText === undefined ? undefined : chordFromText(h.kindText) ?? chordFromText(pitchName(h.step, h.alter) + h.kindText);
    const { quality, exact } =
      fromText === undefined ? chordQuality(h.kind, h.degrees) : { quality: fromText?.quality ?? '', exact: fromText !== null };
    const kind = fromText ? fromText.kind : h.kind;
    const out: FormHarmony = { at: h.at, root, kind, text: quality };
    if (h.bass) out.bass = concert(h.bass.step, h.bass.alter, tx);
    const token = root + quality + (out.bass ? `/${out.bass}` : '');
    if (!exact) notes.push({ kind: 'chordSimplified', bar, chord: token });
    invert(out, h, { step: h.step, alter: h.alter, quality, exact }, bar, tx);
    return out;
  };

  // Verses are named by the file ("part1verse2"); the form numbers them 1, 2, 3 as met.
  const verseNumber = new Map(score.verses.map((name, i) => [name, i + 1]));

  // The projection draws no pickup bar: its chords are named in a comment line instead.
  const pickupChords: string[] = [];
  const measures: FormMeasure[] = score.measures.map((m) => {
    const lyrics: FormMeasure['lyrics'] = {};
    for (const [name, syllables] of Object.entries(m.lyrics)) {
      lyrics[String(verseNumber.get(name) ?? 1)] = syllables;
    }
    if (m.n === 0) {
      for (const h of m.harmonies) {
        if (h.step === null && h.text === undefined) continue;
        const f = harmony(h, 1);
        if (f.root === null) continue;
        pickupChords.push(`${f.root ?? ''}${f.text ?? ''}${f.bass ? `/${f.bass}` : ''}`);
      }
      if (pickupChords.length > 0) notes.push({ kind: 'pickupChord', bar: 1 });
      const out: FormMeasure = { n: 0, harmony: [], lyrics };
      if (m.len !== null) out.len = m.len;
      return out;
    }
    const tx = m.transpose === undefined ? score.transpose : m.transpose;
    // A chord before an instrument change in its bar carries the transposition it was written under.
    const out: FormMeasure = { n: m.n, harmony: m.harmonies.map((h) => harmony(h, m.n, h.transpose === undefined ? tx : h.transpose)), lyrics };
    if (m.len !== null) out.len = m.len;
    return out;
  });

  if (score.measures.some((m) => m.harmonies.some((h) => h.numeral))) notes.push({ kind: 'numeralChords' });

  // The chart keeps its first key (the chords are right either way). The first change of
  // concert key is noted; a new signature for an instrument change that keeps it is not.
  // A signature with no mode is compared by its fifths alone: its mode is unknown.
  const firstFifths = concertFifths(score.fifths, score.transpose?.chromatic ?? 0);
  const keyChange = score.measures.find((m) => {
    if (!m.key) return false;
    const fifthsHere = concertFifths(m.key.fifths, (m.transpose === undefined ? score.transpose : m.transpose)?.chromatic ?? 0);
    if (fifthsHere !== firstFifths) return true;
    return !score.modeless && !m.key.modeless && m.key.mode !== score.mode;
  });
  if (keyChange) notes.push({ kind: 'keyChange', bar: Math.max(1, keyChange.n) });

  const time = score.time ?? '4/4';
  for (const m of score.measures) {
    if (m.time !== null && m.time !== time) notes.push({ kind: 'timeChange', bar: m.n });
    if (m.jump) notes.push({ kind: 'jumpNotRead', bar: m.n });
  }

  const form = readForm(score.measures);
  notes.push(...form.notes);
  // A repeat count or ending number clamped at read: the endings are not as written.
  for (const m of score.measures) {
    if (m.formClamped && !notes.some((x) => x.kind === 'endingsUnclear' && x.bar === m.n)) {
      notes.push({ kind: 'endingsUnclear', bar: m.n });
    }
  }

  // Verse v is sung on pass v. A verse whose words fall on no bar played on its pass is
  // never written: one note, at the first bar holding a syllable of the first such verse.
  const played = playedPasses(form.order, form.repeats);
  const byNumber = new Map(measures.map((x) => [x.n, x]));
  const hasWords = (n: number, verse: number) => (byNumber.get(n)?.lyrics[String(verse)]?.length ?? 0) > 0;
  for (let verse = 1; verse <= score.verses.length; verse += 1) {
    const first = measures.find((x) => hasWords(x.n, verse));
    if (!first) continue;
    if (!played.some((p) => p.pass === verse && hasWords(p.n, verse))) {
      notes.push({ kind: 'versesNotPlaced', bar: Math.max(1, first.n) });
      break;
    }
  }

  // A section mark on the pickup is drawn at bar 1, unless bar 1 has its own.
  const sectionOf = (n: number) => score.measures.find((m) => m.n === n)?.section ?? null;
  const sections = score.measures.flatMap((m) => {
    if (m.section === null) return [];
    if (m.n === 0) return sectionOf(1) === null ? [{ measure: 1, names: [m.section] }] : [];
    return [{ measure: m.n, names: [m.section] }];
  });

  const title = headerValue(score.title ?? fallbackTitle);
  const pickup = score.measures.find((m) => m.n === 0);
  const coreForm: CoreForm = {
    schema: 1,
    builder: 'musicxml-import@1',
    coreSha256: '',
    includeVersion: '',
    title,
    key,
    time,
    tempoBpm: score.tempoBpm,
    pickup: pickup ? pickup.len : null,
    midiLeadIn: '0',
    scores: 1,
    measures,
    verses: score.verses.map((_, i) => ({ number: i + 1, passes: [i + 1] })),
    sections,
    form: form.repeats,
    texts: [],
    afterText: [],
    resolved: true,
    unresolved: [],
    order: form.order,
  };

  // The projection writes Title, Key, Tempo and Time, a blank line, then the bars.
  const lines = formToBarstock(coreForm, { lyrics: true, pushAcrossBar: true, nameHeldChord: true }).split('\n');
  const blank = lines.indexOf('');
  const head = lines.slice(0, blank < 0 ? lines.length : blank);
  const body = blank < 0 ? [] : lines.slice(blank + 1);
  // The projection keeps one chord per beat and names each one it leaves out in a comment
  // line ("# bar 3: Dm is not shown"), once per pass: one note per bar and chord.
  const notShown = new Set<string>();
  for (const line of body) {
    const hidden = HIDDEN_CHORD_LINE.exec(line);
    // A no chord ("-") left out beside a real chord loses nothing.
    if (!hidden || hidden[2] === '-' || notShown.has(`${hidden[1]} ${hidden[2]}`)) continue;
    notShown.add(`${hidden[1]} ${hidden[2]}`);
    notes.push({ kind: 'chordNotShown', bar: Number(hidden[1]), chord: hidden[2] });
  }
  const composer = score.composer ? headerValue(score.composer) : null;
  if (composer) head.splice(1, 0, `Author: ${composer}`);
  // The writer's own text marks ("Swing", "v1.1 fixed error in measure 17") as comments.
  const seen = new Set<string>();
  const comments = score.measures
    .flatMap((m) => m.texts)
    .filter((t) => (seen.has(t) ? false : (seen.add(t), true)))
    .map((t) => `# ${headerValue(t)}`);
  if (pickupChords.length > 0) comments.unshift(`# Pickup: ${pickupChords.join(' ')}`);

  return {
    title: title || null,
    composer,
    key,
    tempoBpm: score.tempoBpm,
    time,
    part,
    barstock: [...head, '', ...comments, ...(comments.length > 0 ? [''] : []), ...body].join('\n'),
    notes: uniqueNotes(notes),
  };
}
