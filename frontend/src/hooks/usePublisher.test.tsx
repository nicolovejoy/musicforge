// @vitest-environment happy-dom
// Bundle redesign, Task 11: usePublisher loads the signed-in account's claimed
// publisher once, and claim() enforces one slug per account on the client
// (rules cannot query, so they cannot).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => ({
  user: { uid: 'u1' } as { uid: string } | null,
  getMyPublisher: vi.fn(),
  claimPublisher: vi.fn(async () => {}),
}));
vi.mock('@/firebase', () => ({ db: { fake: true } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/services/publishers', () => ({
  PUBLISHER_LOAD_FAILED_MESSAGE: "Couldn't load your publisher name.",
  getMyPublisher: h.getMyPublisher,
  claimPublisher: h.claimPublisher,
}));

import { usePublisher } from './usePublisher';

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { uid: 'u1' };
});

describe('usePublisher', () => {
  it('starts loading, then exposes the claimed publisher', async () => {
    h.getMyPublisher.mockResolvedValueOnce({ slug: 'eric', displayName: 'Eric' });
    const { result } = renderHook(() => usePublisher());
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.publisher).toEqual({ slug: 'eric', displayName: 'Eric' });
    expect(h.getMyPublisher).toHaveBeenCalledWith({ fake: true }, 'u1');
  });

  it('is null, not loading, with no signed-in user', () => {
    h.user = null;
    const { result } = renderHook(() => usePublisher());
    expect(result.current.loading).toBe(false);
    expect(result.current.publisher).toBeNull();
    expect(h.getMyPublisher).not.toHaveBeenCalled();
  });

  it('stops loading with an error, not "no publisher", when the read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.getMyPublisher.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => usePublisher());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.publisher).toBeNull();
    expect(result.current.error).toBe("Couldn't load your publisher name.");
  });

  it('has no error after a successful read', async () => {
    h.getMyPublisher.mockResolvedValueOnce(null);
    const { result } = renderHook(() => usePublisher());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
  });

  it('claim() writes the slug and exposes it', async () => {
    h.getMyPublisher.mockResolvedValue(null);
    const { result } = renderHook(() => usePublisher());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => result.current.claim('nico', 'Nico'));
    expect(h.claimPublisher).toHaveBeenCalledWith({ fake: true }, 'u1', 'nico', 'Nico');
    expect(result.current.publisher).toEqual({ slug: 'nico', displayName: 'Nico' });
  });

  it('claim() refuses a second slug for an account that already has one', async () => {
    h.getMyPublisher.mockResolvedValueOnce(null).mockResolvedValueOnce({ slug: 'eric' });
    const { result } = renderHook(() => usePublisher());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => expect(result.current.claim('other', 'X')).rejects.toThrow('You already publish as "eric".'));
    expect(h.claimPublisher).not.toHaveBeenCalled();
    expect(result.current.publisher).toEqual({ slug: 'eric' });
    expect(result.current.error).toBeNull();
  });

  it('a claim that finds the existing slug clears an earlier load error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.getMyPublisher.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ slug: 'eric' });
    const { result } = renderHook(() => usePublisher());
    await waitFor(() => expect(result.current.error).not.toBeNull());
    await act(() => expect(result.current.claim('other', 'X')).rejects.toThrow());
    expect(result.current.publisher).toEqual({ slug: 'eric' });
    expect(result.current.error).toBeNull();
  });
});
