// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import { useUploadPdf } from './useUploadPdf';

interface Props {
  status: ConnectionStatus;
  returnedFromConnect: boolean;
  live?: boolean;
}

function setup(initial: Props, connect: (returnTo?: string) => Promise<void> = () => Promise.resolve()) {
  const connectMock = vi.fn(connect);
  const consumeReturn = vi.fn();
  const openDialog = vi.fn();
  const view = renderHook(
    (props: Props) => useUploadPdf({
      status: props.status,
      connect: connectMock,
      returnedFromConnect: props.returnedFromConnect,
      live: props.live ?? true,
      consumeReturn,
      openDialog,
    }),
    { initialProps: initial },
  );
  return { ...view, connect: connectMock, consumeReturn, openDialog };
}

describe('useUploadPdf (#1019)', () => {
  beforeEach(() => window.history.replaceState({}, '', '/'));

  it('connected: a tap opens the dialog and does not connect', () => {
    const { result, connect, openDialog } = setup({ status: 'connected', returnedFromConnect: false });
    act(() => result.current.onUploadPdf?.());
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(connect).not.toHaveBeenCalled();
    expect(result.current.needsDrive).toBe(false);
  });

  it('not connected: a tap connects with the intent in the return path, then opens the dialog once Drive reads connected', async () => {
    let resolve!: () => void;
    const { result, rerender, connect, openDialog } = setup(
      { status: 'disconnected', returnedFromConnect: false },
      () => new Promise<void>((r) => { resolve = r; }),
    );
    expect(result.current.needsDrive).toBe(true);
    act(() => result.current.onUploadPdf?.());
    expect(connect).toHaveBeenCalledWith('/?afterConnect=upload-pdf');
    expect(openDialog).not.toHaveBeenCalled();

    rerender({ status: 'connected', returnedFromConnect: false });
    expect(openDialog).not.toHaveBeenCalled();
    expect(result.current.needsDrive).toBe(false);

    await act(async () => { resolve(); });
    expect(openDialog).toHaveBeenCalledTimes(1);
  });

  it('a connect that fails before Google: no dialog, connectFailed until the next tap', async () => {
    const { result, rerender, connect, openDialog } = setup(
      { status: 'disconnected', returnedFromConnect: false },
      () => Promise.reject(new Error('offline')),
    );
    act(() => result.current.onUploadPdf?.());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.connectFailed).toBe(true);
    expect(openDialog).not.toHaveBeenCalled();

    rerender({ status: 'error', returnedFromConnect: false });
    expect(openDialog).not.toHaveBeenCalled();
    expect(connect).toHaveBeenCalledTimes(1);

    act(() => result.current.onUploadPdf?.());
    expect(result.current.connectFailed).toBe(false);
  });

  it('tapped during the probe: waits, then opens or connects by what the probe found', () => {
    const first = setup({ status: 'connecting', returnedFromConnect: false });
    act(() => first.result.current.onUploadPdf?.());
    expect(first.connect).not.toHaveBeenCalled();
    first.rerender({ status: 'connected', returnedFromConnect: false });
    expect(first.openDialog).toHaveBeenCalledTimes(1);

    const second = setup({ status: 'connecting', returnedFromConnect: false });
    act(() => second.result.current.onUploadPdf?.());
    second.rerender({ status: 'error', returnedFromConnect: false });
    expect(second.connect).toHaveBeenCalledTimes(1);
    expect(second.openDialog).not.toHaveBeenCalled();
  });

  it('back from Google: waits through the unprobed status and the probe, then opens the dialog', () => {
    const { rerender, connect, consumeReturn, openDialog } = setup({ status: 'disconnected', returnedFromConnect: true });
    expect(consumeReturn).toHaveBeenCalledTimes(1);
    expect(openDialog).not.toHaveBeenCalled();
    rerender({ status: 'connecting', returnedFromConnect: true });
    expect(openDialog).not.toHaveBeenCalled();
    rerender({ status: 'connected', returnedFromConnect: false });
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(connect).not.toHaveBeenCalled();
    expect(consumeReturn).toHaveBeenCalledTimes(1);
  });

  it('back from Google to a probe that fails: no dialog, and never a second connect', () => {
    const { rerender, connect, openDialog } = setup({ status: 'disconnected', returnedFromConnect: true });
    rerender({ status: 'connecting', returnedFromConnect: false });
    rerender({ status: 'error', returnedFromConnect: false });
    expect(openDialog).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('a build without Drive offers no upload', () => {
    const { result } = setup({ status: 'unconfigured', returnedFromConnect: false });
    expect(result.current.onUploadPdf).toBeUndefined();
  });

  it('a tap during the probe, then a chart opens: the intent is dropped, so a probe that finds no grant never connects', () => {
    const { result, rerender, connect, openDialog } = setup({ status: 'connecting', returnedFromConnect: false });
    act(() => result.current.onUploadPdf?.());
    rerender({ status: 'connecting', returnedFromConnect: false, live: false });
    rerender({ status: 'disconnected', returnedFromConnect: false, live: false });
    rerender({ status: 'disconnected', returnedFromConnect: false, live: true });
    expect(connect).not.toHaveBeenCalled();
    expect(openDialog).not.toHaveBeenCalled();
  });

  it('back from Google, a chart opens before the probe answers: nothing opens over it', () => {
    const { rerender, connect, consumeReturn, openDialog } = setup({ status: 'connecting', returnedFromConnect: true });
    rerender({ status: 'connecting', returnedFromConnect: true, live: false });
    expect(consumeReturn).toHaveBeenCalled();
    rerender({ status: 'connected', returnedFromConnect: false, live: false });
    rerender({ status: 'connected', returnedFromConnect: false, live: true });
    expect(openDialog).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('a page restored from the back-forward cache drops a pending intent', () => {
    const { result, rerender, connect, openDialog } = setup({ status: 'connecting', returnedFromConnect: false });
    act(() => result.current.onUploadPdf?.());
    act(() => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); });
    rerender({ status: 'disconnected', returnedFromConnect: false });
    expect(connect).not.toHaveBeenCalled();
    expect(openDialog).not.toHaveBeenCalled();
  });

  it('two quick taps start one connect; a failed one clears the way for the next tap', async () => {
    const { result, connect } = setup(
      { status: 'disconnected', returnedFromConnect: false },
      () => Promise.reject(new Error('offline')),
    );
    act(() => { result.current.onUploadPdf?.(); result.current.onUploadPdf?.(); });
    await act(async () => { await Promise.resolve(); });
    expect(connect).toHaveBeenCalledTimes(1);
    act(() => result.current.onUploadPdf?.());
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('needsDrive is false while the probe runs, true when disconnected or in error', () => {
    expect(setup({ status: 'connecting', returnedFromConnect: false }).result.current.needsDrive).toBe(false);
    expect(setup({ status: 'error', returnedFromConnect: false }).result.current.needsDrive).toBe(true);
    expect(setup({ status: 'disconnected', returnedFromConnect: false }).result.current.needsDrive).toBe(true);
  });

  it('a failed connect can be dismissed; the next failure shows again', async () => {
    const { result } = setup(
      { status: 'disconnected', returnedFromConnect: false },
      () => Promise.reject(new Error('offline')),
    );
    act(() => result.current.onUploadPdf?.());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.connectFailed).toBe(true);
    act(() => result.current.dismissConnectFailed());
    expect(result.current.connectFailed).toBe(false);
    act(() => result.current.onUploadPdf?.());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.connectFailed).toBe(true);
  });

  it('connectFailed clears once Drive reads connected', async () => {
    const { result, rerender } = setup(
      { status: 'disconnected', returnedFromConnect: false },
      () => Promise.reject(new Error('offline')),
    );
    act(() => result.current.onUploadPdf?.());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.connectFailed).toBe(true);
    rerender({ status: 'connected', returnedFromConnect: false });
    expect(result.current.connectFailed).toBe(false);
  });
});
