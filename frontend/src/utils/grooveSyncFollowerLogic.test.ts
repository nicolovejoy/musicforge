import { describe, it, expect } from 'vitest';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import type { SharedSong } from '@/services/grooveSyncService';
import type { BarstockSongSummary, SongSummary } from '@/types/catalog';
import { chordsViewChart } from './chordsViewLogic';
import { FOLLOWER_COPY } from './grooveSyncFollowerCopy';
import {
  chordsViewShareHash,
  followedViewRecording,
  followerChartAfterForm,
  followerChordsSong,
  followerLoadKey,
  followerShelfReady,
  pdfByHash,
  resolveFollowerChart,
  standInOpenKey,
  type FollowerChart,
} from './grooveSyncFollowerLogic';
import { preferredVersion, type SongGroup } from './songVersionsLogic';

const s = (o: Partial<SongSummary> & { title: string }): SongSummary => ({ default_key: 'c', ...o } as SongSummary);
const bs = (o: Partial<BarstockSongSummary> & { title: string; song_id: string }): BarstockSongSummary => ({ default_key: 'c', format: 'barstock', chart_content: '| C |', ...o });
const song = (o: Partial<SharedSong> = {}): SharedSong => ({ title: 'All of Me', concertKey: 'c', source: 'standard', ...o });

// The follower's shelf: one entry per holding kind, each with a chart id.
const hostedLy = s({ title: 'All of Me', song_id: 'id-aom', chart_id: 'neonscribe/all-of-me' });
const hostedBs = bs({ title: 'Hosted Blues', song_id: 'id-hb', chart_content: '| C7 |', chart_id: 'musicforge/hosted-blues' });
const hostedBsNoText = s({ title: 'Half Done', song_id: 'id-half', format: 'barstock', chart_content: '', chart_id: 'musicforge/half-done' });
const driveLy = s({ title: 'Core Tune', song_id: 'drv:ly1', format: 'lilypond', ly_file_id: 'ly1', chart_id: 'neonscribe/core-tune', chart_sha256: 'v-ly' });
const driveBs = bs({ title: 'Blue Bossa', song_id: 'drv:bs1', chart_content: '| Cm7 |', chart_id: 'nico/blue-bossa', chart_sha256: 'v-bs' });
const drivePdf = s({ title: 'Scan', song_id: 'drv:pdf1', format: 'pdf-upload', pdf_file_id: 'pdf1', chart_id: 'nico/scan', chart_sha256: 'v-pdf' });
const shelf = [hostedLy, hostedBs, hostedBsNoText, driveLy, driveBs, drivePdf];

/** One line per resolution, so a table row reads as the outcome. */
function outcome(c: FollowerChart | null): string {
  if (!c) return 'null';
  switch (c.kind) {
    case 'pending': return 'pending';
    case 'not-held': return c.publisher ? `not-held, get from ${c.publisher}` : 'not-held';
    case 'generate': return c.entry ? `generate ${c.entry.song_id} (${c.holdingKind})` : 'generate by title';
    default: return `${c.kind} ${c.entry.song_id} (${c.holdingKind})`;
  }
}

describe('resolveFollowerChart: no song', () => {
  it.each([null, undefined])('%s → null', (none) => {
    expect(resolveFollowerChart(none, shelf, true)).toBeNull();
  });
});

describe.each([true, false])('resolveFollowerChart: every held kind, by chart id (shelf ready: %s)', (ready) => {
  const cases: Array<[string, SharedSong, string]> = [
    ['hosted LilyPond → generate with the entry', song({ chartId: 'neonscribe/all-of-me' }), 'generate id-aom (hosted:lilypond)'],
    ['hosted BarStock → native', song({ title: 'Hosted Blues', source: 'barstock', chartId: 'musicforge/hosted-blues' }), 'native id-hb (hosted:barstock)'],
    ['hosted LilyPond while the leader is on its chords view → generate with the entry (the PDF, #1087)', song({ source: 'barstock', chartId: 'neonscribe/all-of-me' }), 'generate id-aom (hosted:lilypond)'],
    ['hosted BarStock whose text has not landed → generate with the entry (the PDF path, as today)', song({ title: 'Half Done', source: 'barstock', chartId: 'musicforge/half-done' }), 'generate id-half (hosted:lilypond)'],
    ['Drive LilyPond → render', song({ title: 'Core Tune', chartId: 'neonscribe/core-tune', userHeld: true }), 'render drv:ly1 (drive:lilypond)'],
    ['Drive BarStock → native', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), 'native drv:bs1 (drive:barstock)'],
    ['Drive PDF → drive-pdf', song({ title: 'Scan', source: 'pdf', chartId: 'nico/scan', userHeld: true }), 'drive-pdf drv:pdf1 (drive:pdf)'],
  ];
  it.each(cases)('%s', (_name, leader, expected) => {
    expect(outcome(resolveFollowerChart(leader, shelf, ready))).toBe(expected);
  });
});

describe('resolveFollowerChart: result shapes', () => {
  it('a hosted LilyPond chart the leader shows as chords opens as its PDF, never a derivedCharts read (#1087)', () => {
    expect(resolveFollowerChart(song({ source: 'barstock', chartId: 'neonscribe/all-of-me' }), shelf, true)).toEqual({
      kind: 'generate', entry: hostedLy, holdingKind: 'hosted:lilypond',
    });
  });
  it('native carries the BarStock entry itself', () => {
    expect(resolveFollowerChart(song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true, version: 'v-bs' }), shelf, true)).toEqual({
      kind: 'native', entry: driveBs, holdingKind: 'drive:barstock', differs: false,
    });
  });
});

describe('resolveFollowerChart: both copies of the id held', () => {
  const hostedCopy = s({ title: 'Blue Bossa', song_id: 'id-bb', format: 'barstock', chart_content: '| Cm7 |', chart_id: 'nico/blue-bossa' });
  const emptyDriveCopy = s({ title: 'Blue Bossa', song_id: 'drv:empty', format: 'barstock', chart_content: '', chart_id: 'nico/blue-bossa' });
  const cases: Array<[string, boolean, SongSummary[], string]> = [
    ['user-held picks the Drive copy (hosted listed first)', true, [hostedCopy, driveBs], 'native drv:bs1 (drive:barstock)'],
    ['user-held picks the Drive copy (Drive listed first)', true, [driveBs, hostedCopy], 'native drv:bs1 (drive:barstock)'],
    ['hosted picks the hosted copy (hosted listed first)', false, [hostedCopy, driveBs], 'native id-bb (hosted:barstock)'],
    ['hosted picks the hosted copy (Drive listed first)', false, [driveBs, hostedCopy], 'native id-bb (hosted:barstock)'],
    ['user-held falls back to the hosted copy when the follower has no Drive copy', true, [hostedCopy], 'native id-bb (hosted:barstock)'],
    ['hosted falls back to the Drive copy when the follower has no hosted copy', false, [driveBs], 'native drv:bs1 (drive:barstock)'],
    ['user-held falls back to the hosted copy when the Drive copy is unusable (empty file)', true, [emptyDriveCopy, hostedCopy], 'native id-bb (hosted:barstock)'],
  ];
  it.each(cases)('%s', (_name, userHeld, theShelf, expected) => {
    const leader = song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', ...(userHeld ? { userHeld: true as const } : {}) });
    expect(outcome(resolveFollowerChart(leader, theShelf, true))).toBe(expected);
  });
});

