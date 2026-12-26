// Projects a Core's form file (lib/coreForm.ts) into BarStock chart text, so the
// BarStock viewer can draw a LilyPond chart as chords: one bar per played
// measure, four bars to a row, a label at each section, and with lyrics on each
// pass's words under its row, one caret per slot. Pure; no I/O.

import { lilyToChartKey } from '@/components/chartRendering';
import type { CoreForm, FormHarmony, FormMeasure, FormSyllable } from './coreForm';

export interface FormProjectionOptions {
  lyrics: boolean;
  /** A chord that sounds in the last half beat of a bar is written as a push on the next played bar's downbeat. */
  pushAcrossBar?: boolean;
  /** A bar with no chord, after a bar written with several chords, is written as the name of that bar's last chord,
   *  not `%`. (After a bar that ends on a no chord it is `-` with or without this option.) */
  nameHeldChord?: boolean;
}

/** An exact fraction of a whole note. */
interface Frac { n: number; d: number }

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) [x, y] = [y, x % y];
  return x || 1;
}

function frac(n: number, d: number): Frac {
  const sign = d < 0 ? -1 : 1;
  const g = gcd(n, d);
  return { n: (sign * n) / g, d: (sign * d) / g };
}

/** "0", "3", "3/8" as an exact fraction; null for anything else. */
function parseFrac(text: string | undefined | null): Frac | null {
  const match = text?.trim().match(/^(-?\d+)(?:\/(\d+))?$/);
  if (!match) return null;
  const d = match[2] ? Number(match[2]) : 1;
  if (d === 0) return null;
  return frac(Number(match[1]), d);
}

const sub = (a: Frac, b: Frac): Frac => frac(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Frac, k: number): Frac => frac(a.n * k, a.d);
/** floor(a / b) for positive b. */
const floorDiv = (a: Frac, b: Frac): number => Math.floor((a.n * b.d) / (a.d * b.n));
/** Sign of a - b. */
const cmp = (a: Frac, b: Frac): number => Math.sign(a.n * b.d - b.n * a.d);

/** The beat of the grid and the bar length a time signature gives. A half-note
 *  time (2/2, 3/2) is drawn on quarter-note beats: its chords change on them. */
function meter(time: string | null): { beat: Frac; bar: Frac } {
  const match = time?.trim().match(/^(\d+)\/(\d+)$/);
  const n = match ? Number(match[1]) : 4;
  const d = match ? Number(match[2]) : 4;
  if (!n || !d) return { beat: frac(1, 4), bar: frac(4, 4) };
  const compound = d === 8 && n > 3 && n % 3 === 0;
  return { beat: compound ? frac(3, 8) : d === 2 ? frac(1, 4) : frac(1, d), bar: frac(n, d) };
}

export function chordToken(h: FormHarmony): string {
  if (h.root === null) return '-';
  const name = h.text === null ? `${h.root}?` : h.root + h.text;
  return h.bass ? `${name}/${h.bass}` : name;
}

/** A bar as written: its slots, the offset each slot starts at (it covers up to
 *  the next slot's start, the last one to the end of the bar), and the chords
 *  left out for want of a beat. */
interface PlacedBar { slots: string[]; starts: Frac[]; hidden: string[] }

const ZERO = frac(0, 1);

/** How often a bar's slots are doubled at most to give two chords that meet on one slot a slot each. */
const MAX_DOUBLINGS = 2;

interface BarChord { token: string; at: Frac; nc: boolean }

/** The chords on a grid of `count` slots of `unit` each: a slot per chord, and the
 *  chords that found none. A chord in the second half of a slot is pushed onto the
 *  next one (never N.C., which takes the slot it sounds in). A chord on a slot
 *  keeps it: a chord pushed onto a taken slot is the one that has none. */
