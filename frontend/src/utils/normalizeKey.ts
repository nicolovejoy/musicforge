import { normalizeKeyToApi } from './keyConvert';

/**
 * Convert any stored key spelling to the mode-free API root the backend's
 * `concert_key` parameter takes (am → a, Bb → bf, C# → cs).
 *
 * Delegates to the tolerant reader (#240) so word forms ('F min') and Unicode
 * accidentals also land on a valid key, then drops the mode: VALID_KEYS on the
 * backend carries no minor forms, and the render path transposes by pitch.
 */
export function normalizeKey(key: string): string {
  const normalized = normalizeKeyToApi(key);
  return normalized.length > 1 && normalized.endsWith('m')
    ? normalized.slice(0, -1)
    : normalized;
}