describe("resolveFollowerChart: no copy in the leader's store — the other store's copy only once the shelf is ready", () => {
  // Before the shelf is ready, the leader's store may simply not have landed
  // yet (the Drive list, or the API catalog): opening the other store's copy
  // then would show one chart and swap to another a moment later.
  const hostedBlueBossa = s({ title: 'Blue Bossa', song_id: 'id-bb', format: 'barstock', chart_content: '| Cm7 |', chart_id: 'nico/blue-bossa' });
  const emptyDriveCopy = s({ title: 'Blue Bossa', song_id: 'drv:empty', format: 'barstock', chart_content: '', chart_id: 'nico/blue-bossa' });
  const cases: Array<[string, SharedSong, SongSummary[], boolean, string]> = [
    // A hosted song: the follower holds only a Drive copy of the id.
    ['hosted song, only a Drive LilyPond copy, not ready → generate by title', song({ title: 'Core Tune', chartId: 'neonscribe/core-tune' }), [driveLy], false, 'generate by title'],
    ['hosted song, only a Drive LilyPond copy, ready → render', song({ title: 'Core Tune', chartId: 'neonscribe/core-tune' }), [driveLy], true, 'render drv:ly1 (drive:lilypond)'],
    ['hosted song, only a Drive BarStock copy, not ready → generate by title', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa' }), [driveBs], false, 'generate by title'],
    ['hosted song, only a Drive BarStock copy, ready → native', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa' }), [driveBs], true, 'native drv:bs1 (drive:barstock)'],
    ['hosted song, only a Drive PDF copy, not ready → generate by title', song({ title: 'Scan', chartId: 'nico/scan' }), [drivePdf], false, 'generate by title'],
    ['hosted song, only a Drive PDF copy, ready → drive-pdf', song({ title: 'Scan', chartId: 'nico/scan' }), [drivePdf], true, 'drive-pdf drv:pdf1 (drive:pdf)'],
    // A user-held song: the follower holds only a hosted copy of the id.
    ['user-held LilyPond, only a hosted copy, not ready → pending', song({ chartId: 'neonscribe/all-of-me', userHeld: true }), [hostedLy], false, 'pending'],
    ['user-held LilyPond, only a hosted copy, ready → generate with the hosted entry', song({ chartId: 'neonscribe/all-of-me', userHeld: true }), [hostedLy], true, 'generate id-aom (hosted:lilypond)'],
    ['user-held BarStock, only a hosted copy, not ready → pending', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), [hostedBlueBossa], false, 'pending'],
    ['user-held BarStock, only a hosted copy, ready → native hosted', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), [hostedBlueBossa], true, 'native id-bb (hosted:barstock)'],
    ['user-held BarStock, an unusable Drive copy and a hosted copy, not ready → pending', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), [emptyDriveCopy, hostedBlueBossa], false, 'pending'],
    // The leader's store has a copy: it opens whether or not the shelf is ready.
    ['user-held, both copies, not ready → the Drive copy', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), [hostedBlueBossa, driveBs], false, 'native drv:bs1 (drive:barstock)'],
    ['hosted, both copies, not ready → the hosted copy', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa' }), [driveBs, hostedBlueBossa], false, 'native id-bb (hosted:barstock)'],
  ];
  it.each(cases)('%s', (_name, leader, theShelf, ready, expected) => {
    expect(outcome(resolveFollowerChart(leader, theShelf, ready))).toBe(expected);
  });
});

describe('resolveFollowerChart: a Drive-won row (the follower on the render switch) stands in for its hosted twin (Task 2.10)', () => {
  // driveWins dropped the hosted row and named it on the Drive row as hosted_twin.
  const won = s({ ...driveLy, title: 'All of Me', chart_id: 'neonscribe/all-of-me', hosted_twin: { song_id: 'id-aom', title: 'All of Me' } });
  it.each([false, true])('a hosted song opens the follower\'s Drive copy at once, not by title first (shelf ready: %s)', (ready) => {
    expect(outcome(resolveFollowerChart(song({ chartId: 'neonscribe/all-of-me' }), [won], ready))).toBe('render drv:ly1 (drive:lilypond)');
  });
  it('the leader\'s hosted twin identity (the twin\'s title, the chart id, no userHeld) finds the follower\'s own Drive-won copy under another title', () => {
    const mine = { ...won, title: 'All of Me (my copy)' };
    expect(outcome(resolveFollowerChart(song({ title: 'All of Me', chartId: 'neonscribe/all-of-me' }), [mine], false))).toBe('render drv:ly1 (drive:lilypond)');
  });
  it('a Drive-won copy of another version than the twin the leader shares is marked as differing', () => {
    // The leader's share carries the twin's sha (leaderShareIdentity); the follower's copy has its own.
    const leader = song({ title: 'All of Me', chartId: 'neonscribe/all-of-me', version: 'sha-hosted' });
    expect(resolveFollowerChart(leader, [won], false)).toMatchObject({ kind: 'render', differs: true });
    expect(resolveFollowerChart({ ...leader, version: 'v-ly' }, [won], false)).toMatchObject({ kind: 'render', differs: false });
  });
  it('a user-held song still finds it as a Drive copy', () => {
    expect(outcome(resolveFollowerChart(song({ chartId: 'neonscribe/all-of-me', userHeld: true }), [won], false))).toBe('render drv:ly1 (drive:lilypond)');
  });
  it('a Drive row with no hosted twin is still only in the Drive store', () => {
    expect(outcome(resolveFollowerChart(song({ title: 'Core Tune', chartId: 'neonscribe/core-tune' }), [driveLy], false))).toBe('generate by title');
  });
});

