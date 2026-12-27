// @vitest-environment happy-dom
/**
 * #258 — print/player rendering consistency. The interactive viewer
 * (chartRendering.tsx ChordLyricPair) and the print renderers
 * (printChartModel.ts + ModernMinimalPrint, and the songbook engine) both derive
 * from the same parsed chart, but through independent code paths — this is
 * a data-driven guard proving they never silently diverge, so a regression
 * like the #258 "at tention" mid-word split-space bug can't ship again
 * without a human eyeballing a print preview to catch it.
 *
 * For every chord/lyric line in every chart below, this asserts:
 *  (a) the same section labels, in the same order;
 *  (c) the same chord token sequence (root + quality) and the same lyric
 *      fragment content/count/order, checked against an ACTUAL rendered
 *      ChordLyricPair via happy-dom — this is the part that can regress if
 *      printChartModel's section/line pairing (pairChartSections) ever
 *      drifts from the player's own walk of the same ChartLine[] structure;
 *  (b)+(d) the same flattened lyric text (word joins exact) and the same
 *      chord-anchor character offset within it — checked against
 *      `referenceFlatten`, a reference reconstruction written directly
 *      against the RAW source string.
 *
 * referenceFlatten deliberately does NOT call chordLyricAlign.ts. The
 * player's DOM can't be used as the oracle for (b)/(d): for caret-aligned
 * lines chartRendering.tsx never puts a space character in the DOM between
 * fragments — `{fragment}{!hasCarets && ... ? ' ' : ''}` only adds one for
 * the non-caret path — the interactive view's word/word-fragment spacing is
 * entirely CSS grid geometry (`.bs-slot` padding), not text content. And
 * reusing alignLyricToSlots as the oracle would be tautological: both the
 * player and print already share that exact function, so a bug living
 * inside it would be invisible to a comparison that calls it on both sides.
 * referenceFlatten re-derives the same well-established rule (no space at a
 * caret boundary iff neither side of it has whitespace in the raw source)
 * as independent code, so a regression in the production implementation's
 * regex/loop logic still shows up as a text/offset mismatch here.
 *
 * Corpus: the two real charts already used as the shared barstock
 * fixture corpus (tests/fixtures/barstock/*.txt — core/tests/corpus.rs, the retired iOS app's
 * BarstockLineFitTests.swift) — "Monday Comes too Early" has real mid-word
 * carets in production content ("every-^one", "your^self"), not just a
 * synthetic test case — plus the real-length Every Morning fixture added
 * for the #258 regression (mirrors frontend/e2e/barstock-print.spec.ts's
 * fixture). The two corpus files are inlined below verbatim rather than
 * read from disk: tsconfig.app.json (the prod build's tsc -b pass) has no
 * @types/node, so `node:fs`/`node:path` don't type-check there even though
 * Vitest's own transform is fine with them.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Measure } from '@/types/songwriter';
import { formatKey } from '@/types/catalog';
import { ChordLyricPair } from '@/components/chartRendering';
import { parseChart } from './chartParser';
import { buildPrintChart, pairChartSections } from './printChartModel';

// Verbatim copy of tests/fixtures/barstock/monday-comes-too-early.txt.
const MONDAY_COMES_TOO_EARLY = `Title: Monday Comes too Early
Key: Ab
Tempo: 68
Time: 4/4

[Intro]
| Ab | Db |
^Monday comes too ^early every week
| Ab | Fm |
^Monday never makes me ^feel
| Ab | Db |
^Ready to take on this ^modern life of ours
| E9 Eb9 | Ab |
^Just makes me wish ^I could sleep all ^day

[Bridge]
| Ab | Db |
^There was a day when Monday ^seemed so damn exciting
| Ab | Db |
^I had a role where every-^one
| Ab | Fm |
^wanted me there and I ^felt I had a purpose
| E9 Eb9 | Ab |
^... Where did my ^purpose ^go?

[Rap]
| Ab | Db |
Monday never feels so normal
| Ab | Db |
All the ^zombies come out and ^play
| Eb | Db |
When I ^walk my dog, I gotta be more ^careful cause the drivers they ain't
| Ab | Fm |
^looking where they're going they're just ^driving down the road, with their
| Db6 | Eb7 |
^phones tied to their noses and they ^don't think for a second where they're
| Ab | Db |
going    ...
| Ab | Db |

[Verse]
| Ab | Db |
^Monday, Monday hurts
| Ab | Db |
^Monday really sends me ^spinning
| Ab | Fm |
^All those things we ^learned about in school
| Bb7 | Eb7 |
^My kids are asking and I ain't got ^answers I can give them

[Verse]
^Where do we all find our ^purpose?
For some it's fighting the ones that they don't ^like, or the ones they do
^Bombs are dropping, planes ^shot out of the sky
I don't know what any of this does for anyone

[Verse]
It's been ^all kinds of generations ^hating on each other
^Not just the Middle East though they know what they're hating over there
Our crazy president, he's a madman, but what does he do?
He plays on the fiddles of hate

[Verse]
Monday morning makes no sense to me
I wish I could sleep in a little longer
Mondays have been hurting for a while now
Ever since I took off the mask

[Verse]
^... I preach togetherness, I preach ^love for one another
I think Buddha, Christ, and lots of other mystics said that too
And yet ^all I want right now is to stop the ruminations
... I can't even forgive you

[Verse]
Well, Mondays don't necessarily make a lot of sense to me
They don't let my emotions sit nice and pretty
There's one thing I can say about the Monday blues
Tuesday comes along pretty soon, wearing its own pair of shoes

[Verse]
So get through Monday with your head up
Try not to hit anyone out there on the road
Drive wherever you are going
Try to be kind, try to be kind

[Interlude]
| Ab | Db |
| Ab | Db |
^... to your^self
| Ab | Fm |
| Bb7 | Eb7 |

[Outro]
| Ab Db | Ab |
Monday, Monday morning
`;

// Verbatim copy of tests/fixtures/barstock/morning-coffee-blues.txt.
const MORNING_COFFEE_BLUES = `Title: Morning Coffee Blues
Key: Bb
Tempo: 120
Time: 4/4

[Verse]
| Bb7 | Eb7 | Bb7 | %  |
Woke up this morning with a
| Eb7 | %   | Bb7 | %  |
cup of something strong

[Chorus]
| F7  | Eb7 | Bb7 | F7 |
`;

// Real-length "Every Morning" — mirrors the fixture in
// frontend/e2e/barstock-print.spec.ts (kept as a literal copy rather
// than a cross-tool import: Playwright's TS loader doesn't share Vitest's
// path-alias resolution, and this is song text, not logic).
const EVERY_MORNING = `Title: Every Morning
Key: C
Tempo: 60
Time: 4/4

[Verse 1]
| C | F |
^When I wake up all alone^, ^there is so much going
| C | F |
^on, so many ^stories flying
| C | F |
^through my head. Trying ^to pretend they're the most important
| G7 | Fmaj7 |
^one for me today. Each one's ^trying to have its say.

[Verse 2]
| C | F |
All these ^competing stories, wanting my at^tention.
| C | F |
^Where do they come from, every ^morning?
| Dmin | G7 |
So ^familiar, so ^eternal,
| Emin | Amin |
always ^present, often ^sticky
| Dmin | G7 |
^unrelentingly trying to ^take
| C | Amin |
center ^stage in my ^day,
| Emin | Dmin | G7 |
in my ^mind for the ^day ... ^

[Verse 3]
| C | F |
When I ^wake up every ^morning,
| C | F |
there's so many thoughts competing for my at^tention.
| G7 | F |
I don't know which dir^ection
| Gmaj7 | Fmaj7 |
to follow my in^tention
| C | F |
Every ^morning when I ^wake up,
| C | F |
^all the stories come ^back
| Dmin | G7 |
sometimes one is ^furiously looking at ^me, saying pay attention to
| C | F |
^me, pay attention to my ^story.
| C | F |
^Can't you see this story wants to ^be
| Emin | Dmin |
center ^stage, for a ^while,
| Dmin | G7 |
for a ^day, or a ^lifetime.

[Interlude]
| C | F |
| C | F |

[Outro]
| C | F |
^So I try ^not to believe
| C | F |
^all the stories ^that my brain
| C | F |
^tries to slip into ^my morning coffee
| G7 | F | C |
^so many of these ^stories cause me ^pain
`;

const CHARTS: { name: string; content: string }[] = [
  { name: 'Monday Comes too Early (fixture corpus)', content: MONDAY_COMES_TOO_EARLY },
  { name: 'Morning Coffee Blues (fixture corpus)', content: MORNING_COFFEE_BLUES },
  { name: 'Every Morning (#258 regression fixture)', content: EVERY_MORNING },
];

afterEach(cleanup);

const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();

interface Reconstructed {
  text: string;
  /** Character offset in `text` where each fragment begins; null for an
   *  empty (chord-only) fragment — nothing renders there in either model. */
  offsets: (number | null)[];
}

