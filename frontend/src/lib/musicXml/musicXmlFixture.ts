// Builds small MusicXML documents for tests. Synthetic on purpose: no real
// tune or lyric is kept in the repo.

export interface FixtureChord {
  /** Root as "D", "F#", "Bb"; null for no chord. */
  root: string | null;
  kind?: string;
  /** Degrees as [value, alter], or [value, alter, degree-type] ("add" when left out). */
  degrees?: ([number, number] | [number, number, 'add' | 'alter' | 'subtract'])[];
  bass?: string;
  /** The content of `<inversion>`: 1 for first inversion; a string to write one that is no number. */
  inversion?: number | string;
  /** Quarter notes from the bar's start, in steps of 0.25 (a bar with a beat that is no multiple of 0.5 is written in sixteenths). */
  beat?: number;
  /** A chord written as a scale number (`<numeral>`) in place of a root. */
  numeral?: string;
  /** A chord written as a function (`<function>`, "V") in place of a root. */
  function?: string;
  /** With `root: null`, the chord's shown text (`<kind text="...">none</kind>` on a root shown as nothing). */
  text?: string;
  /** A polychord's lower chord, written in the same `<harmony>` after this one. */
  under?: { root: string; kind?: string; bass?: string };
  /** With a root, a `text` attribute on `<kind>`; its content stays `kind` (give `kind: ''` for none). */
  kindText?: string;
}

export interface FixtureBar {
  chords?: FixtureChord[];
  /** Words per verse name, one syllable per quarter note: "sun-" begins a word. */
  lyrics?: Record<string, string[]>;
  forward?: boolean;
  backward?: boolean | number;
  /** Ending numbers that start here, one entry per `<ending type="start">`. */
  endingStart?: string[];
  endingStop?: string;
  rehearsal?: string;
  boxed?: string;
  words?: string;
  time?: [number, number];
  /** Quarter notes in the bar when it is short (a pickup). */
  quarters?: number;
  /** Quarter notes from the bar's start: everything before it is written as rests, everything from it on as notes. */
  soundFrom?: number;
  implicit?: boolean;
  sound?: string;
  /** A key signature that starts on this bar (not the first). */
  fifths?: number;
  mode?: 'major' | 'minor';
  /** The key signature on this bar is written with no `<mode>`. */
  noMode?: boolean;
  /** A transposition that starts on this bar (not the first): an instrument change. */
  transpose?: { chromatic: number; diatonic?: number; octave?: number };
  /** A transposition that starts partway through this bar, at `beat` quarter notes. */
  midTranspose?: { beat: number; chromatic: number; diatonic?: number };
}

export interface FixtureScore {
  title?: string;
  composer?: string;
  movementTitle?: string;
  /** Page credits, each with its `credit-type` and its words. */
  credits?: { type: string; words: string }[];
  fifths?: number;
  mode?: 'major' | 'minor';
  /** The first key signature is written with no `<mode>`. */
  noMode?: boolean;
  transpose?: { chromatic: number; diatonic?: number; octave?: number };
  tempo?: number;
  time?: [number, number];
  bars: FixtureBar[];
  root?: 'score-partwise' | 'score-timewise';
}

/** A bar needs sixteenth notes when a chord or its first sounding note sits off the half beat. */
const needsSixteenths = (bar: FixtureBar) =>
  !Number.isInteger((bar.soundFrom ?? 0) * 2) || (bar.chords ?? []).some((c) => !Number.isInteger((c.beat ?? 0) * 2));

function pitch(tag: 'root' | 'bass', name: string): string {
  const alter = name.endsWith('#') ? 1 : name.endsWith('b') && name.length > 1 ? -1 : 0;
  return `<${tag}><${tag}-step>${name[0]}</${tag}-step>${alter ? `<${tag}-alter>${alter}</${tag}-alter>` : ''}</${tag}>`;
}

function harmony(c: FixtureChord): string {
  if (c.numeral !== undefined) {
    return `<harmony><numeral><numeral-root>${c.numeral}</numeral-root></numeral><kind>${c.kind ?? 'major'}</kind></harmony>`;
  }
  if (c.function !== undefined) return `<harmony><function>${c.function}</function><kind>${c.kind ?? 'none'}</kind></harmony>`;
  const inversion = c.inversion === undefined ? '' : `<inversion>${c.inversion}</inversion>`;
  if (c.root === null && c.text !== undefined) {
    return `<harmony><root><root-step text="">C</root-step></root><kind text="${c.text}">none</kind>${inversion}</harmony>`;
  }
  // No chord with no shown text: a harmony with no root at all.
  const root = c.root === null ? '' : pitch('root', c.root);
  const kind = c.root === null ? 'none' : c.kind ?? 'major';
  const kindOpen = c.kindText === undefined ? '<kind>' : `<kind text="${c.kindText}">`;
  const degrees = (c.degrees ?? [])
    .map(([v, a, type]) => `<degree><degree-value>${v}</degree-value><degree-alter>${a}</degree-alter><degree-type>${type ?? 'add'}</degree-type></degree>`)
    .join('');
  const under = c.under
    ? `${pitch('root', c.under.root)}<kind>${c.under.kind ?? 'major'}</kind>${c.under.bass ? pitch('bass', c.under.bass) : ''}`
    : '';
  const open = c.under ? '<harmony arrangement="vertical">' : '<harmony>';
  return `${open}${root}${kindOpen}${kind}</kind>${inversion}${c.bass ? pitch('bass', c.bass) : ''}${degrees}${under}</harmony>`;
}

function lyric(verse: string, syllable: string, previous: string | undefined): string {
  const begins = syllable.endsWith('-');
  const continues = previous?.endsWith('-') ?? false;
  const syllabic = begins ? (continues ? 'middle' : 'begin') : continues ? 'end' : 'single';
  return `<lyric number="${verse}"><syllabic>${syllabic}</syllabic><text>${syllable.replace(/-$/, '')}</text></lyric>`;
}

