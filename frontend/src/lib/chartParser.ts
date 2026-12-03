import type { ParsedChart, ChartSection, ChartLine, ChordWarning, Slot, Annotation } from '@/types/songwriter';
import { parseChartCore } from './barstockCore';

const HEADER_PATTERN = /^(title|author|key|tempo|time)\s*:\s*(.+)$/i;
const SECTION_PATTERN = /^\[(.+)\]$/;
const BAR_PATTERN = /\|/;

// --- Transposition ---

const CHROMATIC_FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const CHROMATIC_SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Per-key chromatic spelling: diatonic sharps/flats are preserved, chromatic
// alterations use the conventional jazz spelling (flats for chromatic descents).
//                              C    .    D    .    E    F    .    G    .    A    .    B
// Each row: diatonic sharps stay sharp; chromatic notes use flats for readability.
const KEY_CHROMATIC: Record<string, string[]> = {
  'C':  ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'],   // 0 sharps
  'G':  ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],   // 1#: F#
  'D':  ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],   // 2#: F# C#
  'A':  ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'],   // 3#: F# C# G#
  'E':  CHROMATIC_SHARPS,                                                        // 4+#
  'B':  CHROMATIC_SHARPS,
  'F#': CHROMATIC_SHARPS,
  'C#': CHROMATIC_SHARPS,
};

function chromaticForKey(key: string): string[] {
  const base = key.replace(/m$/, '');
  // Check explicit mapping first
  if (KEY_CHROMATIC[base]) return KEY_CHROMATIC[base];
  // Flat keys and anything else default to flat chromatic
  return CHROMATIC_FLATS;
}

const NOTE_TO_SEMITONE: Record<string, number> = {
  'C': 0, 'B#': 0,
  'C#': 1, 'Db': 1,
  'D': 2,
  'D#': 3, 'Eb': 3,
  'E': 4, 'Fb': 4,
  'F': 5, 'E#': 5,
  'F#': 6, 'Gb': 6,
  'G': 7,
  'G#': 8, 'Ab': 8,
  'A': 9,
  'A#': 10, 'Bb': 10,
  'B': 11, 'Cb': 11,
};

/**
 * Transpose a chord symbol from one key to another.
 * Handles root + quality (e.g. "Cmaj7"), bass notes (e.g. "C/E"), and repeat signs ("%").
 */