describe('resolveFollowerChart: the id is not on the shelf', () => {
  const cases: Array<[string, SharedSong, SongSummary[], boolean, string]> = [
    ['user-held, shelf not ready → pending', song({ chartId: 'neonscribe/x', userHeld: true }), shelf, false, 'pending'],
    ['user-held, shelf ready → not held, with the publisher', song({ chartId: 'neonscribe/x', userHeld: true }), shelf, true, 'not-held, get from neonscribe'],
    ['user-held, empty shelf not ready → pending', song({ chartId: 'neonscribe/x', userHeld: true }), [], false, 'pending'],
    ['hosted, shelf not ready → generate by title (degraded catalog keeps hosted charts)', song({ chartId: 'neonscribe/x' }), shelf, false, 'generate by title'],
    ['hosted, shelf ready → generate by title', song({ chartId: 'neonscribe/x' }), shelf, true, 'generate by title'],
    ['hosted, empty shelf (catalog failed) → generate by title', song({ chartId: 'neonscribe/all-of-me' }), [], true, 'generate by title'],
  ];
  it.each(cases)('%s', (_name, leader, theShelf, ready, expected) => {
    expect(outcome(resolveFollowerChart(leader, theShelf, ready))).toBe(expected);
  });
});

describe('resolveFollowerChart: the id decides, the title only breaks ties', () => {
  const cases: Array<[string, SharedSong, SongSummary[], string]> = [
    ["the leader's title differs from the follower's copy's title: still held by id (Drive)", song({ title: 'Blue Bossa (leader edit)', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), [driveBs], 'native drv:bs1 (drive:barstock)'],
    ["the leader's title differs from the follower's copy's title: still held by id (hosted)", song({ title: 'All Of Me', chartId: 'neonscribe/all-of-me' }), [hostedLy], 'generate id-aom (hosted:lilypond)'],
    [
      'a same-titled entry with a different id is never picked (user-held)',
      song({ title: 'Blue Bossa', source: 'barstock', chartId: 'eric/blue-bossa', userHeld: true }),
      [driveBs, s({ title: 'Blue Bossa', song_id: 'id-bb', format: 'barstock', chart_content: '| C |' })],
      'not-held, get from eric',
    ],
    [
      'a same-titled entry with a different id is never picked (hosted)',
      song({ title: 'All of Me', chartId: 'eric/all-of-me' }),
      [hostedLy, s({ title: 'All of Me', song_id: 'drv:mine', format: 'barstock', chart_content: '| C |' })],
      'generate by title',
    ],
    [
      'two catalog rows from one Core: the leader\'s title picks the rendering',
      song({ title: 'Quiet Nights', chartId: 'neonscribe/corcovado' }),
      [s({ title: 'Corcovado', song_id: 'id-cor', chart_id: 'neonscribe/corcovado' }), s({ title: 'Quiet Nights', song_id: 'id-qn', chart_id: 'neonscribe/corcovado' })],
      'generate id-qn (hosted:lilypond)',
    ],
  ];
  it.each(cases)('%s', (_name, leader, theShelf, expected) => {
    expect(outcome(resolveFollowerChart(leader, theShelf, true))).toBe(expected);
  });
});

describe('resolveFollowerChart: user-held with no id', () => {
  it.each([true, false])('is not held, with no publisher, even when the follower has a same-titled chart (shelf ready: %s)', (ready) => {
    expect(resolveFollowerChart(song({ title: 'Blue Bossa', source: 'barstock', userHeld: true }), shelf, ready)).toEqual({ kind: 'not-held' });
  });
});

describe("resolveFollowerChart: a 'pdf' source with no userHeld mark counts as user-held", () => {
  const cases: Array<[string, SharedSong, boolean, string]> = [
    ['no id, a same-titled Drive PDF on the shelf → not held', song({ title: 'Scan', source: 'pdf' }), true, 'not-held'],
    ['id, shelf not ready, not on it → pending', song({ title: 'Ghost', source: 'pdf', chartId: 'nico/ghost' }), false, 'pending'],
    ['id, shelf ready, not on it → not held', song({ title: 'Ghost', source: 'pdf', chartId: 'nico/ghost' }), true, 'not-held, get from nico'],
    ['id, held → drive-pdf', song({ title: 'Scan', source: 'pdf', chartId: 'nico/scan' }), true, 'drive-pdf drv:pdf1 (drive:pdf)'],
  ];
  it.each(cases)('%s', (_name, leader, ready, expected) => {
    expect(outcome(resolveFollowerChart(leader, shelf, ready))).toBe(expected);
  });
});

describe("resolveFollowerChart: an uploaded PDF matched by the hash of its bytes (chart import Phase 1, Decision 10)", () => {
  const V = 'b'.repeat(64);
  const wave = s({ title: 'Wave (Pat)', song_id: 'drv:p1', format: 'pdf-upload', pdf_file_id: 'p1', chart_sha256: V, default_key: '' });
  const leader = (o: Partial<SharedSong> = {}): SharedSong => song({ source: 'pdf', userHeld: true, title: 'Wave', version: V, ...o });

  it.each([true, false])('no id: the follower\'s PDF row with the leader\'s hash opens, not differing (shelf ready: %s)', (ready) => {
    expect(resolveFollowerChart(leader(), [...shelf, wave], ready)).toEqual({ kind: 'drive-pdf', entry: wave, holdingKind: 'drive:pdf', differs: false });
  });

  const cases: Array<[string, SharedSong, SongSummary[], boolean, string]> = [
    ['no id, no row with the hash, shelf not ready → pending', leader(), shelf, false, 'pending'],
    ['no id, no row with the hash, shelf ready → not held', leader(), shelf, true, 'not-held'],
    ['no id, no version, shelf ready → not held (as today)', leader({ version: undefined }), [...shelf, wave], true, 'not-held'],
    ['no id, no version, shelf not ready → not held (as today)', leader({ version: undefined }), [...shelf, wave], false, 'not-held'],
    ['an id not on the shelf, the hash matches, shelf ready → drive-pdf', leader({ chartId: 'nico/wave' }), [...shelf, wave], true, 'drive-pdf drv:p1 (drive:pdf)'],
    ['an id not on the shelf, the hash matches, shelf not ready → drive-pdf', leader({ chartId: 'nico/wave' }), [...shelf, wave], false, 'drive-pdf drv:p1 (drive:pdf)'],
    ['an id not on the shelf, no row with the hash, shelf ready → not held, with the publisher', leader({ chartId: 'nico/wave' }), shelf, true, 'not-held, get from nico'],
    ['an id not on the shelf, no row with the hash, shelf not ready → pending', leader({ chartId: 'nico/wave' }), shelf, false, 'pending'],
    ['an id that is held wins over the hash', leader({ title: 'Scan', chartId: 'nico/scan' }), [wave, ...shelf], true, 'drive-pdf drv:pdf1 (drive:pdf)'],
    ["a 'barstock' share with the hash never matches the PDF row", leader({ source: 'barstock' }), [...shelf, wave], true, 'not-held'],
    ["a 'barstock' share with the hash and no row is not held at once, never pending", leader({ source: 'barstock' }), shelf, false, 'not-held'],
    [
      'a Drive BarStock row carrying the hash is never matched',
      leader(),
      [...shelf, bs({ title: 'Wave', song_id: 'drv:bsw', chart_content: '| C |', chart_sha256: V })],
      true,
      'not-held',
    ],
    [
      "two PDF rows with the hash: the one with the leader's title",
      leader(),
      [wave, s({ title: 'Wave', song_id: 'drv:p2', format: 'pdf-upload', pdf_file_id: 'p2', chart_sha256: V, default_key: '' })],
      true,
      'drive-pdf drv:p2 (drive:pdf)',
    ],
    [
      "two PDF rows with the hash, neither with the leader's title: the first in shelf order",
      leader(),
      [wave, s({ title: 'Wave (copy)', song_id: 'drv:p2', format: 'pdf-upload', pdf_file_id: 'p2', chart_sha256: V, default_key: '' })],
      true,
      'drive-pdf drv:p1 (drive:pdf)',
    ],
  ];
  it.each(cases)('%s', (_name, theLeader, theShelf, ready, expected) => {
    expect(outcome(resolveFollowerChart(theLeader, theShelf, ready))).toBe(expected);
  });

  it('pdfByHash is null for a share that is not a PDF, has no version, or matches nothing', () => {
    expect(pdfByHash({ source: 'barstock', version: V, title: 'Wave' }, [wave])).toBeNull();
    expect(pdfByHash({ source: 'pdf', title: 'Wave' }, [wave])).toBeNull();
    expect(pdfByHash({ source: 'pdf', version: 'c'.repeat(64), title: 'Wave' }, [wave])).toBeNull();
    expect(pdfByHash({ source: 'pdf', version: V, title: 'Wave' }, [wave])).toEqual({ kind: 'drive-pdf', entry: wave, holdingKind: 'drive:pdf', differs: false });
  });

  it("the hash outcome's load key ends with its kind and row, and it records no telemetry", () => {
    const res = resolveFollowerChart(leader(), [...shelf, wave], true);
    expect(followerLoadKey(leader(), res)?.endsWith('|drive-pdf|drv:p1')).toBe(true);
    expect(followedViewRecording(res)).toEqual({ history: true, telemetry: false, title: 'Wave (Pat)', songID: 'drv:p1' });
  });
});

describe('resolveFollowerChart: a hosted song with no id takes the title path over hosted entries only', () => {
  const driveBlueBossa = s({ title: 'Blue Bossa', song_id: 'drv:bb', format: 'barstock', chart_content: '| Cm7 |' });
  const hostedBlueBossa = s({ title: 'Blue Bossa', song_id: 'id-bb', format: 'barstock', chart_content: '| Cm7 |' });
  const curly = s({ title: 'Don’t Get Around Much Anymore', song_id: 'id-dgam' });
  const cases: Array<[string, SharedSong, SongSummary[], string]> = [
    ['only a same-titled Drive BarStock chart → generate by title, never the Drive chart', song({ title: 'Blue Bossa', source: 'barstock' }), [driveBlueBossa], 'generate by title'],
    ['a same-titled Drive chart listed first → the hosted one', song({ title: 'Blue Bossa', source: 'barstock' }), [driveBlueBossa, hostedBlueBossa], 'native id-bb (hosted:barstock)'],
    ['hosted BarStock → native', song({ title: 'Hosted Blues', source: 'barstock' }), shelf, 'native id-hb (hosted:barstock)'],
    ['hosted LilyPond → generate with the entry', song({ title: 'All of Me' }), shelf, 'generate id-aom (hosted:lilypond)'],
    ['hosted LilyPond while the leader is on its chords view → generate with the entry (the PDF, #1087)', song({ title: 'All of Me', source: 'barstock' }), shelf, 'generate id-aom (hosted:lilypond)'],
    ['hosted BarStock whose text has not landed → generate with the entry', song({ title: 'Half Done', source: 'barstock' }), shelf, 'generate id-half (hosted:lilypond)'],
    ['nothing by that title → generate by title', song({ title: 'Nope' }), shelf, 'generate by title'],
    ['normalized title fallback (curly apostrophe)', song({ title: "Don't Get Around Much Anymore" }), [curly], 'generate id-dgam (hosted:lilypond)'],
  ];
  it.each(cases)('%s', (_name, leader, theShelf, expected) => {
    expect(outcome(resolveFollowerChart(leader, theShelf, true))).toBe(expected);
  });
  it('a title-path native chart never differs', () => {
    expect(resolveFollowerChart(song({ title: 'Hosted Blues', source: 'barstock', version: 'v-other' }), shelf, true)).toEqual({
      kind: 'native', entry: hostedBs, holdingKind: 'hosted:barstock', differs: false,
    });
  });
});

describe('resolveFollowerChart: an id-matched Drive BarStock file with no text', () => {
  const empty = s({ title: 'Blue Bossa', song_id: 'drv:empty', format: 'barstock', chart_content: '', chart_id: 'nico/blue-bossa' });
  it.each([
    [false, 'pending'],
    [true, 'not-held, get from nico'],
  ])('shelf ready: %s → %s', (ready, expected) => {
    const leader = song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true });
    expect(outcome(resolveFollowerChart(leader, [empty], ready))).toBe(expected);
  });
});

