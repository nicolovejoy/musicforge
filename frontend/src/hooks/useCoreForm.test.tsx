// @vitest-environment happy-dom
//
// The form file of a Core, read for a Groove Sync follower (#1087): pending is
// derived at render time, as useDerivedChartLookup does, so a caller acting on
// it never sees a frame with the wrong answer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { useCoreForm } from './useCoreForm';

const readCoreForm = vi.fn();
vi.mock('@/services/coreFormSource', () => ({
  readCoreForm: (...args: unknown[]) => readCoreForm(...args),
}));

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const formOf = (sha: string): CoreForm => ({ ...parseCoreForm(canthelp)!, coreSha256: sha });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  readCoreForm.mockReset();
  readCoreForm.mockResolvedValue(null);
});
afterEach(cleanup);

describe('useCoreForm', () => {
  it('a null hash never reads and is not pending', () => {
    const { result } = renderHook(() => useCoreForm(null, null));
    expect(result.current).toEqual({ form: null, pending: false });
    expect(readCoreForm).not.toHaveBeenCalled();
  });

  it('a hash is pending on the first render, then gives the form', async () => {
    const d = deferred<CoreForm | null>();
    readCoreForm.mockReturnValue(d.promise);
    const mirror = new InMemoryScoreMirror();
    const { result } = renderHook(() => useCoreForm(A, mirror));
    expect(result.current).toEqual({ form: null, pending: true });
    expect(readCoreForm).toHaveBeenCalledWith(A, mirror, expect.anything());

    await act(async () => { d.resolve(formOf(A)); });
    expect(result.current).toEqual({ form: formOf(A), pending: false });
  });

  it('a null answer settles as no form, not pending', async () => {
    const { result } = renderHook(() => useCoreForm(A, null));
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.form).toBeNull();
  });

  it('a rejection settles as no form, not pending', async () => {
    readCoreForm.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useCoreForm(A, null));
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current).toEqual({ form: null, pending: false });
  });

  it('a new hash is pending on the very render that brings it, with the old form gone', async () => {
    readCoreForm.mockImplementation((sha: string) => Promise.resolve(formOf(sha)));
    const { result, rerender } = renderHook(({ sha }: { sha: string | null }) => useCoreForm(sha, null), {
      initialProps: { sha: A as string | null },
    });
    await waitFor(() => expect(result.current.form?.coreSha256).toBe(A));

    const d = deferred<CoreForm | null>();
    readCoreForm.mockReturnValue(d.promise);
    rerender({ sha: B });
    expect(result.current).toEqual({ form: null, pending: true });

    await act(async () => { d.resolve(formOf(B)); });
    expect(result.current).toEqual({ form: formOf(B), pending: false });
  });

  it('a hash that goes to null is not pending and has no form', async () => {
    readCoreForm.mockResolvedValue(formOf(A));
    const { result, rerender } = renderHook(({ sha }: { sha: string | null }) => useCoreForm(sha, null), {
      initialProps: { sha: A as string | null },
    });
    await waitFor(() => expect(result.current.form).not.toBeNull());
    rerender({ sha: null });
    expect(result.current).toEqual({ form: null, pending: false });
  });

  it('a late answer for a hash no longer asked for is never shown', async () => {
    const first = deferred<CoreForm | null>();
    const second = deferred<CoreForm | null>();
    readCoreForm.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ sha }: { sha: string }) => useCoreForm(sha, null), {
      initialProps: { sha: A },
    });
    rerender({ sha: B });

    await act(async () => { first.resolve(formOf(A)); });
    expect(result.current).toEqual({ form: null, pending: true });

    await act(async () => { second.resolve(formOf(B)); });
    expect(result.current).toEqual({ form: formOf(B), pending: false });
  });

  it('a re-render with the same hash does not read again', async () => {
    const { rerender } = renderHook(() => useCoreForm(A, null));
    await waitFor(() => expect(readCoreForm).toHaveBeenCalledTimes(1));
    rerender();
    rerender();
    expect(readCoreForm).toHaveBeenCalledTimes(1);
  });
});