function placeOnGrid(chords: BarChord[], unit: Frac, count: number): { onSlot: (string | null)[]; left: string[] } {
  const onSlot: (string | null)[] = new Array(count).fill(null);
  const left: string[] = [];
  const pushed: { token: string; index: number }[] = [];
  for (const { token, at, nc } of chords) {
    const index = Math.min(Math.max(0, floorDiv(at, unit)), count - 1);
    const offset = sub(at, mul(unit, index));
    if (!nc && offset.n !== 0 && cmp(mul(offset, 2), unit) >= 0 && index + 1 < count) {
      pushed.push({ token, index: index + 1 });
    } else if (onSlot[index] === null) {
      onSlot[index] = token;
    } else {
      left.push(token);
    }
  }
  for (const { token, index } of pushed) {
    if (onSlot[index] === null) onSlot[index] = `>${token}`;
    else left.push(token);
  }
  return { onSlot, left };
}

/** The last chord of a bar written with more than one, without its push sign. Null for any
 *  other bar, and for a bar that ends on a no chord: the stop carries on into the next bar. */
function lastChordOfSeveral(slots: string[]): string | null {
  const written = slots.filter((s) => s !== '/');
  if (endsOnNoChord(slots)) return null;
  const chords = written.filter((s) => s !== '-' && s !== '%');
  return chords.length > 1 ? chords[chords.length - 1].replace(/^>/, '') : null;
}

/** Whether a bar as written ends on a no chord: nothing sounds over its bar line. */
function endsOnNoChord(slots: string[]): boolean {
  const written = slots.filter((s) => s !== '/');
  return written[written.length - 1] === '-';
}

/** `push`: a chord the bar before tied over the bar line, written on slot 0 as a push.
 *  `heldName`: what to write on a bar with no chord, in place of `%`: a chord's name, or `-`. */
function placeBar(
  measure: FormMeasure,
  time: string | null,
  chordBefore: boolean,
  push: FormHarmony | null = null,
  heldName: string | null = null,
): PlacedBar {
  if (measure.harmony.length === 0 && !push) {
    return { slots: [chordBefore ? (heldName ?? '%') : '-'], starts: [ZERO], hidden: [] };
  }

  const { beat, bar } = meter(time);
  const length = parseFrac(measure.len) ?? bar;

  // A chord that restates the one sounding before it in the bar is no new chord.
  const chords: BarChord[] = push ? [{ token: `>${chordToken(push)}`, at: ZERO, nc: false }] : [];
  const nameOf = (token: string) => token.replace(/^>/, '');
  for (const { h, at } of measure.harmony
    .map((h, i) => ({ h, i, at: parseFrac(h.at) ?? ZERO }))
    .sort((a, b) => cmp(a.at, b.at) || a.i - b.i)) {
    const token = chordToken(h);
    if (chords.length > 0 && nameOf(chords[chords.length - 1].token) === token) continue;
    chords.push({ token, at, nc: h.root === null });
  }

  // Each beat split in two until every chord has a slot, at most MAX_DOUBLINGS
  // times; failing that, the grid that leaves out the fewest chords.
  let best: { unit: Frac; onSlot: (string | null)[]; left: string[] } | null = null;
  for (let doublings = 0; doublings <= MAX_DOUBLINGS; doublings += 1) {
    const unit = frac(beat.n, beat.d * 2 ** doublings);
    const placed = { unit, ...placeOnGrid(chords, unit, Math.max(1, floorDiv(length, unit))) };
    if (!best || placed.left.length < best.left.length) best = placed;
    if (placed.left.length === 0) break;
  }
  const { unit, onSlot, left: hidden } = best!;
  const count = onSlot.length;

  const held = onSlot.flatMap((t, i) => (t === null ? [] : [i]));
  const first = held[0];
  const slots = onSlot.map((t, i) => t ?? (i < first && !chordBefore ? '-' : '/'));

  // A pushed chord keeps every slot: in a shortened bar its slot would no
  // longer be one beat, and the push would read as a different anticipation.
  const pushed = slots.some((s) => s.startsWith('>'));
  if (held.length === 1 && first === 0) return { slots: [slots[0]], starts: [ZERO], hidden };
  if (!pushed && count % 2 === 0 && held.length === 2 && held[0] === 0 && held[1] === count / 2) {
    return { slots: [slots[0], slots[count / 2]], starts: [ZERO, mul(unit, count / 2)], hidden };
  }
  return { slots, starts: slots.map((_, i) => mul(unit, i)), hidden };
}

