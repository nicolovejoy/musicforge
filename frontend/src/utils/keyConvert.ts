// Convert between API keys (bf, fsm) and ASCII display keys (Bb, F#m)
// for the .musicforge.json setlist interchange format.
//
// ASCII uses Bb/F# (not Unicode B♭/F♯) for text editor compatibility.
//
// `normalizeKeyToApi` is the tolerant-read helper for #240 phase 1: a stored
// key may hold API form ('ef'), chart form ('Eb') or a barstock word form
// ('F min'), because both viewers write to the same fields. Every read
// boundary routes through it so the rest of the app sees one spelling.
// Display stays chart form — this is a storage decision, not a UI one.

const API_TO_ASCII: Record<string, string> = {
  c: 'C', cs: 'C#', df: 'Db', d: 'D', ds: 'D#', ef: 'Eb',
  e: 'E', f: 'F', fs: 'F#', gf: 'Gb', g: 'G', gs: 'G#',
  af: 'Ab', a: 'A', as: 'A#', bf: 'Bb', b: 'B',
};

const ASCII_TO_API: Record<string, string> = {
  'C': 'c', 'C#': 'cs', 'Db': 'df', 'D': 'd', 'D#': 'ds', 'Eb': 'ef',
  'E': 'e', 'F': 'f', 'F#': 'fs', 'Gb': 'gf', 'G': 'g', 'G#': 'gs',
  'Ab': 'af', 'A': 'a', 'A#': 'as', 'Bb': 'bf', 'B': 'b',
};

/** Convert API key to ASCII display key. 'bf' -> 'Bb', 'fsm' -> 'F#m' */
export function apiKeyToAscii(apiKey: string): string {
  const isMinor = apiKey.endsWith('m');
  const root = isMinor ? apiKey.slice(0, -1) : apiKey;
  const ascii = API_TO_ASCII[root];
  if (!ascii) return apiKey; // unknown, return as-is
  return isMinor ? ascii + 'm' : ascii;
}

/** Convert ASCII display key to API key. 'Bb' -> 'bf', 'F#m' -> 'fsm' */
export function asciiKeyToApi(asciiKey: string): string {
  const trimmed = asciiKey.trim();
  const isMinor = trimmed.endsWith('m');
  const root = isMinor ? trimmed.slice(0, -1) : trimmed;
  const api = ASCII_TO_API[root];
  if (!api) return trimmed.toLowerCase(); // best effort
  return isMinor ? api + 'm' : api;
}

// --- Tolerant read normalization (#240) ---

const WORD_MODE_RE = /\s*(minor|min|major|maj)$/i;

/** Trim surrounding space and fold Unicode accidentals to ASCII. 'E♭ ' -> 'Eb' */
function foldAccidentals(key: string): string {
  return key.trim().replace(/♭/g, 'b').replace(/♯/g, '#');
}

/** Drop every trailing occurrence of `ch` (mirrors Python's str.rstrip). */
function stripTrailing(s: string, ch: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === ch) end -= 1;
  return s.slice(0, end);
}

/** The API-form root of any spelling, mode dropped. 'Ebm' -> 'ef', 'F min' -> 'f' */
function rootToApi(key: string): string {
  const base = stripTrailing(foldAccidentals(key).replace(WORD_MODE_RE, ''), 'm');
  if (ASCII_TO_API[base]) return ASCII_TO_API[base];
  const lower = base.toLowerCase();
  if (API_TO_ASCII[lower]) return lower;
  let k = lower.replace('#', 's');
  if (k.length === 2 && k[1] === 'b') k = k[0] + 'f'; // 'eb' -> 'ef', 'bb' -> 'bf'
  if (API_TO_ASCII[k]) return k;
  return lower; // unknown root: lowercased, never garbage
}

/**
 * Normalize any stored key spelling to the canonical API form, preserving mode.
 *
 * Accepts API form ('ef', 'efm'), chart form ('Eb', 'Ebm'), lowercased chart
 * form ('eb'), Unicode accidentals ('E♭m'), word forms ('F min', 'Bb major')
 * and padded values. An unrecognized root comes back lowercased with its mode
 * intact rather than as a mangled key. Idempotent, so a read boundary may
 * normalize a value that an inner decoder already normalized.
 *
 * Mirrors `normalize_lily_key` (transpose_chart.py) and
 * `KeyConvert.normalizeToAPI` (the retired iOS app). Contract fixture:
 * tests/fixtures/key-form-contracts.json.
 */
export function normalizeKeyToApi(key: string): string {
  const folded = foldAccidentals(key);
  const wordless = folded.replace(WORD_MODE_RE, '');
  const word = folded.slice(wordless.length).trim().toLowerCase();
  const isMinor =
    word === 'minor' || word === 'min' ||
    (word === '' && wordless.length > 1 && wordless.endsWith('m'));
  const root = rootToApi(folded);
  return isMinor ? `${root}m` : root;
}

// --- LilyPond notation conversion ---
// LilyPond uses "bf," (with octave mark) where API uses "bf".
// Octave marks: ,,, = very low, , = low, (none) = middle, ' = high, '' = very high

// API key to LilyPond pitch (without octave mark)
const API_TO_LILYPOND: Record<string, string> = {
  c: 'c', cs: 'cis', df: 'des', d: 'd', ds: 'dis', ef: 'ees',
  e: 'e', f: 'f', fs: 'fis', gf: 'ges', g: 'g', gs: 'gis',
  af: 'aes', a: 'a', as: 'ais', bf: 'bes', b: 'b',
};

const LILYPOND_TO_API: Record<string, string> = {
  c: 'c', cis: 'cs', des: 'df', d: 'd', dis: 'ds', ees: 'ef',
  e: 'e', f: 'f', fis: 'fs', ges: 'gf', g: 'g', gis: 'gs',
  aes: 'af', a: 'a', ais: 'as', bes: 'bf', b: 'b',
};

/** Convert API key to LilyPond whatKey notation. 'bf' -> 'bes', 'fsm' -> 'fis' */
export function apiKeyToLilypond(apiKey: string): string {
  const isMinor = apiKey.endsWith('m');
  const root = isMinor ? apiKey.slice(0, -1) : apiKey;
  return API_TO_LILYPOND[root] ?? root;
}

/** Convert LilyPond whatKey to API key. 'bes,' -> 'bf', 'fis' -> 'fs' */
export function lilypondKeyToApi(lpKey: string): string {
  // Strip octave marks (commas and apostrophes)
  const pitch = lpKey.replace(/[,']+$/, '');
  return LILYPOND_TO_API[pitch] ?? pitch;
}
