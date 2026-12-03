// @vitest-environment happy-dom
//
// #853: the chart viewers' chrome shows on a click on the chart, never on
// mouse movement. useViewerChrome is the one copy of that wiring both viewers
// (PDFViewer, BarstockViewer) call. Fake timers drive the auto-hide clock.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useViewerChrome, type UseViewerChromeOptions } from './useViewerChrome';

const DELAY = 2500;
const EXTEND = 2000;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
});

function Viewer({ options }: { options?: UseViewerChromeOptions }) {
  const { visible, extend } = useViewerChrome(DELAY, { extendMs: EXTEND, ...options });
  return (
    <div>
      <div data-testid="toolbar" data-viewer-toolbar data-visible={String(visible)} onPointerDown={extend}>
        <button>First</button>
        <button>Second</button>
      </div>
      <div data-testid="chart" data-viewer-chart>
        <div data-testid="row" data-measure-start="0">| C | C |</div>
      </div>
      <button>Outside</button>
    </div>
  );
}

const visible = () => screen.getByTestId('toolbar').getAttribute('data-visible') === 'true';
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const click = (el: Element) => act(() => { fireEvent.click(el); });
/** Tab onto `el`: the navigation key first, then the focus it moves. */
const tabTo = (el: HTMLElement) => act(() => {
  fireEvent.keyDown(document, { key: 'Tab' });
  el.focus();
});

describe('useViewerChrome (#853)', () => {
  it('is visible on mount and fades after the delay', () => {
    render(<Viewer />);
    expect(visible()).toBe(true);
    tick(DELAY);
    expect(visible()).toBe(false);
  });

  it('mouse movement does not reveal a hidden toolbar', () => {
    render(<Viewer />);
    tick(DELAY);
    act(() => {
      fireEvent.mouseMove(window);
      fireEvent.mouseMove(screen.getByTestId('chart'));
      fireEvent.pointerMove(screen.getByTestId('chart'));
    });
    expect(visible()).toBe(false);
  });

  it('mouse movement does not extend a visible toolbar', () => {
    render(<Viewer />);
    tick(DELAY - 1);
    act(() => { fireEvent.mouseMove(window); });
    tick(1);
    expect(visible()).toBe(false);
  });

  it('a click on the chart toggles: hidden shows, shown hides', () => {
    render(<Viewer />);
    tick(DELAY);
    click(screen.getByTestId('chart'));
    expect(visible()).toBe(true);
    click(screen.getByTestId('chart'));
    expect(visible()).toBe(false);
  });

  it('a click-show fades again after the delay', () => {
    render(<Viewer />);
    tick(DELAY);
    click(screen.getByTestId('chart'));
    tick(DELAY - 1);
    expect(visible()).toBe(true);
    tick(1);
    expect(visible()).toBe(false);
  });

  it('a click on the toolbar or outside the chart is not a chart click', () => {
    render(<Viewer />);
    click(screen.getByText('First'));
    expect(visible()).toBe(true);
    tick(DELAY);
    click(screen.getByText('Outside'));
    expect(visible()).toBe(false);
  });

  it('a row click is the row\'s when rows are actions, a chart click when not', () => {
    let rows = false;
    render(<Viewer options={{ rowsAreActions: () => rows }} />);
    click(screen.getByTestId('row'));
    expect(visible()).toBe(false);
    rows = true;
    click(screen.getByTestId('row'));
    expect(visible()).toBe(false);
  });

  it('while covered, a chart click does nothing', () => {
    let covered = true;
    render(<Viewer options={{ covered: () => covered }} />);
    click(screen.getByTestId('chart'));
    expect(visible()).toBe(true);
    covered = false;
    click(screen.getByTestId('chart'));
    expect(visible()).toBe(false);
  });

  it('a key press does not reveal a hidden toolbar', () => {
    render(<Viewer />);
    tick(DELAY);
    act(() => {
      fireEvent.keyDown(window, { key: 'a' });
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    expect(visible()).toBe(false);
  });

  it('canHide still guards the timer', () => {
    let pinned = true;
    render(<Viewer options={{ canHide: () => !pinned }} />);
    tick(DELAY * 3);
    expect(visible()).toBe(true);
    pinned = false;
    click(screen.getByTestId('chart'));
    expect(visible()).toBe(false);
  });

  describe('keyboard focus', () => {
    it('tabbing onto a toolbar control shows a hidden toolbar', () => {
      render(<Viewer />);
      tick(DELAY);
      tabTo(screen.getByText('First'));
      expect(visible()).toBe(true);
    });

    it('keeps it up while keyboard focus stays in the toolbar, then fades the delay after focus leaves', () => {
      render(<Viewer />);
      tick(DELAY);
      tabTo(screen.getByText('First'));
      tick(DELAY * 4);
      expect(visible()).toBe(true);
      tabTo(screen.getByText('Second'));
      tick(DELAY * 4);
      expect(visible()).toBe(true);

      tabTo(screen.getByText('Outside'));
      tick(DELAY - 1);
      expect(visible()).toBe(true);
      tick(1);
      expect(visible()).toBe(false);
    });

    it('a focus that follows a pointer press does not pin the toolbar', () => {
      render(<Viewer />);
      const first = screen.getByText('First');
      act(() => {
        fireEvent.pointerDown(first);
        first.focus();
      });
      tick(DELAY + EXTEND);
      expect(visible()).toBe(false);
    });

    it('a pointer press after a Tab arrival releases the pin', () => {
      render(<Viewer />);
      tabTo(screen.getByText('First'));
      tick(DELAY * 2);
      expect(visible()).toBe(true);
      act(() => { fireEvent.pointerDown(screen.getByText('First')); });
      tick(DELAY + EXTEND);
      expect(visible()).toBe(false);
    });

    it('keyboard focus outside the toolbar does not show it', () => {
      render(<Viewer />);
      tick(DELAY);
      tabTo(screen.getByText('Outside'));
      expect(visible()).toBe(false);
    });

    it('while covered, focus in the toolbar does nothing', () => {
      render(<Viewer options={{ covered: () => true }} />);
      tick(DELAY);
      tabTo(screen.getByText('First'));
      expect(visible()).toBe(false);
    });
  });
});