/** One played bar: the measure as written, and the chord the bar before pushed onto it. */
interface Occurrence { measure: FormMeasure; push: FormHarmony | null }

/** The played bars, a copy each so `form.measures` is never changed. With `pushAcrossBar`,
 *  a bar's one chord in its last half beat (not on its downbeat) moves to the next
 *  played bar's downbeat as a push; the pickup is neither a source nor a target. A bar
 *  whose slots are finer than its beat, a bar with two such chords, and a next bar whose
 *  downbeat holds another chord keep theirs; a late chord that restates the one sounding
 *  before it in its bar (the chord pushed onto the bar, if it is first) stays; the same
 *  chord on that downbeat is dropped. */
function playedBars(form: CoreForm, byNumber: Map<number, FormMeasure>, pushAcrossBar: boolean): Occurrence[] {
  const played: Occurrence[] = form.order.map((n) => {
    const measure = byNumber.get(n) ?? { n, harmony: [], lyrics: {} };
    return { measure: { ...measure, harmony: [...measure.harmony] }, push: null };
  });
  if (!pushAcrossBar) return played;

  const { beat, bar } = meter(form.time);
  for (let i = 0; i < played.length; i += 1) {
    const { measure, push } = played[i];
    if (measure.n === 0) continue;
    const next = played.slice(i + 1).find((o) => o.measure.n !== 0);
    if (!next) continue;

    const length = parseFrac(measure.len) ?? bar;
    const edge = sub(length, frac(beat.n, beat.d * 2));
    const late = measure.harmony.filter((h) => {
      const at = parseFrac(h.at) ?? ZERO;
      return h.root !== null && cmp(at, ZERO) > 0 && cmp(at, edge) >= 0;
    });
    if (late.length !== 1) continue;
    if (placeBar(measure, form.time, true, push).slots.length > floorDiv(length, beat)) continue;

    const tied = late[0];
    // A chord that restates the one sounding before it in its bar is no new chord: it stays.
    const before = measure.harmony
      .map((h, index) => ({ h, index, at: parseFrac(h.at) ?? ZERO }))
      .sort((a, b) => cmp(a.at, b.at) || a.index - b.index);
    const position = before.findIndex((x) => x.h === tied);
    const sounding = position > 0 ? chordToken(before[position - 1].h) : push ? chordToken(push) : null;
    if (sounding === chordToken(tied)) continue;
    const downbeat = next.measure.harmony.filter((h) => cmp(parseFrac(h.at) ?? ZERO, ZERO) === 0);
    if (downbeat.some((h) => chordToken(h) !== chordToken(tied))) continue;
    measure.harmony = measure.harmony.filter((h) => h !== tied);
    next.measure.harmony = next.measure.harmony.filter((h) => !downbeat.includes(h));
    next.push = tied;
  }
  return played;
}

export function barSlots(measure: FormMeasure, time: string | null, chordBefore: boolean): string[] {
  return placeBar(measure, time, chordBefore).slots;
}

// --- Words ---

/** Words under one slot. `carries`: they end inside a word (a begin or middle syllable). */
interface Fragment { text: string; carries: boolean }

/** A syllable's text as a lyrics line can hold it: a caret or bar sign would be read
 *  as markup, so it is dropped; a run of spaces (or a line break) is one space. */
function cleanSyllable(text: string): string {
  return text.replace(/[\^|]/g, '').replace(/\s+/g, ' ').trim();
}

/** `b` written after `a`: with no space when `a` ends inside a word. */
function joinFragments(a: Fragment | null, b: Fragment | null): Fragment | null {
  if (!a || !b) return a ?? b;
  return { text: a.text + (a.carries ? '' : ' ') + b.text, carries: b.carries };
}

