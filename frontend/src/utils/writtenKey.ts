import { apiKeyToAscii, normalizeKeyToApi } from './keyConvert';
import type { Transposition } from '@/types/catalog';

/**
 * Concert key → the key the player actually reads, in API form, mode intact.
 *
 * #397: this is `concert_to_written` (app.py:1217-1255) ported verbatim, so
 * the key chip, the browse-list key, the "Changing key" capsule and the
 * rendered PDF all agree. The two things it gets right that the old
 * `concertToWritten` did not:
 *
 *  1. **Spelling preference.** A flat-spelled concert key whose written key
 *     lands on a sharp slot (cs / fs) is mapped back to the flat. Without it,
 *     Db renders as C# — #33, Body and Soul.
 *  2. **Mode.** 'efm' + Bb is 'fm', not a dropped suffix.
 *
 * There is deliberately NO `transposition === 'C'` short-circuit: at interval
 * 0 the rule is the identity for every canonical root and additionally
 * canonicalises the non-canonical ones (gs→af, ds→ef, as→bf).
 *
 * One deliberate divergence from the backend: an unknown root comes back
 * NORMALIZED ('Zz' → 'zz') rather than raw. No known root can differ, so the
 * fixture is unaffected.
 *
 * iOS mirror: MusicForge/MusicForge/Utils/WrittenKey.swift.
 * Contract fixture: tests/fixtures/key-form-contracts.json (`written`,
 * `writtenMinor`).
 */

// Identical to backend KEYS_CHROMATIC (app.py:1104).
const CHROMATIC = ['c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b'];
const ENHARMONIC: Record<string, string> = { df: 'cs', gf: 'fs', ds: 'ef', as: 'bf', gs: 'af' };
const FLAT_INPUTS = new Set(['c', 'df', 'ef', 'f', 'gf', 'af', 'bf']);
const SHARP_TO_FLAT: Record<string, string> = { cs: 'df', fs: 'gf' };
// Semitones up from concert pitch to written pitch. C/Bb/Eb only — no F
// instrument exists in INSTRUMENTS.
const INTERVAL: Record<Transposition, number> = { C: 0, Bb: 2, Eb: 9 };

/**
 * An API-form major root moved up `semitones`, keeping the input's spelling
 * preference (a flat root never lands on cs/fs). null for an unknown root.
 * The one chromatic table: `writtenKey` reads through it, and so does
 * `shouldUseFlats` for a minor key's relative major (#764).
 */
export function transposeRoot(root: string, semitones: number): string | null {
  const lookup = ENHARMONIC[root] ?? root;
  const index = CHROMATIC.indexOf(lookup);
  if (index === -1) return null;
  const shifted = CHROMATIC[(((index + semitones) % 12) + 12) % 12];
  return FLAT_INPUTS.has(root) ? (SHARP_TO_FLAT[shifted] ?? shifted) : shifted;
}

export function writtenKey(concertKey: string, transposition: Transposition): string {
  const norm = normalizeKeyToApi(concertKey);
  if (!norm) return '';
  const isMinor = norm.length > 1 && norm.endsWith('m');
  const root = isMinor ? norm.slice(0, -1) : norm;
  const written = transposeRoot(root, INTERVAL[transposition]);
  if (written === null) return norm;
  return isMinor ? `${written}m` : written;
}

/**
 * The BarStock viewer's written key (#197): `writtenKey` in CHART form
 * ('F#m', 'Eb'), mode kept, sharps kept. One string feeds `transposeChord`
 * (chart form only; its spelling then follows `chromaticForKey` of this key:
 * sharps for G D A E B F# C#, flats otherwise) and `formatKey` for the key
 * chip and the page header, so the chip and the chords always agree. Goes
 * through `apiKeyToAscii`, never `lilyToChartKey`, which respells cs -> Db
 * and would make the chords spell flat under a chip that says C#. At `C` it
 * is the identity for every key the BarStock grid offers.
 */
export function writtenChartKey(concertViewKey: string, transposition: Transposition): string {
  const written = writtenKey(concertViewKey, transposition);
  return written ? apiKeyToAscii(written) : '';
}
