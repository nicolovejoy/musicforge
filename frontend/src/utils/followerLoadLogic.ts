// The Groove Sync follower's PDF load state (#1073). One state, and what is on
// screen is a pure function of it and the key the leader is sharing now
// ("wanted"). A document is drawn only when its key is the wanted key.

export type FollowerLoadTone = 'danger' | 'notice';

export interface FollowerLoadState {
  /** Key of the one load in flight, or null. No load starts while this is set. */
  running: string | null;
  /** The last document that loaded, held while another loads. */
  doc: { key: string; url: string } | null;
  /** The last failure. Forgotten when a document loads. */
  failure: { key: string; text: string; tone: FollowerLoadTone } | null;
}

export const initialFollowerLoadState: FollowerLoadState = { running: null, doc: null, failure: null };

export type FollowerLoadAction =
  | { type: 'started'; key: string }
  | { type: 'loaded'; key: string; url: string }
  | { type: 'failed'; key: string; text: string; tone: FollowerLoadTone }
  /** The load for `key` settled after the leader moved on; its result was thrown away. */
  | { type: 'superseded'; key: string }
  /** The viewer could not read the document at `url`. */
  | { type: 'docFailed'; url: string; text: string }
  /** Take the document off screen and forget it and any failure. */
  | { type: 'dropped' };

function settle(state: FollowerLoadState, key: string): string | null {
  return state.running === key ? null : state.running;
}

export function followerLoadReducer(state: FollowerLoadState, action: FollowerLoadAction): FollowerLoadState {
  switch (action.type) {
    case 'started':
      return { ...state, running: action.key };
    case 'loaded':
      return { running: settle(state, action.key), doc: { key: action.key, url: action.url }, failure: null };
    case 'failed':
      return { ...state, running: settle(state, action.key), failure: { key: action.key, text: action.text, tone: action.tone } };
    case 'superseded':
      return { ...state, running: settle(state, action.key) };
    case 'docFailed':
      if (state.doc?.url !== action.url) return state;
      return { ...state, failure: { key: state.doc.key, text: action.text, tone: 'danger' } };
    case 'dropped':
      if (state.doc === null && state.failure === null) return state;
      return { ...state, doc: null, failure: null };
  }
}

export interface FollowerLoadView {
  /** The document to draw, or null. */
  docUrl: string | null;
  loading: boolean;
  error: { text: string; tone: FollowerLoadTone } | null;
}

const NOTHING: FollowerLoadView = { docUrl: null, loading: false, error: null };

/** What the follower shows. `wanted` is the load key of the chart the leader
 *  is sharing when that chart is drawn from a PDF, and null otherwise. */
export function followerLoadView(state: FollowerLoadState, wanted: string | null): FollowerLoadView {
  if (wanted === null) return NOTHING;
  if (state.failure?.key === wanted) {
    return { docUrl: null, loading: false, error: { text: state.failure.text, tone: state.failure.tone } };
  }
  if (state.doc?.key === wanted) return { docUrl: state.doc.url, loading: false, error: null };
  return { docUrl: null, loading: true, error: null };
}

/** A load that has run this long and is still wanted is treated as a throw
 *  (`failed`). The download and the Drive reads have no deadline of their
 *  own, and one load at a time means a load that never settles would block
 *  every later chart. */
export const FOLLOWER_LOAD_CEILING_MS = 120_000;

/** A load no longer wanted gives up its slot after this long unwanted without
 *  a break (`superseded`), so the chart wanted now can start. */
export const FOLLOWER_SUPERSEDED_GRACE_MS = 30_000;

/** When the follower gives up on a load in flight: the ceiling after it
 *  started, or the grace after it stopped being wanted (null while wanted),
 *  whichever comes first. Times in ms on one clock. */
export function followerLoadGiveUpAt(startedAt: number, unwantedSince: number | null): number {
  const ceiling = startedAt + FOLLOWER_LOAD_CEILING_MS;
  if (unwantedSince === null) return ceiling;
  return Math.min(ceiling, unwantedSince + FOLLOWER_SUPERSEDED_GRACE_MS);
}

/** What giving up on the load for `key` reports: a failure when the key is
 *  still the wanted one, otherwise `superseded`. */
export function followerLoadGiveUp(key: string, wanted: string | null): 'failed' | 'superseded' {
  return wanted === key ? 'failed' : 'superseded';
}

/** The key to start loading now, or null. One load at a time: nothing starts
 *  while one runs, and a key that loaded or failed is not asked for again. */
export function nextFollowerLoad(state: FollowerLoadState, wanted: string | null): string | null {
  if (wanted === null || state.running !== null) return null;
  if (state.doc?.key === wanted || state.failure?.key === wanted) return null;
  return wanted;
}
