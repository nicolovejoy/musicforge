// A read MusicXML part as a BarStock score: concert pitch, repeats unfolded,
// each verse under its pass. It builds the form shape the chords view uses
// (lib/coreForm.ts) and writes it with the same projection, so an imported
// chart and a catalog chart's chords view lay bars out one way. Pure.

import type { CoreForm, FormHarmony, FormMeasure } from '@/lib/coreForm';
import { formToBarstock } from '@/lib/formProjectionLogic';
import { chordQuality, concertFifths, keyName, pitchName, transposePitch } from './musicXmlChords';
import { readForm } from './musicXmlForm';
import type { ReadHarmony, ReadScore } from './musicXmlRead';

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
  | { kind: 'jumpNotRead'; bar: number };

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

/** A header value on one line, with nothing a chart would read as markup. */
const headerValue = (value: string) => value.replace(/\s+/g, ' ').trim();

export function musicXmlToBarstock(score: ReadScore, fallbackTitle = ''): ImportedScore {
  const notes: ImportNote[] = [];
  const chromatic = score.transpose?.chromatic ?? 0;
  const diatonic = score.transpose?.diatonic ?? null;
  const fifths = concertFifths(score.fifths, chromatic);
  const key = keyName(fifths, score.mode);
  const flats = fifths <= 0;
  const part = score.transpose ? transposePitch('C', 0, chromatic, diatonic, true) : null;
  if (part) notes.push({ kind: 'transposedPart', part });

  const concert = (step: string, alter: number) =>
    score.transpose ? transposePitch(step, alter, chromatic, diatonic, flats) : pitchName(step, alter);

  const harmony = (h: ReadHarmony, bar: number): FormHarmony => {
    if (h.step === null) return { at: h.at, root: null, kind: 'none', text: 'N.C.' };
    const root = concert(h.step, h.alter);
    const { quality, exact } = chordQuality(h.kind, h.degrees);
    const out: FormHarmony = { at: h.at, root, kind: h.kind, text: quality };
    if (h.bass) out.bass = concert(h.bass.step, h.bass.alter);
    const token = root + quality + (out.bass ? `/${out.bass}` : '');
    if (!exact) notes.push({ kind: 'chordSimplified', bar, chord: token });
    return out;
  };

  // Verses are named by the file ("part1verse2"); the form numbers them 1, 2, 3 as met.
  const verseNumber = new Map(score.verses.map((name, i) => [name, i + 1]));

  const measures: FormMeasure[] = score.measures.map((m) => {
    const lyrics: FormMeasure['lyrics'] = {};
    for (const [name, syllables] of Object.entries(m.lyrics)) {
      lyrics[String(verseNumber.get(name) ?? 1)] = syllables;
    }
    const out: FormMeasure = { n: m.n, harmony: m.harmonies.map((h) => harmony(h, m.n)), lyrics };
    if (m.len !== null) out.len = m.len;
    return out;
  });

  const time = score.time ?? '4/4';
  for (const m of score.measures) {
    if (m.time !== null && m.time !== time) notes.push({ kind: 'timeChange', bar: m.n });
    if (m.jump) notes.push({ kind: 'jumpNotRead', bar: m.n });
  }

  const form = readForm(score.measures);
  notes.push(...form.notes);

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
    sections: score.measures.flatMap((m) => (m.section !== null ? [{ measure: m.n, names: [m.section] }] : [])),
    form: form.repeats,
    texts: [],
    afterText: [],
    resolved: true,
    unresolved: [],
    order: form.order,
  };

  // The projection writes Title, Key, Tempo and Time, a blank line, then the bars.
  const lines = formToBarstock(coreForm, { lyrics: true }).split('\n');
  const blank = lines.indexOf('');
  const head = lines.slice(0, blank < 0 ? lines.length : blank);
  const body = blank < 0 ? [] : lines.slice(blank + 1);
  const composer = score.composer ? headerValue(score.composer) : null;
  if (composer) head.splice(1, 0, `Author: ${composer}`);
  // The writer's own text marks ("Swing", "v1.1 fixed error in measure 17") as comments.
  const seen = new Set<string>();
  const comments = score.measures
    .flatMap((m) => m.texts)
    .filter((t) => (seen.has(t) ? false : (seen.add(t), true)))
    .map((t) => `# ${headerValue(t)}`);

  return {
    title: title || null,
    composer,
    key,
    tempoBpm: score.tempoBpm,
    time,
    part,
    barstock: [...head, '', ...comments, ...(comments.length > 0 ? [''] : []), ...body].join('\n'),
    notes,
  };
}