export function transposeChord(chord: string, fromKey: string, toKey: string): string {
  if (!chord || chord === '%' || chord === '-') return chord;

  const rootMatch = chord.match(/^([A-G][b#]?)/);
  if (!rootMatch) return chord;

  const root = rootMatch[1];
  const rest = chord.slice(root.length);

  const fromBase = fromKey.replace(/m$/, '');
  const toBase = toKey.replace(/m$/, '');

  const fromSemitone = NOTE_TO_SEMITONE[fromBase] ?? 0;
  const toSemitone = NOTE_TO_SEMITONE[toBase] ?? 0;
  const delta = (toSemitone - fromSemitone + 12) % 12;

  if (delta === 0) return chord;

  const rootSemitone = NOTE_TO_SEMITONE[root];
  if (rootSemitone === undefined) return chord;

  const chromatic = chromaticForKey(toKey);
  const newRoot = chromatic[(rootSemitone + delta) % 12];

  // Transpose bass note if present (e.g. /E in Cmaj7/E)
  const bassMatch = rest.match(/^(.*\/)([A-G][b#]?)(.*)$/);
  if (bassMatch) {
    const [, beforeBass, bass, afterBass] = bassMatch;
    const bassSemitone = NOTE_TO_SEMITONE[bass];
    if (bassSemitone !== undefined) {
      const newBass = chromatic[(bassSemitone + delta) % 12];
      return newRoot + beforeBass + newBass + afterBass;
    }
  }

  return newRoot + rest;
}

/**
 * Transpose all chords in raw chart text and update the Key: header.
 */
export function transposeContent(content: string, fromKey: string, toKey: string): string {
  return content.split('\n').map(line => {
    // Update Key: header
    if (/^\s*key\s*:/i.test(line)) {
      return line.replace(/^(\s*key\s*:\s*).+$/i, `$1${toKey}`);
    }
    // Transpose chords in bar lines (handles multiple chords per cell)
    if (line.includes('|')) {
      return line.replace(/([A-G][b#]?[^\s|]*)/g, chord =>
        transposeChord(chord, fromKey, toKey)
      );
    }
    return line;
  }).join('\n');
}

/**
 * Parse header fields from raw chart text.
 * Returns { title, key, tempo, timeSignature } with defaults for missing fields.
 */
export function parseHeaderFields(content: string): {
  title: string;
  author: string;
  key: string;
  tempo: number | null;
  timeSignature: string;
} {
  const result = { title: '', author: '', key: '', tempo: null as number | null, timeSignature: '4/4' };

  for (const line of content.split('\n')) {
    const match = line.trim().match(HEADER_PATTERN);
    if (!match) continue;

    const [, field, value] = match;
    const v = value.trim();

    switch (field.toLowerCase()) {
      case 'title':
        result.title = v;
        break;
      case 'author':
        result.author = v;
        break;
      case 'key':
        // Normalize "C minor" -> "Cm", "Bb major" -> "Bb"
        result.key = v
          .replace(/\s*(minor|min)$/i, 'm')
          .replace(/\s*(major|maj)$/i, '');
        break;
      case 'tempo':
        result.tempo = parseInt(v, 10) || null;
        break;
      case 'time':
        result.timeSignature = v;
        break;
    }
  }

  return result;
}

// --- Section chord inheritance ---

/**
 * Extract the parent label from a section name.
 * "[1.1]" → "1"; "[1]" → null
 */
function parentLabel(name: string): string | null {
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx === -1) return null;
  return name.slice(0, dotIdx);
}

/**
 * Post-process sections to fill inheritedChords for sections that repeat a label
 * without defining their own bar lines.
 */
function applyInheritance(sections: ChartSection[]): ChartSection[] {
  const chordDefs = new Map<string, ChartLine[]>();

  return sections.map(section => {
    const bars = section.lines.filter(l => l.type === 'bars');
    const hasBars = bars.length > 0;

    if (hasBars) {
      chordDefs.set(section.name, bars);
      return section;
    }

    const inherited =
      chordDefs.get(section.name) ??
      (parentLabel(section.name) ? chordDefs.get(parentLabel(section.name)!) : undefined);

    if (inherited) {
      return { ...section, inheritedChords: inherited };
    }

    return section;
  });
}

// --- Chord validation ---

const VALID_QUALITIES = new Set([
  '', 'maj', 'M', 'm', 'min', '-',
  'dim', '°', 'o', 'dim7', '°7',
  'aug', '+', '+5', '(#5)',
  '7', 'maj7', 'M7', 'Δ7', '^7',
  'm7', 'min7', '-7',
  'm7b5', 'ø7', 'ø',
  'mM7', 'm(maj7)',
  '9', 'maj9', 'm9',
  '11', 'maj11', 'm11',
  '13', 'maj13', 'm13',
  'add9', 'add11', 'add2',
  'sus2', 'sus4', '7sus4',
  '7b5', '7b9', '7b13',
  '7#5', '7#9', '7#11',
  '7b9#11', '7#5b9',
  '6', 'm6',
]);

function validateQuality(quality: string): { valid: boolean; suggestion?: string } {
  if (VALID_QUALITIES.has(quality)) return { valid: true };

  // Heuristic: quality starts with [b#][0-9] → prepend '7'
  if (/^[b#][0-9]/.test(quality)) {
    const fixed = '7' + quality;
    if (VALID_QUALITIES.has(fixed)) return { valid: false, suggestion: fixed };
  }

  // Heuristic: 'bz' typo → 'b5'
  if (quality.includes('bz')) {
    const fixed = quality.replace('bz', 'b5');
    if (VALID_QUALITIES.has(fixed)) return { valid: false, suggestion: fixed };
  }

  return { valid: false };
}

/**
 * Split a chord symbol into display parts with Unicode accidentals.
 * Root and bass accidentals become ♭/♯; quality string is unchanged.
 */
export function prettyChord(chord: string): { root: string; quality: string; bass?: string } {
  if (!chord || chord === '%' || chord === '-') return { root: chord, quality: '' };

  // Normalize Unicode accidentals to ASCII before matching
  chord = chord.replace(/♭/g, 'b').replace(/♯/g, '#');

  const rootMatch = chord.match(/^([A-G][b#]?)/);
  if (!rootMatch) return { root: chord, quality: '' };

  const rawRoot = rootMatch[1];
  const rest = chord.slice(rawRoot.length);
  const root = rawRoot.replace('b', '♭').replace('#', '♯');

  let quality = rest;
  let bass: string | undefined;

  const lastSlash = rest.lastIndexOf('/');
  if (lastSlash !== -1) {
    const potentialBass = rest.slice(lastSlash + 1);
    const bassMatch = potentialBass.match(/^([A-G][b#]?)$/);
    if (bassMatch) {
      quality = rest.slice(0, lastSlash);
      bass = bassMatch[1].replace('b', '♭').replace('#', '♯');
    }
  }

  // Convert accidentals in quality (b5, #9, #11, etc.) to Unicode
  quality = quality.replace(/b(\d)/g, '♭$1').replace(/#(\d)/g, '♯$1');

  return { root, quality, bass };
}

export function validateChord(chord: string): ChordWarning | null {
  if (!chord || chord === '%' || chord === '-') return null;

  // Normalize Unicode accidentals to ASCII before matching
  chord = chord.replace(/♭/g, 'b').replace(/♯/g, '#');

  const rootMatch = chord.match(/^([A-G][b#]?)/);
  if (!rootMatch) {
    return { chord, message: `Unrecognized: "${chord}"`, suggestions: [] };
  }

  const root = rootMatch[1];
  let rest = chord.slice(root.length);

  // Strip bass note: find last '/'
  let bassRoot = '';
  const lastSlash = rest.lastIndexOf('/');
  if (lastSlash !== -1) {
    const potentialBass = rest.slice(lastSlash + 1);
    const bassMatch = potentialBass.match(/^([A-G][b#]?)(.*)$/);
    if (bassMatch) {
      const bassRootCandidate = bassMatch[1];
      const bassRemainder = bassMatch[2];
      // Validate bass root is a known note
      if (NOTE_TO_SEMITONE[bassRootCandidate] !== undefined && bassRemainder === '') {
        bassRoot = bassRootCandidate;
        rest = rest.slice(0, lastSlash);
      }
    }
  }

  const quality = rest;
  const result = validateQuality(quality);

  if (result.valid) return null;

  const suggestion = result.suggestion !== undefined
    ? root + result.suggestion + (bassRoot ? '/' + bassRoot : '')
    : undefined;

  return {
    chord,
    message: `Unrecognized: "${chord}"`,
    suggestions: suggestion ? [suggestion] : [],
  };
}

export function validateChartChords(chart: ParsedChart): ChordWarning[] {
  const warnings: ChordWarning[] = [];

  for (const section of chart.sections) {
    const allLines = [
      ...section.lines,
      ...(section.inheritedChords ?? []),
    ];
    for (const line of allLines) {
      if (line.type !== 'bars' || !line.chords) continue;
      for (const chord of line.chords) {
        const warning = validateChord(chord);
        if (warning) warnings.push(warning);
      }
    }
  }

  return warnings;
}

const ANNOTATION_PREFIXES: readonly [string, Annotation][] = [
  ['^', 'stop'], ['>', 'push'], ['\u25C7', 'hold'], ['\u25C6', 'hold'], ['*', 'hold'],
];

/** Parse a single chord token, stripping any annotation prefix. */
export function parseSlot(token: string): Slot {
  for (const [prefix, ann] of ANNOTATION_PREFIXES) {
    if (token.startsWith(prefix) && token.length > prefix.length) {
      return { chord: token.slice(prefix.length), annotation: ann };
    }
  }
  return { chord: token };
}

/**
 * Parse a full chart. Delegates to the canonical Rust core (barstock-core) when
 * its WASM build is loaded; falls back to the TS parser below until then / if it
 * fails to load. The two are proven byte-identical (scripts/barstock-parity.ts),
 * so the fallback is invisible. See #30.
 */
export function parseChart(content: string): ParsedChart {
  return parseChartCore(content) ?? parseChartTs(content);
}

/**
 * TS reference parser. Kept as the barstock-core fallback and the parity baseline.
 * Parse a full chart from raw text into a structured ParsedChart.
 */
export function parseChartTs(content: string): ParsedChart {
  const headers = parseHeaderFields(content);
  const lines = content.split('\n');
  const sections: ChartSection[] = [];

  let currentSection: ChartSection = { name: '', lines: [] };

  for (const raw of lines) {
    const trimmed = raw.trim();

    // Skip empty lines, comments, and header lines
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) continue;
    if (HEADER_PATTERN.test(trimmed)) continue;

    // Section marker
    const sectionMatch = trimmed.match(SECTION_PATTERN);
    if (sectionMatch) {
      // Push previous section if it has content
      if (currentSection.lines.length > 0 || currentSection.name) {
        sections.push(currentSection);
      }
      currentSection = { name: sectionMatch[1], lines: [] };
      continue;
    }

    // Stanza break
    if (trimmed === ';') {
      currentSection.lines.push({ type: 'break', content: ';' });
      continue;
    }

    // Bar line (contains |)
    if (BAR_PATTERN.test(trimmed)) {
      // A bar line reads "| bar1 | bar2 | ... |": splitting on '|' always
      // yields one empty segment before bar 1 and one after the last bar —
      // drop exactly those two wrapper segments. An INTERIOR empty segment
      // (adjacent pipes, e.g. the second bar in "|A||") is a real chordless
      // bar, not wrapper noise, and must survive: the old unconditional
      // `.filter(Boolean)` dropped it, which lost the bar's measure-width
      // and silently deleted any lyric paired with it (a chordless line
      // like "|||" collapsed to zero measures instead of two empty ones).
      const cells = trimmed.split('|').map(c => c.trim());
      if (cells[0] === '') cells.shift();
      if (cells[cells.length - 1] === '') cells.pop();
      const measures = cells.map(cell => {
        const tokens = cell.split(/\s+/).filter(Boolean);
        // A chordless bar still needs one slot to hold lyric-alignment
        // space — with zero slots there is nowhere for a paired lyric
        // fragment to land.
        return { slots: tokens.length > 0 ? tokens.map(parseSlot) : [{ chord: '' }] };
      });
      const chords = measures.flatMap(m => m.slots.map(s => s.chord));

      currentSection.lines.push({ type: 'bars', content: trimmed, measures, chords });
      continue;
    }

    // Everything else is lyrics
    currentSection.lines.push({ type: 'lyrics', content: trimmed });
  }

  // Push final section
  if (currentSection.lines.length > 0 || currentSection.name) {
    sections.push(currentSection);
  }

  return {
    ...headers,
    sections: applyInheritance(sections),
  };
}
