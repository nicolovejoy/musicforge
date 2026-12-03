import { describe, expect, it } from 'vitest';
import {
  FOLLOWER_LOAD_CEILING_MS,
  FOLLOWER_SUPERSEDED_GRACE_MS,
  followerLoadGiveUp,
  followerLoadGiveUpAt,
  followerLoadReducer,
  followerLoadView,
  initialFollowerLoadState,
  nextFollowerLoad,
  type FollowerLoadAction,
  type FollowerLoadState,
} from './followerLoadLogic';

function run(...actions: FollowerLoadAction[]): FollowerLoadState {
  return actions.reduce(followerLoadReducer, initialFollowerLoadState);
}

const loadedA: FollowerLoadAction[] = [
  { type: 'started', key: 'A' },
  { type: 'loaded', key: 'A', url: 'url-a' },
];

describe('followerLoadLogic', () => {
  it('starts empty: loading for a wanted key, nothing for none', () => {
    expect(followerLoadView(initialFollowerLoadState, 'A')).toEqual({ docUrl: null, loading: true, error: null });
    expect(nextFollowerLoad(initialFollowerLoadState, 'A')).toBe('A');
    expect(followerLoadView(initialFollowerLoadState, null)).toEqual({ docUrl: null, loading: false, error: null });
    expect(nextFollowerLoad(initialFollowerLoadState, null)).toBeNull();
  });

  it('draws a loaded document for its own key and starts nothing', () => {
    const state = run(...loadedA);
    expect(followerLoadView(state, 'A')).toEqual({ docUrl: 'url-a', loading: false, error: null });
    expect(nextFollowerLoad(state, 'A')).toBeNull();
  });

  it('fault 1: back on A while B runs draws A, and B settling changes nothing', () => {
    const state = run(...loadedA, { type: 'started', key: 'B' });
    const view = followerLoadView(state, 'A');
    expect(view.docUrl).toBe('url-a');
    expect(view.loading).toBe(false);
    const settled = followerLoadReducer(state, { type: 'superseded', key: 'B' });
    expect(settled.running).toBeNull();
    expect(followerLoadView(settled, 'A')).toEqual(view);
    expect(nextFollowerLoad(settled, 'A')).toBeNull();
  });

  it('fault 2: a failed B shows its error and no document when B is wanted', () => {
    const state = run(...loadedA, { type: 'started', key: 'B' }, { type: 'failed', key: 'B', text: 'render failed', tone: 'danger' });
    const view = followerLoadView(state, 'B');
    expect(view.docUrl).toBeNull();
    expect(view.error?.text).toBe('render failed');
    expect(view.loading).toBe(false);
  });

  it('fault 3: a failed B leaves A drawn clean when A is wanted', () => {
    const state = run(...loadedA, { type: 'started', key: 'B' }, { type: 'failed', key: 'B', text: 'render failed', tone: 'danger' });
    const view = followerLoadView(state, 'A');
    expect(view.docUrl).toBe('url-a');
    expect(view.error).toBeNull();
  });

  it('runs one load at a time: C waits for B to settle', () => {
    const state = run(...loadedA, { type: 'started', key: 'B' });
    expect(followerLoadView(state, 'C')).toEqual({ docUrl: null, loading: true, error: null });
    expect(nextFollowerLoad(state, 'C')).toBeNull();
    const settled = followerLoadReducer(state, { type: 'superseded', key: 'B' });
    expect(nextFollowerLoad(settled, 'C')).toBe('C');
  });

  it('a newer document replaces the old one, so A loads again', () => {
    const state = run(...loadedA, { type: 'started', key: 'B' }, { type: 'loaded', key: 'B', url: 'url-b' });
    expect(followerLoadView(state, 'A')).toEqual({ docUrl: null, loading: true, error: null });
    expect(nextFollowerLoad(state, 'A')).toBe('A');
  });

  it('does not ask again for a failed key until a document loads', () => {
    const failed = run({ type: 'started', key: 'B' }, { type: 'failed', key: 'B', text: 'x', tone: 'danger' });
    expect(nextFollowerLoad(failed, 'B')).toBeNull();
    const later = [
      { type: 'started', key: 'C' },
      { type: 'loaded', key: 'C', url: 'url-c' },
    ] as const;
    const after = later.reduce(followerLoadReducer, failed);
    expect(nextFollowerLoad(after, 'B')).toBe('B');
  });

  it('docFailed marks the held document, and ignores another url', () => {
    const state = run(...loadedA);
    const failed = followerLoadReducer(state, { type: 'docFailed', url: 'url-a', text: 'unreadable' });
    const view = followerLoadView(failed, 'A');
    expect(view.error).toEqual({ text: 'unreadable', tone: 'danger' });
    expect(view.docUrl).toBeNull();
    expect(followerLoadReducer(state, { type: 'docFailed', url: 'url-other', text: 'unreadable' })).toBe(state);
  });

  it('dropped clears the document and failure but keeps the running load', () => {
    const state = run(...loadedA, { type: 'started', key: 'B' });
    const dropped = followerLoadReducer(state, { type: 'dropped' });
    expect(dropped.doc).toBeNull();
    expect(dropped.failure).toBeNull();
    expect(dropped.running).toBe('B');
    expect(followerLoadReducer(initialFollowerLoadState, { type: 'dropped' })).toBe(initialFollowerLoadState);
  });

  it('a settle for a key that is not running leaves running alone', () => {
    const state = run({ type: 'started', key: 'B' }, { type: 'superseded', key: 'A' });
    expect(state.running).toBe('B');
  });

  it('passes the notice tone through to the view', () => {
    const state = run({ type: 'started', key: 'B' }, { type: 'failed', key: 'B', text: 'not yet', tone: 'notice' });
    expect(followerLoadView(state, 'B').error).toEqual({ text: 'not yet', tone: 'notice' });
  });
});

describe('followerLoadLogic: giving up on a load that does not settle', () => {
  it('the limits are two minutes, and 30 s once the load is no longer wanted', () => {
    expect(FOLLOWER_LOAD_CEILING_MS).toBe(120_000);
    expect(FOLLOWER_SUPERSEDED_GRACE_MS).toBe(30_000);
  });

  it('a load that stays wanted is given up on at the ceiling', () => {
    expect(followerLoadGiveUpAt(1_000, null)).toBe(1_000 + FOLLOWER_LOAD_CEILING_MS);
  });

  it('a load no longer wanted is given up on after the grace, from when it stopped being wanted', () => {
    expect(followerLoadGiveUpAt(1_000, 5_000)).toBe(5_000 + FOLLOWER_SUPERSEDED_GRACE_MS);
  });

  it('the ceiling still wins when it comes before the grace runs out', () => {
    const startedAt = 1_000;
    const unwantedSince = startedAt + FOLLOWER_LOAD_CEILING_MS - 10_000;
    expect(followerLoadGiveUpAt(startedAt, unwantedSince)).toBe(startedAt + FOLLOWER_LOAD_CEILING_MS);
  });

  it('a load given up on fails when its key is still wanted, and is superseded otherwise', () => {
    expect(followerLoadGiveUp('B', 'B')).toBe('failed');
    expect(followerLoadGiveUp('B', 'D')).toBe('superseded');
    expect(followerLoadGiveUp('B', null)).toBe('superseded');
  });
});
