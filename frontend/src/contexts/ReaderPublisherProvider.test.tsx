// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const h = vi.hoisted(() => ({
  user: { uid: 'u1' } as { uid: string } | null,
  getMyPublisher: vi.fn(),
}));
vi.mock('@/firebase', () => ({ db: { fake: true } }));
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/services/publishers', () => ({ getMyPublisher: h.getMyPublisher }));

import { ReaderPublisherProvider } from './ReaderPublisherProvider';
import { useReaderPublisher } from './ReaderPublisherContext';

const wrapper = ({ children }: { children: ReactNode }) => <ReaderPublisherProvider>{children}</ReaderPublisherProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { uid: 'u1' };
});

describe('ReaderPublisherProvider', () => {
  it('is null outside a provider', () => {
    expect(renderHook(() => useReaderPublisher()).result.current).toBeNull();
  });
  it('is null until the read lands, then the slug', async () => {
    h.getMyPublisher.mockResolvedValueOnce({ slug: 'nico', displayName: 'Nico' });
    const { result } = renderHook(() => useReaderPublisher(), { wrapper });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe('nico'));
    expect(h.getMyPublisher).toHaveBeenCalledWith({ fake: true }, 'u1');
  });
  it('is null with none claimed, after a failed read, and signed out', async () => {
    h.getMyPublisher.mockResolvedValueOnce(null);
    const none = renderHook(() => useReaderPublisher(), { wrapper });
    await waitFor(() => expect(h.getMyPublisher).toHaveBeenCalledTimes(1));
    expect(none.result.current).toBeNull();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.getMyPublisher.mockRejectedValueOnce(new Error('offline'));
    const failed = renderHook(() => useReaderPublisher(), { wrapper });
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(failed.result.current).toBeNull();
    warn.mockRestore();

    h.user = null;
    expect(renderHook(() => useReaderPublisher(), { wrapper }).result.current).toBeNull();
    expect(h.getMyPublisher).toHaveBeenCalledTimes(2);
  });
  it('never shows the last account\'s slug to the next one', async () => {
    h.getMyPublisher.mockResolvedValueOnce({ slug: 'nico' });
    const { result, rerender } = renderHook(() => useReaderPublisher(), { wrapper });
    await waitFor(() => expect(result.current).toBe('nico'));
    h.getMyPublisher.mockReturnValueOnce(new Promise(() => {}));
    h.user = { uid: 'u2' };
    rerender();
    expect(result.current).toBeNull();
  });
});