describe("resolveFollowerChart: differs (the follower's Drive copy is another version)", () => {
  const hostedVersioned = s({ title: 'Hosted Blues', song_id: 'id-hb', format: 'barstock', chart_content: '| C7 |', chart_id: 'musicforge/hosted-blues', chart_sha256: 'v-hosted' });
  const unversionedDriveBs: BarstockSongSummary = { ...driveBs, chart_sha256: undefined };
  const cases: Array<[string, SharedSong, SongSummary[], boolean]> = [
    ['Drive BarStock, versions differ', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true, version: 'v-leader' }), shelf, true],
    ['Drive BarStock, same version', song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true, version: 'v-bs' }), shelf, false],
    ["Drive BarStock, the leader's version unknown", song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), shelf, false],
    ["Drive BarStock, the follower's version unknown", song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true, version: 'v-leader' }), [unversionedDriveBs], false],
    ['Drive LilyPond, versions differ', song({ title: 'Core Tune', chartId: 'neonscribe/core-tune', userHeld: true, version: 'v-leader' }), shelf, true],
    ['Drive PDF, versions differ', song({ title: 'Scan', source: 'pdf', chartId: 'nico/scan', version: 'v-leader' }), shelf, true],
    ['a hosted copy with a different version never differs', song({ title: 'Hosted Blues', source: 'barstock', chartId: 'musicforge/hosted-blues', version: 'v-leader' }), [hostedVersioned], false],
  ];
  it.each(cases)('%s → %s', (_name, leader, theShelf, expected) => {
    const res = resolveFollowerChart(leader, theShelf, true);
    expect(res && 'differs' in res ? res.differs : 'no differs field').toBe(expected);
  });
});