/** Syllables joined: no space after a begin or middle syllable, one otherwise. */
function joinSyllables(syllables: FormSyllable[]): Fragment | null {
  let out: Fragment | null = null;
  for (const s of syllables) {
    const text = cleanSyllable(s.text);
    if (text) out = joinFragments(out, { text, carries: s.syllabic === 'begin' || s.syllabic === 'middle' });
  }
  return out;
}

/** The words of one pass under each slot of a bar: a syllable belongs to the slot
 *  that covers its `at`. */
function slotWords(bar: PlacedBar, syllables: FormSyllable[]): (Fragment | null)[] {
  const bySlot: FormSyllable[][] = bar.starts.map(() => []);
  const sorted = syllables
    .map((s, i) => ({ s, i, at: parseFrac(s.at) ?? ZERO }))
    .sort((a, b) => cmp(a.at, b.at) || a.i - b.i);
  for (const { s, at } of sorted) {
    let slot = 0;
    while (slot + 1 < bar.starts.length && cmp(bar.starts[slot + 1], at) <= 0) slot += 1;
    bySlot[slot].push(s);
  }
  return bySlot.map(joinSyllables);
}

/** Text before the first caret that would make the line read as a comment, a
 *  section label or a header instead of words. */
const UNSAFE_LEADING = /^(?:[#[]|(?:title|author|key|tempo|time)\s*:)/i;

/** A slot's text after its caret. A run of dots then a space reads as a beat offset
 *  (`^. words`), so the dots are joined to the word after them; a slot of only dots
 *  (followed by the space before the next caret) is written as one ellipsis. */
const afterCaret = (text: string) => (/^\.+$/.test(text) ? '\u2026' : text.replace(/^(\.+)\s+/, '$1'));

/** A row's lyrics line, or null when no slot of the row has words. */
function lyricsLine(leading: Fragment | null, words: (Fragment | null)[]): string | null {
  let last = words.length - 1;
  while (last >= 0 && !words[last]) last -= 1;
  if (last < 0 && !leading) return null;
  const slots = words.slice(0, Math.max(last + 1, 1));
  let lead = leading;
  if (lead && UNSAFE_LEADING.test(lead.text)) {
    slots[0] = joinFragments(lead, slots[0]);
    lead = null;
  }

  // A word part runs on with no space only into words in the next slot; before an
  // empty slot or the end of the row it is written as `cra- `, as a lyric sheet does.
  const runsOn = (f: Fragment, next: Fragment | null | undefined) => f.carries && !!next;
  const ending = (f: Fragment, next: Fragment | null | undefined) => (f.carries && !next ? '-' : '');

  let out = lead ? lead.text + ending(lead, slots[0]) + (runsOn(lead, slots[0]) ? '' : ' ') : '';
  slots.forEach((f, i) => {
    const prev = slots[i - 1];
    if (i > 0 && !(prev && runsOn(prev, f))) out += ' ';
    out += `^${f ? afterCaret(f.text) + ending(f, slots[i + 1]) : ''}`;
  });
  return out;
}

// --- Passes ---

interface Repeat { from: number; to: number }

function isRepeat(entry: unknown): entry is Repeat {
  if (typeof entry !== 'object' || entry === null) return false;
  const e = entry as Record<string, unknown>;
  return e.type === 'repeat' && typeof e.from === 'number' && typeof e.to === 'number';
}

/** The verse sung on a pass: the one whose `passes` lists it, else the one numbered as the pass. */
function verseOfPass(form: CoreForm, pass: number): number {
  const verses = Array.isArray(form.verses) ? form.verses : [];
  const listed = verses.find((v) => Array.isArray(v.passes) && v.passes.includes(pass));
  return listed ? listed.number : pass;
}

export function formToBarstock(form: CoreForm, options: FormProjectionOptions): string {
  const out: string[] = [`Title: ${form.title}`, `Key: ${lilyToChartKey(form.key)}`];
  if (form.tempoBpm !== null) out.push(`Tempo: ${form.tempoBpm}`);
  out.push(`Time: ${form.time ?? '4/4'}`, '');

  const byNumber = new Map(form.measures.map((x) => [x.n, x]));
  const sectionAt = new Map(form.sections.map((s) => [s.measure, s.names]));
  const met = new Map<number, number>();
  const repeats = (Array.isArray(form.form) ? form.form : []).filter(isRepeat);
  /** The pass of a measure just met: how often its repeat's first bar has been met (the
   *  innermost repeat holding it), or 1 outside every repeat. */
  const passOf = (n: number): number => {
    let inner: Repeat | null = null;
    for (const r of repeats) {
      if (r.from <= n && n <= r.to && (!inner || r.to - r.from < inner.to - inner.from)) inner = r;
    }
    return inner ? Math.max(1, met.get(inner.from) ?? 0) : 1;
  };
  const wordsOf = (measure: FormMeasure, verse: number) =>
    options.lyrics ? (measure.lyrics[String(verse)] ?? []) : [];

  let row: { n: number; bar: PlacedBar; words: (Fragment | null)[] }[] = [];
  // The pickup's words, written before the first caret of the row that follows it.
  let leading: Fragment | null = null;
  const flush = () => {
    if (row.length === 0) return;
    const numbers = new Set(row.map((b) => b.n));
    if (!form.resolved) {
      for (const t of form.texts) if (numbers.has(t.measure)) out.push(';', t.text);
    }
    for (const b of row) for (const token of b.bar.hidden) out.push(`# bar ${b.n}: ${token} is not shown`);
    out.push(`| ${row.map((b) => b.bar.slots.join(' ')).join(' | ')} |`);
    if (options.lyrics) {
      const line = lyricsLine(leading, row.flatMap((b) => b.words));
      if (line !== null) out.push(line);
    }
    row = [];
    leading = null;
  };

  let chordBefore = false;
  /** The bar played just before, as written. */
  let barBefore: PlacedBar | null = null;
  // A pickup takes the pass of the bar after it, so its words wait for that bar.
  let pickup: FormMeasure | null = null;
  const played = playedBars(form, byNumber, options.pushAcrossBar === true);
  for (const [i, n] of form.order.entries()) {
    const k = (met.get(n) ?? 0) + 1;
    met.set(n, k);
    const { measure, push } = played[i];
    if (n === 0) {
      if (measure.harmony.length > 0) chordBefore = true;
      pickup = measure;
      continue;
    }
    const verse = verseOfPass(form, passOf(n));
    const names = sectionAt.get(n);
    if (names) {
      flush();
      if (out[out.length - 1] !== '') out.push('');
      if (names.length > 0) out.push(`[${names[Math.min(k, names.length) - 1]}]`);
    }
    if (pickup) {
      const words = joinSyllables(wordsOf(pickup, verse));
      // Met in the middle of a row, the pickup is sung at the end of the bar before.
      const lastBar = row[row.length - 1];
      if (lastBar) {
        const w = lastBar.words;
        w[w.length - 1] = joinFragments(w[w.length - 1], words);
      } else {
        leading = joinFragments(leading, words);
      }
      pickup = null;
    }
    // After a no-chord ending a bar with no chord is `-`, and so ends on a no chord itself: a run of them is all `-`.
    // For every caller (the chords view of a catalog chart too, ruled 2026-12-26); naming a held chord is the import's.
    const heldName = !barBefore ? null
      : endsOnNoChord(barBefore.slots) ? '-'
      : options.nameHeldChord === true ? lastChordOfSeveral(barBefore.slots)
      : null;
    const bar = placeBar(measure, form.time, chordBefore, push, heldName);
    barBefore = bar;
    row.push({ n, bar, words: slotWords(bar, wordsOf(measure, verse)) });
    if (measure.harmony.length > 0 || push) chordBefore = true;
    if (row.length === 4) flush();
  }
  flush();

  return out.join('\n');
}
