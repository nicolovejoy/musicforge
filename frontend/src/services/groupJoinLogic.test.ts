import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  confirmMembership,
  GROUP_JOIN_CONFIRM_TIMEOUT_MS,
  GROUP_JOIN_UNCONFIRMED_MESSAGE,
  JoinUnconfirmedError,
} from './groupJoinLogic';

describe('confirmMembership', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is joined when the member doc exists', async () => {
    expect(await confirmMembership(async () => true)).toBe('joined');
  });

  it('is not-joined when the read answered and the doc is absent', async () => {
    expect(await confirmMembership(async () => false)).toBe('not-joined');
  });

  it('is unknown when the read fails', async () => {
    expect(await confirmMembership(async () => { throw new Error('permission-denied'); })).toBe('unknown');
  });

  it('is unknown, not not-joined, when the read never answers', async () => {
    const pending = confirmMembership(() => new Promise<boolean>(() => {}));
    await vi.advanceTimersByTimeAsync(GROUP_JOIN_CONFIRM_TIMEOUT_MS);
    expect(await pending).toBe('unknown');
  });
});

describe('JoinUnconfirmedError', () => {
  it('carries the plain message and the state it came from', () => {
    const err = new JoinUnconfirmedError('unknown');
    expect(err.message).toBe(GROUP_JOIN_UNCONFIRMED_MESSAGE);
    expect(err.state).toBe('unknown');
  });
});