describe('followerLoadKey', () => {
  const leader = song({ title: 'Blue Bossa', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true, currentPage: 0 });
  const native: FollowerChart = { kind: 'native', entry: driveBs, holdingKind: 'drive:barstock', differs: false };
  const otherEntry: FollowerChart = { kind: 'native', entry: { ...driveBs, song_id: 'drv:bs2' }, holdingKind: 'drive:barstock', differs: false };

  it('is null with no song', () => {
    expect(followerLoadKey(null, native)).toBeNull();
    expect(followerLoadKey(undefined, null)).toBeNull();
  });

  const generateWithEntry: FollowerChart = { kind: 'generate', entry: hostedLy, holdingKind: 'hosted:lilypond' };
  const cases: Array<[string, [SharedSong, FollowerChart], [SharedSong, FollowerChart], boolean]> = [
    ['a page turn keeps the key', [leader, native], [{ ...leader, currentPage: 3, pageCount: 6 }, native], true],
    ['pending → held changes the key with no song change', [leader, { kind: 'pending' }], [leader, native], false],
    ['not held → held changes the key with no song change', [leader, { kind: 'not-held', publisher: 'nico' }], [leader, native], false],
    ['another entry of the same kind changes the key', [leader, native], [leader, otherEntry], false],
    // The API catalog landing after the first load: the same PDF, so no second fetch.
    ['generate by title → generate with an entry under the same title keeps the key', [song(), { kind: 'generate' }], [song(), generateWithEntry], true],
    // The route is keyed by title: an entry under another title is another request.
    ['generate by title → generate with an entry under another title changes the key', [song({ title: 'All Of Me' }), { kind: 'generate' }], [song({ title: 'All Of Me' }), generateWithEntry], false],
    ['generate → native changes the key', [song({ source: 'barstock' }), { kind: 'generate' }], [song({ source: 'barstock' }), native], false],
    ['a key change changes the key', [leader, native], [{ ...leader, concertKey: 'f' }, native], false],
  ];
  it.each(cases)('%s', (_name, [songA, chartA], [songB, chartB], same) => {
    expect(followerLoadKey(songA, chartA) === followerLoadKey(songB, chartB)).toBe(same);
  });
});

describe('followedViewRecording', () => {
  const nativeDrive: FollowerChart = { kind: 'native', entry: driveBs, holdingKind: 'drive:barstock', differs: false };
  const nativeHosted: FollowerChart = { kind: 'native', entry: hostedBs, holdingKind: 'hosted:barstock', differs: false };
  const cases: Array<[string, FollowerChart | null, ReturnType<typeof followedViewRecording>]> = [
    ['no resolution', null, { history: false, telemetry: false }],
    ['pending', { kind: 'pending' }, { history: false, telemetry: false }],
    ['not held', { kind: 'not-held', publisher: 'nico' }, { history: false, telemetry: false }],
    ['generate by title (hosted, as today)', { kind: 'generate' }, { history: true, telemetry: true }],
    ['generate, hosted LilyPond', { kind: 'generate', entry: hostedLy, holdingKind: 'hosted:lilypond' }, { history: true, telemetry: true, title: 'All of Me', songID: 'id-aom' }],
    ['native, hosted BarStock', nativeHosted, { history: true, telemetry: true, title: 'Hosted Blues', songID: 'id-hb' }],
    ['native, Drive BarStock', nativeDrive, { history: true, telemetry: false, title: 'Blue Bossa', songID: 'drv:bs1' }],
    ['render, Drive LilyPond', { kind: 'render', entry: driveLy, holdingKind: 'drive:lilypond', differs: false }, { history: true, telemetry: false, title: 'Core Tune', songID: 'drv:ly1' }],
    ['drive-pdf, Drive PDF', { kind: 'drive-pdf', entry: drivePdf, holdingKind: 'drive:pdf', differs: true }, { history: true, telemetry: false, title: 'Scan', songID: 'drv:pdf1' }],
  ];
  it.each(cases)('%s', (_name, chart, expected) => {
    expect(followedViewRecording(chart)).toEqual(expected);
  });

  it("records the follower's own copy's title, not the leader's", () => {
    const res = resolveFollowerChart(song({ title: 'Blue Bossa (leader edit)', source: 'barstock', chartId: 'nico/blue-bossa', userHeld: true }), shelf, true);
    expect(followedViewRecording(res).title).toBe('Blue Bossa');
  });
});

describe('followerShelfReady', () => {
  type Input = Parameters<typeof followerShelfReady>[0];
  const base: Input = { driveListed: false, storageStatus: 'connecting', driveListError: null, catalogStatus: 'live' };
  const cases: Array<[string, Partial<Input>, boolean]> = [
    ['connecting, not listed yet → not ready', {}, false],
    ['connected, first list still in flight → not ready', { storageStatus: 'connected' }, false],
    ['connected and listed, catalog live → ready', { storageStatus: 'connected', driveListed: true }, true],
    ['disconnected (listed: nothing to wait for), catalog live → ready', { storageStatus: 'disconnected', driveListed: true }, true],
    ['unconfigured (listed: nothing to wait for), catalog live → ready', { storageStatus: 'unconfigured', driveListed: true }, true],
    // The two shelves that cannot list: settled, not "checking" for ever.
    ['storage error (token refresh failed, store gone), not listed → ready', { storageStatus: 'error' }, true],
    ['connected, the first list failed, not listed → ready', { storageStatus: 'connected', driveListError: 'Drive said no' }, true],
    // The API catalog half: still loading is never ready, a settled failure is.
    ['listed but the catalog is still loading → not ready', { storageStatus: 'connected', driveListed: true, catalogStatus: 'loading' }, false],
    ['storage error but the catalog is still loading → not ready', { storageStatus: 'error', catalogStatus: 'loading' }, false],
    ['a list error but the catalog is still loading → not ready', { storageStatus: 'connected', driveListError: 'Drive said no', catalogStatus: 'loading' }, false],
    ['listed, catalog served from cache → ready', { storageStatus: 'connected', driveListed: true, catalogStatus: 'cached' }, true],
    ['listed, catalog unavailable → ready', { storageStatus: 'connected', driveListed: true, catalogStatus: 'unavailable' }, true],
  ];
  it.each(cases)('%s', (_name, overrides, expected) => {
    expect(followerShelfReady({ ...base, ...overrides })).toBe(expected);
  });
});

