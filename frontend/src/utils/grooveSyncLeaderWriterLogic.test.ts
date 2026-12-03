import { describe, expect, it } from 'vitest';
import type { Playhead, SharedSong } from '@/services/grooveSyncService';
import { isSameSharedSong, sharedSongIdentity } from './grooveSyncHelpers';
import {
  initialLeaderWriterState,
  leaderWriteTiming,
  leaderWriterReducer,
  nextLeaderWrite,
  type IssuedLeaderWrite,
  type LeaderWrite,
  type LeaderWriterAction,
  type LeaderWriterState,
} from './grooveSyncLeaderWriterLogic';

type Name = 'A' | 'B' | 'C';
const PAGE_COUNT: Record<Name, number | undefined> = { A: 3, B: 2, C: undefined };

/** A is 3 pages, B is 2 pages, C is a BarStock chart with no pages. */
function song(name: Name, page = 0, opts: { loaded?: boolean; octave?: number } = {}): SharedSong {
  const loaded = opts.loaded ?? true;
  const out: SharedSong = {
    title: `Song ${name}`,
    concertKey: 'c',
    source: name === 'C' ? 'barstock' : 'standard',
    octaveOffset: opts.octave ?? 0,
    currentPage: page,
    chartId: `chart-${name}`,
  };
  const count = PAGE_COUNT[name];
  if (loaded && count !== undefined) out.pageCount = count;
  return out;
}

function playhead(measure = 0, playing = true): Playhead {
  return { bpm: 120, beatsPerMeasure: 4, playing, originMeasure: measure, originAt: new Date(1_000_000 + measure * 1000) };
}

function run(...actions: LeaderWriterAction[]): LeaderWriterState {
  return actions.reduce(leaderWriterReducer, initialLeaderWriterState);
}

function reduce(state: LeaderWriterState, ...actions: LeaderWriterAction[]): LeaderWriterState {
  return actions.reduce(leaderWriterReducer, state);
}

/** Take the next write and say it was issued. */
function issue(state: LeaderWriterState): { state: LeaderWriterState; issued: IssuedLeaderWrite } {
  const issued = nextLeaderWrite(state);
  if (!issued) throw new Error('expected a write');
  return { state: leaderWriterReducer(state, { type: 'issued', issued }), issued };
}

function leadingOnA(page = 0): LeaderWriterState {
  return issue(run({ type: 'started' }, { type: 'wantSong', song: song('A', page) })).state;
}

