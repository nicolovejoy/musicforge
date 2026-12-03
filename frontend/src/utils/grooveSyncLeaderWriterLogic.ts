// The Groove Sync leader's one writer (#1073, step 3). The leader's viewers say
// what they show (wantSong, wantPlayhead); this decides what to write so the
// session doc holds exactly that: the whole currentSong map, page included, in
// one field write; a song counter (songSeq) that changes with every song
// change; the playhead set or deleted in the same write as a song change.
//
// How to drive this. Two requirements on the caller:
// 1. Taking a write and recording it is one synchronous step: call
//    nextLeaderWrite(state) and dispatch `issued` for its result with no other
//    action applied in between, on state held outside React's render (a ref),
//    never through useReducer state read from a render closure. `issued`
//    clears playheadDirty, so a wantPlayhead applied between the two would be
//    marked written without being sent.
// 2. After a `failed` for a create, the caller queues no write by itself; the
//    next wantSong or wantPlayhead retries. A create that is denied would
//    otherwise be re-issued without limit, since nextLeaderWrite returns a
//    create whenever `written` is null.
import type { Playhead, SharedSong } from '@/services/grooveSyncService';
import { isSameSharedSong, sharedSongEqual, sharedSongIdentity } from './grooveSyncHelpers';

/** A same-song change (a page turn, a rendition edit) waits at most this long,
 *  from the first pending change, so a burst of turns is one write. */
export const LEADER_WRITE_WINDOW_MS = 100;

export type LeaderWrite =
  /** setDoc: the whole session doc; songStartedAt stamped. */
  | { kind: 'create'; song: SharedSong; playhead: Playhead | null }
  /** updateDoc, another song: currentSong whole, songStartedAt stamped, playhead set (null: deleted). */
  | { kind: 'song'; song: SharedSong; playhead: Playhead | null }
  /** updateDoc, the same song: each part written whole, or left as it is ('keep'). */
  | { kind: 'update'; song: SharedSong | 'keep'; playhead: Playhead | null | 'keep' };

/** A write with the run it belongs to and its number in that run. */
export interface IssuedLeaderWrite { run: number; n: number; write: LeaderWrite }

export interface LeaderWriterState {
  leading: boolean;
  /** Goes up each time leading starts; a result from an older run is ignored. */
  run: number;
  /** What the leader's viewer shows now, page included. Never carries songSeq. */
  wanted: SharedSong | null;
  /** The playhead the viewer wants, and the identity (sharedSongIdentity) of the song it was made for. */
  playheadIntent: { song: string; playhead: Playhead | null } | null;
  /** A playhead intent not yet written. */
  playheadDirty: boolean;
  /** The song this client last wrote, with its songSeq; null: the next write creates the doc. */
  written: SharedSong | null;
  /** The last songSeq used in this run. */
  seq: number;
  /** Writes issued in this run. */
  issued: number;
  /** The number of the latest create issued in this run, 0 if none. */
  lastCreate: number;
}

export const initialLeaderWriterState: LeaderWriterState = {
  leading: false, run: 0, wanted: null, playheadIntent: null, playheadDirty: false,
  written: null, seq: 0, issued: 0, lastCreate: 0,
};

export type LeaderWriterAction =
  | { type: 'started' }
  /** Leading taken back up after a reload, on the song this client's doc holds. */
  | { type: 'resumed'; song: SharedSong | null }
  | { type: 'stopped' }
  | { type: 'wantSong'; song: SharedSong }
  | { type: 'wantPlayhead'; forSong: SharedSong; playhead: Playhead | null }
  | { type: 'issued'; issued: IssuedLeaderWrite }
  | { type: 'failed'; run: number; n: number };

export function leaderWriterReducer(state: LeaderWriterState, action: LeaderWriterAction): LeaderWriterState {
  switch (action.type) {
    case 'started':
      return { ...initialLeaderWriterState, leading: true, run: state.run + 1 };
    case 'resumed': {
      const fresh = { ...initialLeaderWriterState, leading: true, run: state.run + 1 };
      const { song } = action;
      // A doc from a build before songSeq, or with no song: the next want creates.
      if (!song || typeof song.songSeq !== 'number') return fresh;
      const { songSeq, ...wanted } = song;
      // The doc's song is adopted as written and wanted, so nothing is written
      // for it. A reload stopped the metronome: the playhead is cleared.
      return {
        ...fresh,
        wanted,
        written: song,
        seq: songSeq,
        playheadIntent: { song: sharedSongIdentity(song) ?? '', playhead: null },
        playheadDirty: true,
      };
    }
    case 'stopped':
      return { ...initialLeaderWriterState, run: state.run };
    case 'wantSong': {
      const { songSeq: _songSeq, ...wanted } = action.song;
      void _songSeq;
      return { ...state, wanted };
    }
    case 'wantPlayhead':
      // Kept even when forSong is not the wanted song: a viewer's effects may
      // say the playhead before the song in one commit.
      return {
        ...state,
        playheadIntent: { song: sharedSongIdentity(action.forSong) ?? '', playhead: action.playhead },
        playheadDirty: true,
      };
    case 'issued': {
      const { run, n, write } = action.issued;
      if (run !== state.run) return state;
      if (write.kind === 'update') {
        return {
          ...state,
          issued: n,
          written: write.song === 'keep' ? state.written : write.song,
          playheadDirty: write.playhead === 'keep' ? state.playheadDirty : false,
        };
      }
      const intent = state.playheadIntent;
      return {
        ...state,
        issued: n,
        written: write.song,
        seq: write.song.songSeq ?? state.seq,
        lastCreate: write.kind === 'create' ? n : state.lastCreate,
        playheadIntent: intent && intent.song === sharedSongIdentity(write.song) ? intent : null,
        playheadDirty: false,
      };
    }
    case 'failed':
      if (!state.leading || action.run !== state.run || action.n < state.lastCreate) return state;
      return { ...state, written: null };
  }
}

function stamp(playhead: Playhead | null, songSeq: number): Playhead | null {
  return playhead ? { ...playhead, songSeq } : null;
}

/** The next write the doc needs, or null when it already holds what is wanted. */
export function nextLeaderWrite(state: LeaderWriterState): IssuedLeaderWrite | null {
  const { wanted, written } = state;
  if (!state.leading || !wanted) return null;
  const intent = state.playheadIntent && state.playheadIntent.song === sharedSongIdentity(wanted)
    ? state.playheadIntent
    : null;
  const n = state.issued + 1;
  const make = (write: LeaderWrite): IssuedLeaderWrite => ({ run: state.run, n, write });

  if (!written || !isSameSharedSong(written, wanted)) {
    const songSeq = state.seq + 1;
    const song = { ...wanted, songSeq };
    const playhead = intent ? stamp(intent.playhead, songSeq) : null;
    return make({ kind: written ? 'song' : 'create', song, playhead });
  }

  const songSeq = written.songSeq as number;
  const song = { ...wanted, songSeq };
  const songPart = sharedSongEqual(written, song) ? 'keep' : song;
  const playheadPart = state.playheadDirty && intent ? stamp(intent.playhead, songSeq) : 'keep';
  if (songPart === 'keep' && playheadPart === 'keep') return null;
  return make({ kind: 'update', song: songPart, playhead: playheadPart });
}

/** A same-song change with no playhead in it waits the window; the rest go now. */
export function leaderWriteTiming(write: LeaderWrite): 'now' | 'window' {
  return write.kind === 'update' && write.playhead === 'keep' ? 'window' : 'now';
}