describe('FOLLOWER_COPY', () => {
  it.each([
    [FOLLOWER_COPY.notHeld, "You don't have this chart"],
    [FOLLOWER_COPY.differs, "Your copy differs from the leader's"],
    [FOLLOWER_COPY.checking, 'Checking your library…'],
    [FOLLOWER_COPY.following('Eric'), 'Following Eric'],
  ])('%s', (actual, expected) => {
    expect(actual).toBe(expected);
  });
});

describe('resolveFollowerChart: a leader on the chords view of a chart the follower holds (#1087)', () => {
  const V = 'a'.repeat(64);
  const chordsView = (o: Partial<SharedSong> = {}) => song({ source: 'barstock', view: 'chords', chartId: 'neonscribe/all-of-me', version: V, ...o });
  const generateAom: FollowerChart = { kind: 'generate', entry: hostedLy, holdingKind: 'hosted:lilypond' };

  it.each([true, false])('a hosted LilyPond row resolves to the chords outcome, its fallback the PDF (shelf ready: %s)', (ready) => {
    expect(resolveFollowerChart(chordsView(), shelf, ready)).toEqual({
      kind: 'chords', entry: hostedLy, sha256: V, holdingKind: 'hosted:lilypond', fallback: generateAom,
    });
  });
  it('an older leader (no view) resolves as before', () => {
    expect(outcome(resolveFollowerChart(chordsView({ view: undefined }), shelf, true))).toBe('generate id-aom (hosted:lilypond)');
  });
  it('a version that is not a Core hash resolves as before', () => {
    expect(outcome(resolveFollowerChart(chordsView({ version: 'abc' }), shelf, true))).toBe('generate id-aom (hosted:lilypond)');
  });
  it('a chart id the shelf does not have resolves to generate by title', () => {
    expect(outcome(resolveFollowerChart(chordsView({ chartId: 'neonscribe/not-here' }), shelf, true))).toBe('generate by title');
  });
  it("a Drive-won LilyPond row standing in for the twin is the chords outcome, its fallback the render", () => {
    const won = s({ ...driveLy, title: 'All of Me', chart_id: 'neonscribe/all-of-me', hosted_twin: { song_id: 'id-aom', title: 'All of Me' } });
    expect(resolveFollowerChart(chordsView(), [won], true)).toEqual({
      kind: 'chords', entry: won, sha256: V, holdingKind: 'drive:lilypond',
      fallback: { kind: 'render', entry: won, holdingKind: 'drive:lilypond', differs: true },
    });
  });
  it("a leader showing the current version's form for an older copy: the form is read by that version, the copy still differs by its own", () => {
    const W = 'b'.repeat(64);
    const won = s({ ...driveLy, title: 'All of Me', chart_id: 'neonscribe/all-of-me', hosted_twin: { song_id: 'id-aom', title: 'All of Me' } });
    expect(resolveFollowerChart(chordsView({ formVersion: W }), [won], true)).toEqual({
      kind: 'chords', entry: won, sha256: W, holdingKind: 'drive:lilypond',
      fallback: { kind: 'render', entry: won, holdingKind: 'drive:lilypond', differs: true },
    });
  });
  it('a BarStock row on the shelf stays native', () => {
    const leader = song({ title: 'Hosted Blues', source: 'barstock', view: 'chords', chartId: 'musicforge/hosted-blues', version: V });
    expect(outcome(resolveFollowerChart(leader, shelf, true))).toBe('native id-hb (hosted:barstock)');
  });
  it('a hosted song with no id takes the title path, never the chords outcome', () => {
    expect(outcome(resolveFollowerChart(song({ source: 'barstock', view: 'chords', version: V }), shelf, true))).toBe('generate id-aom (hosted:lilypond)');
  });
  it('the load key names the chords kind and the entry', () => {
    const leader = chordsView();
    expect(followerLoadKey(leader, resolveFollowerChart(leader, shelf, true))).toMatch(/\|chords\|id-aom$/);
  });
  it('the load key of the chords outcome differs from its fallback\'s, so the form settling to nothing reloads', () => {
    const leader = chordsView();
    const chords = resolveFollowerChart(leader, shelf, true);
    expect(chords?.kind).toBe('chords');
    const fallback = chords?.kind === 'chords' ? chords.fallback : null;
    expect(followerLoadKey(leader, chords)).not.toBe(followerLoadKey(leader, fallback));
  });
  it('a chords share and a sheet share of the same chart resolve to outcomes with different load keys', () => {
    const chordsLeader = chordsView();
    const sheetLeader = song({ source: 'standard', chartId: 'neonscribe/all-of-me', version: V });
    expect(followerLoadKey(chordsLeader, resolveFollowerChart(chordsLeader, shelf, true)))
      .not.toBe(followerLoadKey(sheetLeader, resolveFollowerChart(sheetLeader, shelf, true)));
  });
  it('is recorded as the follower\'s own copy, as a tap on it is', () => {
    expect(followedViewRecording(resolveFollowerChart(chordsView(), shelf, true))).toEqual({ history: true, telemetry: true, title: 'All of Me', songID: 'id-aom' });
  });
});

describe('chordsViewShareHash', () => {
  const V = 'a'.repeat(64);
  const share = { source: 'barstock', view: 'chords', chartId: 'neonscribe/all-of-me', version: V } as const;
  it('is the version of a chords view of one of Eric\'s charts', () => {
    expect(chordsViewShareHash(share)).toBe(V);
  });
  it.each<[string, Partial<SharedSong>]>([
    ['no view', { view: undefined }],
    ['another source', { source: 'standard' }],
    ['another publisher', { chartId: 'nico/x' }],
    ['a version that is not a hash', { version: 'abc' }],
    ['no chart id', { chartId: undefined }],
    ['no version', { version: undefined }],
  ])('is null with %s', (_name, o) => {
    expect(chordsViewShareHash({ ...share, ...o })).toBeNull();
  });
  it("is the form's version when the leader shows another version's form than its copy's", () => {
    const W = 'b'.repeat(64);
    expect(chordsViewShareHash({ ...share, formVersion: W })).toBe(W);
  });
  it('is the version when the form version is not a hash', () => {
    expect(chordsViewShareHash({ ...share, formVersion: 'abc' })).toBe(V);
  });
  it('is null with a form version but no chords view', () => {
    expect(chordsViewShareHash({ ...share, view: undefined, formVersion: 'b'.repeat(64) })).toBeNull();
  });
});

