import { describe, it, expect, vi } from 'vitest';
import { trackSetlistItemWrite } from './setlistWriteDeferral';

function rig(opts: { online: boolean; open?: boolean }) {
  let fire: (() => void) | null = null;
  let ms = -1;
  const clearTimer = vi.fn();
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const write = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  const h = { onOffline: vi.fn(), onSaved: vi.fn(), onFailed: vi.fn(), open: opts.open ?? true };
  const done = trackSetlistItemWrite<number>({
    write,
    isOnline: () => opts.online,
    stillOpen: () => h.open,
    onOffline: h.onOffline,
    onSaved: h.onSaved,
    onFailed: h.onFailed,
    setTimer: (fn, d) => { fire = fn; ms = d; return 1; },
    clearTimer: (t) => { clearTimer(t); fire = null; },
  });
  return { h, done, resolve, reject, clearTimer, ms: () => ms, tick: () => fire?.() };
}

describe('trackSetlistItemWrite', () => {
  it('an unsettled write after 2 s offline shows the on-device notice', () => {
    const r = rig({ online: false });
    r.tick();
    expect(r.h.onOffline).toHaveBeenCalledTimes(1);
    expect(r.h.onSaved).not.toHaveBeenCalled();
  });

  it('the deferred Updated toast is dropped when the viewer moved on', async () => {
    const r = rig({ online: false });
    r.tick();
    r.h.open = false;
    r.resolve();
    await r.done;
    expect(r.h.onSaved).not.toHaveBeenCalled();
  });

  it('the deferred Updated toast shows when the same item is still open', async () => {
    const r = rig({ online: false });
    r.tick();
    r.resolve();
    await r.done;
    expect(r.h.onSaved).toHaveBeenCalledTimes(1);
  });

  it('online slow writes show nothing extra', async () => {
    const r = rig({ online: true, open: true });
    expect(r.ms()).toBe(2000);
    r.tick();
    expect(r.h.onOffline).not.toHaveBeenCalled();
    r.resolve();
    await r.done;
    expect(r.h.onSaved).toHaveBeenCalledTimes(1);
  });

  it('a late online write (captive portal) drops Updated when the viewer moved on', async () => {
    const r = rig({ online: true, open: false });
    r.tick();
    r.resolve();
    await r.done;
    expect(r.h.onOffline).not.toHaveBeenCalled();
    expect(r.h.onSaved).not.toHaveBeenCalled();
  });

  it('no offline notice when the viewer moved on within 2 s', async () => {
    const r = rig({ online: false, open: false });
    r.tick();
    expect(r.h.onOffline).not.toHaveBeenCalled();
    r.resolve();
    await r.done;
    expect(r.h.onSaved).not.toHaveBeenCalled();
  });

  it('a write settling before the timer clears it and shows no offline notice', async () => {
    const r = rig({ online: false });
    r.resolve();
    await r.done;
    expect(r.clearTimer).toHaveBeenCalledTimes(1);
    expect(r.h.onOffline).not.toHaveBeenCalled();
    expect(r.h.onSaved).toHaveBeenCalledTimes(1);
  });

  it('a failure after the offline notice still reports', async () => {
    const r = rig({ online: false, open: false });
    r.tick();
    r.reject(new Error('x'));
    await r.done;
    expect(r.h.onFailed).toHaveBeenCalledTimes(1);
  });
});
