import { describe, it, expect, vi } from 'vitest';
import { withTimeoutRefetch } from './bandApiLogic';

const timeoutError = () => Object.assign(new Error('Request timed out'), { mfTimeout: true });

describe('withTimeoutRefetch (#822)', () => {
  it('returns the result and does not refetch on success', async () => {
    const refetch = vi.fn(async () => {});
    await expect(withTimeoutRefetch(async () => 42, refetch)).resolves.toBe(42);
    expect(refetch).not.toHaveBeenCalled();
  });

  it('starts the refetch once and re-throws on a timeout', async () => {
    const refetch = vi.fn(async () => {});
    const err = timeoutError();
    await expect(withTimeoutRefetch(async () => { throw err; }, refetch)).rejects.toBe(err);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the refetch before rejecting', async () => {
    const refetch = vi.fn(() => new Promise<void>(() => {}));
    const err = timeoutError();
    await expect(withTimeoutRefetch(async () => { throw err; }, refetch)).rejects.toBe(err);
  });

  it('re-throws any other rejection without a refetch', async () => {
    const refetch = vi.fn(async () => {});
    const err = new Error('Forbidden');
    await expect(withTimeoutRefetch(async () => { throw err; }, refetch)).rejects.toBe(err);
    expect(refetch).not.toHaveBeenCalled();
  });
});