describe('followerChordsSong', () => {
  const form = parseCoreForm(canthelp) as CoreForm;
  it("is the leader's projection as a barstock row, with the follower's Lyrics", () => {
    const row = followerChordsSong(hostedLy, form, true);
    expect(row).toMatchObject({ format: 'barstock', default_key: 'Eb', song_id: 'id-aom', title: 'All of Me' });
    expect(row?.chart_content).toBe(chordsViewChart(form, { songID: 'id-aom', composer: undefined }, { lyrics: true }).chartContent);
    expect(row?.chart_content).toContain('^');
  });
  it('with Lyrics off the text holds no lyric marker', () => {
    const row = followerChordsSong(hostedLy, form, false);
    expect(row?.chart_content).toBe(chordsViewChart(form, { songID: 'id-aom', composer: undefined }, { lyrics: false }).chartContent);
    expect(row?.chart_content).not.toContain('^');
  });
  it('is null for a form the view refuses', () => {
    expect(followerChordsSong(hostedLy, { ...form, unresolved: ['multi-score'] }, true)).toBeNull();
  });
  it('is null when the projection throws', () => {
    expect(followerChordsSong(hostedLy, { ...form, measures: null } as unknown as CoreForm, true)).toBeNull();
  });
});

describe('followerChartAfterForm', () => {
  const V = 'a'.repeat(64);
  const fallback: FollowerChart = { kind: 'generate', entry: hostedLy, holdingKind: 'hosted:lilypond' };
  const chords: FollowerChart = { kind: 'chords', entry: hostedLy, sha256: V, holdingKind: 'hosted:lilypond', fallback };
  const native: FollowerChart = { kind: 'native', entry: hostedBs, holdingKind: 'hosted:barstock', differs: false };
  it('keeps the chords outcome while the form is pending', () => {
    expect(followerChartAfterForm(chords, { pending: true, song: null })).toBe(chords);
  });
  it('falls back once the form settled with no chart', () => {
    expect(followerChartAfterForm(chords, { pending: false, song: null })).toBe(fallback);
  });
  it('keeps the chords outcome when the form gave a chart', () => {
    expect(followerChartAfterForm(chords, { pending: false, song: hostedBs })).toBe(chords);
  });
  it.each([null, native])('passes anything else through (%#)', (chart) => {
    expect(followerChartAfterForm(chart, { pending: false, song: null })).toBe(chart);
  });
});

describe("resolveFollowerChart: a stand-in, the follower's own chart of the song (chart import Phase 3, Part B)", () => {
  const ctx = {
    pick: (group: SongGroup) => preferredVersion(group, { instrument: { transposition: 'C', clef: 'treble' }, uid: 'u1', publisher: null, pinnedSongId: null }),
    uid: 'u1',
    publisher: null,
  };
  const ownPdf = s({ title: 'Autumn Leaves', song_id: 'drv:al', format: 'pdf-upload', pdf_file_id: 'al', chart_sha256: 'y', default_key: 'am', owner_id: 'u1' });
  const samePdf = s({ title: 'Autumn Leaves', song_id: 'drv:alx', format: 'pdf-upload', pdf_file_id: 'alx', chart_sha256: 'x', default_key: 'am', owner_id: 'u1' });
  const hostedAl = s({ title: 'Autumn Leaves', song_id: 'id-al', format: 'standard', default_key: 'gm' });
  const ownBs = bs({ title: 'Autumn leaves', song_id: 'drv:albs', chart_content: '| Cm7 |' });
  const ownLy = s({ title: 'Autumn Leaves', song_id: 'drv:ally', format: 'lilypond', ly_file_id: 'ally', chart_sha256: 'v-al' });
  const pdfShare = song({ title: 'Autumn Leaves', source: 'pdf', userHeld: true, version: 'x', concertKey: '' });
  const idShare = song({ title: 'Autumn Leaves', source: 'barstock', userHeld: true, chartId: 'eric/autumn-leaves', concertKey: 'gm' });

  it("a PDF share with no id, the follower's own PDF of the song with other bytes → drive-pdf with a stand-in", () => {
    const res = resolveFollowerChart(pdfShare, [ownPdf], true, ctx);
    expect(res).toMatchObject({ kind: 'drive-pdf', entry: ownPdf, holdingKind: 'drive:pdf', differs: false });
    expect(res && 'standIn' in res ? res.standIn : null).toMatchObject({ entry: ownPdf, via: 'song', whose: 'own' });
  });
  it('the same bytes on the shelf → drive-pdf with no stand-in (the exact match wins)', () => {
    const res = resolveFollowerChart(pdfShare, [ownPdf, samePdf], true, ctx);
    expect(res).toEqual({ kind: 'drive-pdf', entry: samePdf, holdingKind: 'drive:pdf', differs: false });
    expect(res).not.toHaveProperty('standIn');
  });
  it("only the catalog's chart of the song → generate with that entry, whose 'catalog'", () => {
    const res = resolveFollowerChart(pdfShare, [hostedAl], true, ctx);
    expect(res).toMatchObject({ kind: 'generate', entry: hostedAl, holdingKind: 'hosted:lilypond' });
    expect(res && 'standIn' in res ? res.standIn : null).toMatchObject({ entry: hostedAl, via: 'song', whose: 'catalog' });
  });
  it('the shelf not ready → pending, never a stand-in', () => {
    expect(resolveFollowerChart(pdfShare, [ownPdf], false, ctx)).toEqual({ kind: 'pending' });
    expect(resolveFollowerChart(idShare, [ownBs], false, ctx)).toEqual({ kind: 'pending' });
  });
  it('a user-held share with no id and no hash, the shelf not ready → pending with the stand-in argument (Decision 8), not held without it', () => {
    const noHash = song({ title: 'Autumn Leaves', userHeld: true });
    expect(resolveFollowerChart(noHash, [ownPdf], false, ctx)).toEqual({ kind: 'pending' });
    expect(resolveFollowerChart(noHash, [], false, ctx)).toEqual({ kind: 'pending' });
    expect(resolveFollowerChart(noHash, [ownPdf], false)).toEqual({ kind: 'not-held' });
    expect(resolveFollowerChart(noHash, [ownPdf], true, ctx)).toMatchObject({ kind: 'drive-pdf', entry: ownPdf });
  });
  it('nothing of the song on the shelf → not held', () => {
    expect(resolveFollowerChart(pdfShare, shelf, true, ctx)).toEqual({ kind: 'not-held' });
    expect(resolveFollowerChart(idShare, shelf, true, ctx)).toEqual({ kind: 'not-held', publisher: 'eric' });
  });
  it("a chart id share not held, the follower's own BarStock 'Autumn leaves' → native with a stand-in", () => {
    const res = resolveFollowerChart(idShare, [ownBs], true, ctx);
    expect(res).toMatchObject({ kind: 'native', entry: ownBs, holdingKind: 'drive:barstock', differs: false });
    expect(res && 'standIn' in res ? res.standIn : null).toMatchObject({ entry: ownBs, via: 'song', whose: 'own' });
  });
  it("a Drive LilyPond stand-in → render, never differing, never the chords outcome", () => {
    const res = resolveFollowerChart({ ...idShare, view: 'chords', version: 'v-other' }, [ownLy], true, ctx);
    expect(res).toMatchObject({ kind: 'render', entry: ownLy, holdingKind: 'drive:lilypond', differs: false });
    expect(res && 'standIn' in res ? res.standIn?.via : null).toBe('song');
  });
  it("an own PDF stand-in in another key than the leader's carries both keys", () => {
    const res = resolveFollowerChart({ ...pdfShare, concertKey: 'gm' }, [ownPdf], true, ctx);
    expect(res && 'standIn' in res ? res.standIn?.keys : null).toEqual({ own: 'am', theirs: 'gm' });
  });
  it('without the stand-in argument every outcome is as before', () => {
    expect(resolveFollowerChart(pdfShare, [ownPdf], true)).toEqual({ kind: 'not-held' });
    expect(resolveFollowerChart(pdfShare, [hostedAl], true)).toEqual({ kind: 'not-held' });
    expect(resolveFollowerChart(pdfShare, [ownPdf, samePdf], true)).toEqual({ kind: 'drive-pdf', entry: samePdf, holdingKind: 'drive:pdf', differs: false });
    expect(resolveFollowerChart(idShare, [ownBs], true)).toEqual({ kind: 'not-held', publisher: 'eric' });
    expect(resolveFollowerChart(pdfShare, [ownPdf], false)).toEqual({ kind: 'pending' });
  });
  it('a hosted share with no id (rule 4) is unchanged: the title path over hosted entries only', () => {
    const hostedShare = song({ title: 'Autumn Leaves', source: 'standard' });
    expect(resolveFollowerChart(hostedShare, [ownPdf, ownBs], true, ctx)).toEqual({ kind: 'generate' });
    expect(resolveFollowerChart(hostedShare, [ownPdf, hostedAl], true, ctx)).toEqual({ kind: 'generate', entry: hostedAl, holdingKind: 'hosted:lilypond' });
  });
  it("a stand-in records History with the follower's own copy's title, and telemetry only as its kind does", () => {
    expect(followedViewRecording(resolveFollowerChart(idShare, [ownBs], true, ctx))).toEqual({ history: true, telemetry: false, title: 'Autumn leaves', songID: 'drv:albs' });
    expect(followedViewRecording(resolveFollowerChart(pdfShare, [hostedAl], true, ctx))).toEqual({ history: true, telemetry: true, title: 'Autumn Leaves', songID: 'id-al' });
  });
});