/** Reference reconstruction of a lyric line's flattened text, written
 *  directly against the raw source string — see file header for why this
 *  doesn't call chordLyricAlign.ts. `offsets` is [] for non-caret lines
 *  (even word-split always breaks on word boundaries, so there's no join
 *  ambiguity to check there — only the flattened text is meaningful). */
function referenceFlatten(rawLyric: string, slotCount: number): Reconstructed {
  if (!rawLyric.includes('^')) {
    return { text: normalize(rawLyric), offsets: [] };
  }

  const parts = rawLyric.split('^');
  const frags: { text: string; glued: boolean }[] = [];
  for (let i = 1; i < parts.length; i++) {
    const raw = parts[i];
    const before = parts[i - 1];
    const dotMatch = raw.match(/^(\.+)\s+(.*)/);
    const body = dotMatch ? dotMatch[2] : raw;
    const glued = !dotMatch && before !== '' && !/\s$/.test(before) && !/^\s/.test(raw);
    frags.push({ text: normalize(body), glued });
  }

  // Excess fragments beyond the slot count merge into the last slot (#129),
  // joined per their own glued flag rather than a hardcoded space. Fewer
  // fragments than slots pad with empty (trailing chord-only slots).
  let items = frags;
  if (slotCount > 0 && frags.length > slotCount) {
    const head = frags.slice(0, slotCount - 1);
    const tail = frags.slice(slotCount - 1);
    const merged = tail.map((f, i) => (i === 0 ? f.text : (f.glued ? f.text : ' ' + f.text))).join('');
    items = [...head, { text: merged, glued: tail[0].glued }];
  }
  while (items.length < slotCount) {
    items = [...items, { text: '', glued: false }];
  }

  let text = normalize(parts[0]);
  const offsets: (number | null)[] = [];
  items.forEach(f => {
    if (!f.text) { offsets.push(null); return; }
    if (text && !f.glued) text += ' ';
    offsets.push(text.length);
    text += f.text;
  });
  return { text, offsets };
}

