import type { Measure } from '@/types/songwriter';
import { splitEvenlyByWords } from '@/components/songwriterHelpers';

export interface AlignedLyricSlot {
  /** Lyric text aligned under this slot ('' when no fragment reaches it). */
  fragment: string;
  /** Caret dot count ("^. words") — beat-offset within the bar; 0 when absent. */
  dots: number;
  /** True when this fragment continues directly from whatever precedes it
   *  (the previous slot, or the line's leading text) with NO space between
   *  them — a caret landing mid-word ("at^tention") or immediately before
   *  punctuation ("alone^, ^there"). Derived from whether the RAW
   *  (untrimmed) text on either side of the caret had whitespace there: if
   *  neither side did, the author split mid-word/mid-punctuation on
   *  purpose and a rendered space would be wrong (#258 bug: "at tention").
   *  Only meaningful for caret-aligned lyrics — the interactive grid view
   *  (chartRendering.tsx ChordLyricPair) never needs this signal, since its
   *  layout is positional slots, not concatenated text. */
  noLeadingSpace: boolean;
}

export interface AlignedLyricLine {
  /** Text before the first caret in a caret-aligned lyric (no chord above it).
   *  '' for evenly-split (non-caret) lyrics — there's nothing before slot 0. */
  leading: string;
  slots: AlignedLyricSlot[];
}

interface Seg {
  fragment: string;
  dots: number;
  noLeadingSpace: boolean;
}

const DOT_PATTERN = /^(\.+)\s+(.*)/;
const endsWithSpace = (s: string) => /\s$/.test(s);
const startsWithSpace = (s: string) => /^\s/.test(s);

/**
 * Align a lyric line's text to a bars line's chord slots. Extracted from
 * ChordLyricPair (chartRendering.tsx) so the print renderers (#258) reuse the
 * exact same alignment the interactive viewer uses — one implementation, no
 * risk of the two drifting apart.
 *
 * Caret-aligned lyrics ("^Fly me ^to the ^moon") pin each fragment to its
 * chord; plain lyrics split evenly across all slots by word count. Excess
 * caret fragments beyond the slot count merge into the last slot (#129) —
 * joined using each boundary's own noLeadingSpace signal, not a hardcoded
 * space, so a mid-word split inside the merged overflow still renders
 * joined; fewer fragments than slots pad with ''.
 */
export function alignLyricToSlots(measures: Measure[], lyric: string): AlignedLyricLine {
  const totalSlots = measures.reduce((sum, m) => sum + m.slots.length, 0);
  const hasCarets = lyric.includes('^');

  if (!hasCarets) {
    const aligned = splitEvenlyByWords(lyric, totalSlots);
    return {
      leading: '',
      // Even word-split fragments always break on word boundaries — never a
      // mid-word join.
      slots: aligned.map(fragment => ({ fragment, dots: 0, noLeadingSpace: false })),
    };
  }

  const rawParts = lyric.split('^');
  const leading = rawParts[0];

  const segs: Seg[] = [];
  for (let k = 1; k < rawParts.length; k++) {
    const raw = rawParts[k];
    const before = rawParts[k - 1];
    const dotMatch = raw.match(DOT_PATTERN);
    if (dotMatch) {
      // Dot markers denote a beat-offset attack ("^. words"), not a
      // mid-word split — always a new word, never joined.
      segs.push({ fragment: dotMatch[2], dots: dotMatch[1].length, noLeadingSpace: false });
    } else {
      // Nothing precedes (before === '') means this is the first caret on a
      // line that starts with '^' — there's no leading text to join, so the
      // flag is moot; default it false rather than whatever the empty-string
      // whitespace check would coincidentally produce.
      const noLeadingSpace = before !== '' && !endsWithSpace(before) && !startsWithSpace(raw);
      segs.push({ fragment: raw.trim(), dots: 0, noLeadingSpace });
    }
  }

  // Excess caret fragments beyond the slot count merge into the last slot
  // instead of being silently dropped (#129).
  let slots: Seg[];
  if (totalSlots > 0 && segs.length > totalSlots) {
    const head = segs.slice(0, totalSlots - 1);
    const tail = segs.slice(totalSlots - 1);
    const mergedFragment = tail
      .map((s, i) => (i > 0 ? (s.noLeadingSpace ? s.fragment : ' ' + s.fragment) : s.fragment))
      .join('');
    slots = [...head, { fragment: mergedFragment, dots: tail[0].dots, noLeadingSpace: tail[0].noLeadingSpace }];
  } else {
    slots = segs;
  }

  while (slots.length < totalSlots) {
    slots.push({ fragment: '', dots: 0, noLeadingSpace: false });
  }

  return { leading, slots };
}

/**
 * Join an aligned lyric line back into one flowing text row (#267 lyrics-only
 * mode). The slot layout exists to position lyrics under chords; with chords
 * hidden there is nothing to align against, so the flow row is the display
 * form. Honors each fragment's noLeadingSpace signal so mid-word caret splits
 * ("at^tention") re-join without a space.
 */
export function flowLyricText(leading: string, slots: AlignedLyricSlot[]): string {
  let out = leading.trim();
  for (const s of slots) {
    const frag = s.fragment.trim();
    if (!frag) continue;
    if (!out) out = frag;
    else out += s.noLeadingSpace ? frag : ' ' + frag;
  }
  return out.replace(/\s+/g, ' ');
}