describe('standInOpenKey', () => {
  const hosted = s({ title: 'Autumn Leaves', song_id: 'id-al', format: 'standard', default_key: 'am' });
  const driveLy = s({ title: 'Autumn Leaves', song_id: 'drv:ally', format: 'lilypond', ly_file_id: 'ally', default_key: 'am' });
  it("the leader's key when there is one", () => {
    expect(standInOpenKey({ concertKey: 'gm' }, hosted)).toBe('gm');
    expect(standInOpenKey({ concertKey: 'gm' }, driveLy)).toBe('gm');
  });
  it("no leader's key: a hosted entry's own default key", () => {
    expect(standInOpenKey({ concertKey: '' }, hosted)).toBe('am');
  });
  it("no leader's key: null for a Drive LilyPond chart (its Core's own key)", () => {
    expect(standInOpenKey({ concertKey: '' }, driveLy)).toBeNull();
  });
  it("an uploaded PDF: its own key, never the leader's (History records the key the PDF is in)", () => {
    const pdf = s({ title: 'Autumn Leaves', song_id: 'drv:alp', format: 'pdf-upload', pdf_file_id: 'alp', default_key: 'Am' });
    expect(standInOpenKey({ concertKey: 'gm' }, pdf)).toBe('am');
    expect(standInOpenKey({ concertKey: '' }, pdf)).toBe('am');
    expect(standInOpenKey({ concertKey: 'gm' }, s({ ...pdf, default_key: '' }))).toBeNull();
  });
});

describe('pdfByHash: one song of a PDF with many songs', () => {
  const entry = (title: string, first: number, last: number): SongSummary => s({
    title, song_id: `drv:abc#p${first}-${last}`, format: 'pdf-upload', pdf_file_id: 'abc', default_key: '',
    chart_sha256: 'h', pdf_pages: { first, last }, collection_id: 'abc',
  });
  const first = entry('All of Me', 1, 6);
  const second = entry('Wave', 7, 12);

  it("a share with pages picks the follower's entry of those bytes and that range", () => {
    for (const shelf of [[first, second], [second, first]]) {
      expect(pdfByHash({ source: 'pdf', version: 'h', title: 'Wave', pages: '7-12' }, shelf)).toMatchObject({ entry: second });
    }
    expect(pdfByHash({ source: 'pdf', version: 'h', title: 'Wave', pages: '1-6' }, [first, second])).toMatchObject({ entry: first });
    expect(pdfByHash({ source: 'pdf', version: 'h', title: 'Wave', pages: '13-14' }, [first, second])).toBeNull();
  });

  it('a share without pages never picks an entry', () => {
    expect(pdfByHash({ source: 'pdf', version: 'h', title: 'Wave' }, [first, second])).toBeNull();
  });

  it('resolveFollowerChart opens the entry of the leader\'s range', () => {
    // The range wins over the title: the leader's song is pages 1-6, whatever the follower's shelf calls it.
    const leaderSong = song({ title: 'Wave', source: 'pdf', version: 'h', userHeld: true, pages: '1-6' });
    expect(outcome(resolveFollowerChart(leaderSong, [second, first], true))).toBe('drive-pdf drv:abc#p1-6 (drive:pdf)');
  });
});