describe('grooveSyncLeaderWriterLogic', () => {
  it('writes nothing until leading; then the first song is a create with songSeq 1 and no playhead', () => {
    const idle = reduce(initialLeaderWriterState, { type: 'wantSong', song: song('A') });
    expect(nextLeaderWrite(idle)).toBeNull();
    // `started` starts from nothing, so what the viewer shows is said after it.
    const state = reduce(idle, { type: 'started' }, { type: 'wantSong', song: song('A') });
    const next = nextLeaderWrite(state);
    expect(next).toEqual({
      run: 1,
      n: 1,
      write: { kind: 'create', song: { ...song('A'), songSeq: 1 }, playhead: null },
    });
    expect(leaderWriteTiming(next!.write)).toBe('now');
  });

  it('writes nothing more once what is wanted is written', () => {
    expect(nextLeaderWrite(leadingOnA())).toBeNull();
    const again = reduce(leadingOnA(), { type: 'wantSong', song: song('A') });
    expect(nextLeaderWrite(again)).toBeNull();
  });

  it('a page turn on the same song is an update of the whole song, the playhead kept, waiting the window', () => {
    const state = reduce(leadingOnA(), { type: 'wantSong', song: song('A', 1) });
    const next = nextLeaderWrite(state)!;
    expect(next.n).toBe(2);
    expect(next.write).toEqual({ kind: 'update', song: { ...song('A', 1), songSeq: 1 }, playhead: 'keep' });
    expect(leaderWriteTiming(next.write)).toBe('window');
  });

  it('another song is a song write with the next songSeq, now', () => {
    const state = reduce(leadingOnA(), { type: 'wantSong', song: song('B') });
    const next = nextLeaderWrite(state)!;
    expect(next.write).toEqual({ kind: 'song', song: { ...song('B'), songSeq: 2 }, playhead: null });
    expect(leaderWriteTiming(next.write)).toBe('now');
  });

  it('a playhead made for A is deleted when the song goes to B', () => {
    let state = reduce(leadingOnA(), { type: 'wantPlayhead', forSong: song('A'), playhead: playhead(2) });
    state = issue(state).state;
    state = reduce(state, { type: 'wantSong', song: song('B') });
    const next = nextLeaderWrite(state)!;
    expect(next.write.kind).toBe('song');
    expect((next.write as Extract<LeaderWrite, { kind: 'song' }>).playhead).toBeNull();
  });

  it('a playhead said for B before B is shown goes out with the song write, stamped with its songSeq', () => {
    const ph = playhead(5);
    const state = reduce(leadingOnA(), { type: 'wantPlayhead', forSong: song('B'), playhead: ph }, { type: 'wantSong', song: song('B') });
    const next = nextLeaderWrite(state)!;
    expect(next.write).toEqual({ kind: 'song', song: { ...song('B'), songSeq: 2 }, playhead: { ...ph, songSeq: 2 } });
  });

  it('a playhead for the open song is an update of the playhead alone, now, and a fresh intent always writes', () => {
    const ph = playhead(3);
    let state = reduce(leadingOnA(), { type: 'wantPlayhead', forSong: song('A'), playhead: ph });
    const first = nextLeaderWrite(state)!;
    expect(first.write).toEqual({ kind: 'update', song: 'keep', playhead: { ...ph, songSeq: 1 } });
    expect(leaderWriteTiming(first.write)).toBe('now');
    state = issue(state).state;
    expect(nextLeaderWrite(state)).toBeNull();
    state = reduce(state, { type: 'wantPlayhead', forSong: song('A'), playhead: ph });
    expect(nextLeaderWrite(state)!.write).toEqual({ kind: 'update', song: 'keep', playhead: { ...ph, songSeq: 1 } });
  });

  it('a playhead for another song than the open one writes nothing', () => {
    const state = reduce(leadingOnA(), { type: 'wantPlayhead', forSong: song('B'), playhead: playhead(1) });
    expect(nextLeaderWrite(state)).toBeNull();
  });

  it('a rendition edit on the same song carries the whole song with the songSeq unchanged', () => {
    const state = reduce(leadingOnA(1), { type: 'wantSong', song: song('A', 1, { octave: 1 }) });
    expect(nextLeaderWrite(state)!.write).toEqual({
      kind: 'update',
      song: { ...song('A', 1, { octave: 1 }), songSeq: 1 },
      playhead: 'keep',
    });
  });

  it('the writer owns songSeq: one on a wanted song is dropped', () => {
    const state = run({ type: 'started' }, { type: 'wantSong', song: { ...song('A'), songSeq: 9 } });
    expect(state.wanted).not.toHaveProperty('songSeq');
    const write = nextLeaderWrite(state)!.write as Extract<LeaderWrite, { kind: 'create' }>;
    expect(write.song.songSeq).toBe(1);
  });

  it('after a failed update the next write is a create of the latest wanted state, with a new songSeq and the matching playhead', () => {
    const ph = playhead(4);
    let state = reduce(leadingOnA(), { type: 'wantSong', song: song('A', 1) });
    const update = issue(state);
    state = reduce(update.state, { type: 'failed', run: update.issued.run, n: update.issued.n });
    state = reduce(state, { type: 'wantSong', song: song('A', 2) }, { type: 'wantPlayhead', forSong: song('A'), playhead: ph });
    expect(nextLeaderWrite(state)).toEqual({
      run: 1,
      n: 3,
      write: { kind: 'create', song: { ...song('A', 2), songSeq: 2 }, playhead: { ...ph, songSeq: 2 } },
    });
  });

  it('offers a create again right after a failed create, so the caller must limit retries itself', () => {
    const first = issue(run({ type: 'started' }, { type: 'wantSong', song: song('A') }));
    expect(first.issued.write.kind).toBe('create');
    const failed = reduce(first.state, { type: 'failed', run: first.issued.run, n: first.issued.n });
    const again = nextLeaderWrite(failed);
    expect(again?.write.kind).toBe('create');
    expect(again?.n).toBe(2);
  });

  it('ignores a failure of a write older than the latest create, one from before a stop, and writes nothing once stopped', () => {
    // n=1 create, n=2 update fails, n=3 create issued; then n=2 fails again: ignored.
    let state = reduce(leadingOnA(), { type: 'wantSong', song: song('A', 1) });
    const update = issue(state);
    state = reduce(update.state, { type: 'failed', run: 1, n: 2 });
    const create = issue(state);
    expect(create.issued.write.kind).toBe('create');
    expect(create.issued.n).toBe(3);
    state = reduce(create.state, { type: 'failed', run: 1, n: 2 });
    expect(state.written).not.toBeNull();
    expect(nextLeaderWrite(state)).toBeNull();
    // A failure of the latest create itself counts.
    expect(reduce(state, { type: 'failed', run: 1, n: 3 }).written).toBeNull();

    // A failure from before stopped then started is ignored.
    const stopped = reduce(state, { type: 'stopped' });
    expect(stopped.run).toBe(1);
    expect(nextLeaderWrite(reduce(stopped, { type: 'wantSong', song: song('A') }))).toBeNull();
    const restarted = reduce(stopped, { type: 'started' }, { type: 'wantSong', song: song('A') });
    expect(restarted.run).toBe(2);
    const first = issue(restarted);
    expect(first.issued).toMatchObject({ run: 2, n: 1 });
    expect(reduce(first.state, { type: 'failed', run: 1, n: 1 }).written).not.toBeNull();
    // A failure while not leading is ignored too.
    expect(reduce(stopped, { type: 'failed', run: 1, n: 1 })).toEqual(stopped);
  });

  it('B then A with no write between is one update of A, never a write of B, and no songSeq change', () => {
    let state = reduce(leadingOnA(), { type: 'wantSong', song: song('B') }, { type: 'wantSong', song: song('A', 1) });
    const next = nextLeaderWrite(state)!;
    expect(next.write).toEqual({ kind: 'update', song: { ...song('A', 1), songSeq: 1 }, playhead: 'keep' });
    state = reduce(leadingOnA(), { type: 'wantSong', song: song('B') }, { type: 'wantSong', song: song('A') });
    expect(nextLeaderWrite(state)).toBeNull();
  });

  describe('resumed (a leader came back after a reload)', () => {
    const onDoc = { ...song('A', 2), songSeq: 4 };

    it('adopts the song on the doc and writes only a playhead clear, with no songSeq change', () => {
      const state = run({ type: 'resumed', song: onDoc });
      expect(state).toMatchObject({ leading: true, run: 1, written: onDoc, seq: 4 });
      const { state: after, issued } = issue(state);
      expect(issued.write).toEqual({ kind: 'update', song: 'keep', playhead: null });
      expect(leaderWriteTiming(issued.write)).toBe('now');
      expect(nextLeaderWrite(after)).toBeNull();
    });

    it('the same chart on another page is an update; another chart is a song change with the next songSeq', () => {
      const cleared = issue(run({ type: 'resumed', song: onDoc })).state;
      const samePage0 = nextLeaderWrite(reduce(cleared, { type: 'wantSong', song: song('A', 0) }))!;
      expect(samePage0.write).toEqual({ kind: 'update', song: { ...song('A', 0), songSeq: 4 }, playhead: 'keep' });
      const other = nextLeaderWrite(reduce(cleared, { type: 'wantSong', song: song('B') }))!;
      expect(other.write).toEqual({ kind: 'song', song: { ...song('B'), songSeq: 5 }, playhead: null });
    });

    it('a doc with no song, or a song with no songSeq, writes nothing until a viewer says a song, then creates', () => {
      for (const found of [null, song('A', 1)]) {
        const state = run({ type: 'resumed', song: found });
        expect(state.leading).toBe(true);
        expect(nextLeaderWrite(state)).toBeNull();
        const next = nextLeaderWrite(reduce(state, { type: 'wantSong', song: song('B') }))!;
        expect(next.write).toEqual({ kind: 'create', song: { ...song('B'), songSeq: 1 }, playhead: null });
      }
    });

    it('is a new run: a failure from the run before it is ignored', () => {
      const before = leadingOnA();
      const state = reduce(before, { type: 'stopped' }, { type: 'resumed', song: onDoc });
      expect(state.run).toBe(2);
      expect(reduce(state, { type: 'failed', run: 1, n: 1 }).written).toEqual(onDoc);
    });
  });

  describe('random sequences', () => {
    function lcg(seed: number): () => number {
      let s = seed >>> 0;
      return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 0x100000000;
      };
    }

    interface Doc {
      currentSong: SharedSong;
      playhead: Playhead | null;
    }

    function withoutSeq(s: SharedSong): SharedSong {
      const { songSeq: _songSeq, ...rest } = s;
      void _songSeq;
      return rest;
    }

    it('keeps the doc one song, its page counts and playhead belonging to it, over 300 runs of 40 steps', () => {
      const names: Name[] = ['A', 'B', 'C'];
      for (let seedRun = 0; seedRun < 300; seedRun++) {
        const rand = lcg(seedRun + 1);
        const pick = (n: number) => Math.floor(rand() * n);
        let state = reduce(initialLeaderWriterState, { type: 'started' });
        let doc: Doc | null = null;

        for (let step = 0; step < 40; step++) {
          const label = `run ${seedRun} step ${step}`;
          const op = pick(3);
          if (op === 0) {
            const name = names[pick(3)];
            const count = PAGE_COUNT[name];
            const page = count === undefined ? 0 : pick(count);
            state = reduce(state, { type: 'wantSong', song: song(name, page, { loaded: pick(2) === 0, octave: pick(2) }) });
          } else if (op === 1) {
            const name = names[pick(3)];
            state = reduce(state, {
              type: 'wantPlayhead',
              forSong: song(name),
              playhead: pick(3) === 0 ? null : playhead(pick(50)),
            });
          } else {
            const issued = nextLeaderWrite(state);
            if (issued) {
              state = leaderWriterReducer(state, { type: 'issued', issued });
              const write = issued.write;
              const failed = pick(10) === 0 || (doc === null && write.kind !== 'create');
              if (failed) {
                state = leaderWriterReducer(state, { type: 'failed', run: issued.run, n: issued.n });
              } else {
                const before: Doc | null = doc;
                if (write.kind === 'create' || write.kind === 'song') {
                  doc = { currentSong: write.song, playhead: write.playhead };
                } else {
                  doc = {
                    currentSong: write.song === 'keep' ? doc!.currentSong : write.song,
                    playhead: write.playhead === 'keep' ? doc!.playhead : write.playhead,
                  };
                }
                // songSeq changes exactly when the song's identity changed or the write was a create.
                const carriesSong = write.kind !== 'update' || write.song !== 'keep';
                if (carriesSong) {
                  const changedIdentity = !before || !isSameSharedSong(before.currentSong, doc.currentSong);
                  const seqChanged = before?.currentSong.songSeq !== doc.currentSong.songSeq;
                  expect(seqChanged, `${label} songSeq`).toBe(write.kind === 'create' || changedIdentity);
                } else {
                  expect(doc.currentSong.songSeq, `${label} songSeq kept`).toBe(before!.currentSong.songSeq);
                }
                // After a successful flush everything wanted is written.
                expect(nextLeaderWrite(state), `${label} settled`).toBeNull();
                expect(withoutSeq(doc.currentSong), `${label} song`).toEqual(state.wanted);
                const intent = state.playheadIntent;
                if (state.wanted && intent && intent.song === sharedSongIdentity(state.wanted)) {
                  expect(doc.playhead, `${label} playhead`).toEqual(
                    intent.playhead ? { ...intent.playhead, songSeq: doc.currentSong.songSeq } : null,
                  );
                }
              }
            }
          }

          if (doc) {
            if (doc.playhead) expect(doc.playhead.songSeq, `${label} playhead seq`).toBe(doc.currentSong.songSeq);
            const name = (['A', 'B', 'C'] as Name[]).find((n) => doc!.currentSong.title === `Song ${n}`)!;
            const count = doc.currentSong.pageCount;
            if (count !== undefined) expect(count, `${label} pageCount`).toBe(PAGE_COUNT[name]);
          }
        }
      }
    });
  });
});
