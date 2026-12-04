import type { PrintCell } from './printChartModel';

/**
 * The words of some bars as one running line (the chords view, Nico
 * 2026-12-03: a row's chords stand on the beat grid and its words read
 * beneath as a sentence, at one size, not under their chords).
 *
 * Fragments are joined with a space, or with none where the cell continues
 * the one before (`noLeadingSpace`: a caret inside a word). A word part held
 * over an empty slot was written `cra-` for the aligned line (`lyricsLine`,
 * formProjectionLogic.ts); in running text it rejoins the rest of its word.
 * A part left open at the end of the line keeps its hyphen.
 */
export function runningWords(bars: PrintCell[][]): string {
  let out = '';
  for (const cell of bars.flat()) {
    const text = cell.text.trim();
    if (!text) continue;
    if (!out) out = text;
    else if (out.endsWith('-') && out.length > 1 && /\p{L}/u.test(out[out.length - 2])) out = out.slice(0, -1) + text;
    else out += (cell.noLeadingSpace ? '' : ' ') + text;
  }
  return out;
}

/** `bars` in runs of `barsPerRow`, as the grid draws them; one run when no count is given. */
export function gridRows<T>(bars: T[], barsPerRow?: number): T[][] {
  if (!barsPerRow || !Number.isFinite(barsPerRow) || barsPerRow < 1) return bars.length ? [bars] : [];
  const n = Math.floor(barsPerRow);
  const out: T[][] = [];
  for (let i = 0; i < bars.length; i += n) out.push(bars.slice(i, i + n));
  return out;
}