export function musicXmlFixture(score: FixtureScore): string {
  const time = score.time ?? [4, 4];
  // Divisions per quarter note: 2 writes an eighth as 1; 4 is for a score with a bar in sixteenths.
  const divisions = score.bars.some(needsSixteenths) ? 4 : 2;
  let current = time;
  const measures = score.bars.map((bar, index) => {
    if (bar.time) current = bar.time;
    const quarters = bar.quarters ?? (current[0] * 4) / current[1];
    const out: string[] = [];
    if (bar.forward || bar.endingStart) {
      const endings = (bar.endingStart ?? []).map((n) => `<barline location="left"><ending number="${n}" type="start"/></barline>`);
      if (bar.forward) out.push('<barline location="left"><repeat direction="forward"/></barline>');
      out.push(...endings);
    }
    if (index === 0 || bar.time || bar.transpose || bar.fifths !== undefined) {
      out.push('<attributes>');
      if (index === 0) out.push(`<divisions>${divisions}</divisions>`);
      if (index === 0 || bar.fifths !== undefined) {
        const mode = (index === 0 ? score.mode : bar.mode ?? score.mode) ?? 'major';
        const noMode = index === 0 ? score.noMode : bar.noMode;
        out.push(`<key><fifths>${index === 0 ? score.fifths ?? 0 : bar.fifths}</fifths>${noMode ? '' : `<mode>${mode}</mode>`}</key>`);
      }
      if (index === 0 || bar.time) out.push(`<time><beats>${current[0]}</beats><beat-type>${current[1]}</beat-type></time>`);
      const transpose = index === 0 ? score.transpose : bar.transpose;
      if (transpose) {
        const d = transpose.diatonic;
        const octave = transpose.octave === undefined ? '' : `<octave-change>${transpose.octave}</octave-change>`;
        out.push(`<transpose>${d === undefined ? '' : `<diatonic>${d}</diatonic>`}<chromatic>${transpose.chromatic}</chromatic>${octave}</transpose>`);
      }
      out.push('</attributes>');
    }
    if (index === 0 && score.tempo) {
      out.push(`<direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempo}</per-minute></metronome></direction-type></direction>`);
    }
    if (bar.rehearsal) out.push(`<direction><direction-type><rehearsal>${bar.rehearsal}</rehearsal></direction-type></direction>`);
    if (bar.boxed) out.push(`<direction><direction-type><words enclosure="rectangle">${bar.boxed}</words></direction-type></direction>`);
    if (bar.words) out.push(`<direction><direction-type><words>${bar.words}</words></direction-type></direction>`);
    if (bar.sound) out.push(`<direction><direction-type><words>jump</words></direction-type><sound ${bar.sound}="yes"/></direction>`);

    // One note per half beat (per quarter of a beat in a bar that needs it), so a chord can sit on any of them.
    const chords = bar.chords ?? [];
    const perQuarter = needsSixteenths(bar) ? 4 : 2;
    const slots = Math.round(quarters * perQuarter);
    const soundFrom = Math.round((bar.soundFrom ?? 0) * perQuarter);
    const type = perQuarter === 4 ? '16th' : 'eighth';
    const duration = divisions / perQuarter;
    const verses = Object.entries(bar.lyrics ?? {});
    const mid = bar.midTranspose;
    for (let e = 0; e < slots; e += 1) {
      if (mid && Math.round(mid.beat * perQuarter) === e) {
        const d = mid.diatonic === undefined ? '' : `<diatonic>${mid.diatonic}</diatonic>`;
        out.push(`<attributes><transpose>${d}<chromatic>${mid.chromatic}</chromatic></transpose></attributes>`);
      }
      for (const c of chords) if (Math.round((c.beat ?? 0) * perQuarter) === e) out.push(harmony(c));
      if (e < soundFrom) {
        out.push(`<note><rest/><duration>${duration}</duration><voice>1</voice><type>${type}</type></note>`);
        continue;
      }
      const words =
        e % perQuarter === 0
          ? verses.map(([verse, list]) => (list[e / perQuarter] ? lyric(verse, list[e / perQuarter], list[e / perQuarter - 1]) : '')).join('')
          : '';
      out.push(`<note><pitch><step>C</step><octave>4</octave></pitch><duration>${duration}</duration><voice>1</voice><type>${type}</type>${words}</note>`);
    }
    if (bar.backward || bar.endingStop) {
      const ending = bar.endingStop ? `<ending number="${bar.endingStop}" type="stop"/>` : '';
      const times = typeof bar.backward === 'number' ? ` times="${bar.backward}"` : '';
      const repeat = bar.backward ? `<repeat direction="backward"${times}/>` : '';
      out.push(`<barline location="right">${ending}${repeat}</barline>`);
    }
    return `<measure number="${index + 1}"${bar.implicit ? ' implicit="yes"' : ''}>${out.join('')}</measure>`;
  });

  const root = score.root ?? 'score-partwise';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<${root} version="3.0">`,
    score.title === undefined ? '' : `<work><work-title>${score.title}</work-title></work>`,
    score.movementTitle === undefined ? '' : `<movement-title>${score.movementTitle}</movement-title>`,
    score.composer ? `<identification><creator type="composer">${score.composer}</creator></identification>` : '',
    ...(score.credits ?? []).map((c) => `<credit page="1"><credit-type>${c.type}</credit-type><credit-words>${c.words}</credit-words></credit>`),
    '<part-list><score-part id="P1"><part-name>Lead</part-name></score-part></part-list>',
    `<part id="P1">${measures.join('')}</part>`,
    `</${root}>`,
  ].join('');
}
