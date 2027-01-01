// @vitest-environment happy-dom
import { useEffect } from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup } from '@testing-library/react';
import { useAutoHide, type UseAutoHideOptions } from './useAutoHide';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
});

let lastExtend: () => void = () => {};
let lastShow: () => void = () => {};
let lastHide: () => void = () => {};
let lastRestart: () => void = () => {};

function Probe({ delayMs, options }: { delayMs: number; options?: UseAutoHideOptions }) {
  const { visible, show, extend, hide, restart } = useAutoHide(delayMs, options);
  useEffect(() => {
    lastShow = show;
    lastExtend = extend;
    lastHide = hide;
    lastRestart = restart;
  });
  return <span data-testid="probe">{String(visible)}</span>;
}

const visible = () => screen.getByTestId('probe').textContent;

describe('useAutoHide', () => {
  it('starts visible', () => {
    render(<Probe delayMs={4000} />);
    expect(visible()).toBe('true');
  });

  it('startHidden: starts hidden, and show() brings it up for delayMs', () => {
    render(<Probe delayMs={4000} options={{ startHidden: true }} />);
    expect(visible()).toBe('false');
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(visible()).toBe('false');

    act(() => {
      lastShow();
    });
    expect(visible()).toBe('true');
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(visible()).toBe('false');
  });

  it('hides after delayMs of inactivity', () => {
    render(<Probe delayMs={4000} />);
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(visible()).toBe('true');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(visible()).toBe('false');
  });

  it('show() re-shows and restarts the timer', () => {
    render(<Probe delayMs={4000} />);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(visible()).toBe('false');

    act(() => {
      lastShow();
    });
    expect(visible()).toBe('true');

    // Not yet elapsed since the re-show.
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(visible()).toBe('true');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(visible()).toBe('false');
  });

  it('extend() lengthens the hide delay by extendMs', () => {
    render(<Probe delayMs={4000} options={{ extendMs: 5000 }} />);
    act(() => {
      lastExtend();
    });
    expect(visible()).toBe('true');

    // Base delay alone would have hidden it by now.
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(visible()).toBe('true');

    act(() => {
      vi.advanceTimersByTime(5000 - 1);
    });
    expect(visible()).toBe('true');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(visible()).toBe('false');
  });

  it('extend() called again before it fires keeps the longer deadline, not the base', () => {
    render(<Probe delayMs={4000} options={{ extendMs: 5000 }} />);
    act(() => {
      lastExtend();
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // A plain show() in between (e.g. a window mousemove right after the
    // pill tap) must not clobber the extended deadline.
    act(() => {
      lastShow();
    });
    act(() => {
      vi.advanceTimersByTime(4000 + 5000 - 1000 - 1);
    });
    expect(visible()).toBe('true');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(visible()).toBe('false');
  });

  it('canHide() returning false skips hiding this cycle', () => {
    let suppress = true;
    render(<Probe delayMs={4000} options={{ canHide: () => !suppress }} />);

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(visible()).toBe('true');

    suppress = false;
    act(() => {
      lastShow();
    });
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(visible()).toBe('false');
  });

  // #676: a chart tap hides the toolbar at once.
  it('hide() hides immediately, even with an extension pending and canHide false', () => {
    render(<Probe delayMs={4000} options={{ extendMs: 5000, canHide: () => false }} />);
    act(() => {
      lastExtend();
    });
    expect(visible()).toBe('true');

    act(() => {
      lastHide();
    });
    expect(visible()).toBe('false');

    // Nothing left armed: time passing changes nothing.
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(visible()).toBe('false');
  });

  it('after hide(), show() starts fresh at the base delay (the extension is dropped)', () => {
    render(<Probe delayMs={4000} options={{ extendMs: 5000 }} />);
    act(() => {
      lastExtend();
    });
    act(() => {
      lastHide();
    });
    act(() => {
      lastShow();
    });
    expect(visible()).toBe('true');
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(visible()).toBe('true');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(visible()).toBe('false');
  });

  // #676: a panel opened from the toolbar shows the toolbar for the base
  // delay only — the toolbar touch that opened it is not a reason to linger.
  it('restart() after extend() drops the extension and arms the base delay', () => {
    render(<Probe delayMs={4000} options={{ extendMs: 5000 }} />);
    act(() => {
      lastExtend();
    });
    act(() => {
      lastRestart();
    });
    expect(visible()).toBe('true');
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(visible()).toBe('true');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(visible()).toBe('false');
  });

  it('clears the pending timer on unmount (no post-unmount state update)', () => {
    const { unmount } = render(<Probe delayMs={4000} />);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    unmount();
    act(() => {
      vi.advanceTimersByTime(10000);
    });

    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