/** Joins print's cells the same way referenceFlatten joins fragments, so
 *  the two are directly comparable. */
function reconstructPrint(leading: string, fragments: string[], noLeadingSpace: boolean[]): Reconstructed {
  let text = normalize(leading);
  const offsets: (number | null)[] = [];
  fragments.forEach((frag, i) => {
    const clean = normalize(frag);
    if (!clean) { offsets.push(null); return; }
    if (text && !noLeadingSpace[i]) text += ' ';
    offsets.push(text.length);
    text += clean;
  });
  return { text, offsets };
}

/** Renders the player's actual ChordLyricPair for one (measures, lyric)
 *  line and reads back the chord sequence and per-slot lyric fragments
 *  straight from the DOM — the ground truth for "what the interactive
 *  viewer shows", independent of printChartModel. */
function renderPlayerLine(measures: Measure[], lyric: string) {
  const { container } = render(
    <ChordLyricPair measures={measures} lyric={lyric} displayChord={c => c} />
  );
  const slotEls = Array.from(container.querySelectorAll('.bs-slot'));
  const chords = slotEls.map(el => el.children[0]?.textContent ?? '');
  const fragments = slotEls.map(el => normalize(el.children[1]?.textContent ?? ''));
  return { chords, fragments };
}

describe('print / player rendering consistency (#258)', () => {
  for (const { name, content } of CHARTS) {
    describe(name, () => {
      const chart = parseChart(content);
      // No transposition (viewKey === the chart's own key) — comparing
      // untransposed output against the player's untransposed default.
      const printChart = buildPrintChart(chart, {
        title: chart.title || name,
        composer: null,
        viewKey: chart.key || 'C',
        defaultKey: chart.key || 'C',
        tempoBpm: chart.tempo,
        timeSignature: chart.timeSignature,
        formatKey,
      });
      const sections = pairChartSections(chart);

      it('has the same section labels, in the same order, as the player parse', () => {
        expect(printChart.sections.map(s => s.label)).toEqual(sections.map(s => s.label));
      });

      // Data-driven: one assertion block per chord/lyric line, generated
      // from the chart's own structure — scales to any chart added to
      // CHARTS above with no test code changes.
      sections.forEach((section, si) => {
        let pairIdx = 0;
        section.entries.forEach((entry, ei) => {
          if (entry.kind !== 'pair') return;
          const lineNum = ++pairIdx;

          it(`[${section.label}] line ${lineNum}: chords and fragments match the rendered player`, () => {
            const printRow = printChart.sections[si].rows[ei];
            if (printRow.kind !== 'line') throw new Error('expected a line row');

            const player = renderPlayerLine(entry.measures, entry.lyric);

            // (c) same chord token sequence, in order — real DOM vs real model.
            const printChords = printRow.cells
              .filter(c => c.chord !== null)
              .map(c => `${c.chord!.root}${c.chord!.quality}`);
            expect(player.chords).toEqual(printChords);

            // Same lyric fragment content/count/order (whitespace-normalized —
            // dot-marker fragments keep a raw trailing space by design in both
            // models, invisible once real CSS collapses it).
            const chordCells = printRow.cells.filter(c => c.chord !== null);
            expect(player.fragments).toEqual(chordCells.map(c => normalize(c.text)));
          });

          it(`[${section.label}] line ${lineNum}: flattened text and chord-anchor offsets match the independent reference`, () => {
            const printRow = printChart.sections[si].rows[ei];
            if (printRow.kind !== 'line') throw new Error('expected a line row');

            const totalSlots = entry.measures.reduce((sum, m) => sum + m.slots.length, 0);
            const oracle = referenceFlatten(entry.lyric, totalSlots);

            const chordCells = printRow.cells.filter(c => c.chord !== null);
            const leadingCell = printRow.cells.find(c => c.chord === null);
            const printReconstructed = reconstructPrint(
              leadingCell?.text ?? '',
              chordCells.map(c => c.text),
              chordCells.map(c => !!c.noLeadingSpace)
            );

            // (b) same lyric text, word joins exact — a mid-word split that
            // gained (or lost) a space renders as a different string here
            // (the #258 bug class: "attention" vs "at tention").
            expect(printReconstructed.text).toBe(oracle.text);

            // (d) each chord anchors before the same character offset of the
            // flattened line text (caret-aligned lines only — offsets aren't
            // meaningfully checkable for even word-split without re-deriving
            // the split itself, which isn't where this bug class lives).
            if (oracle.offsets.length > 0) {
              expect(printReconstructed.offsets).toEqual(oracle.offsets);
            }
          });
        });
      });
    });
  }
});
