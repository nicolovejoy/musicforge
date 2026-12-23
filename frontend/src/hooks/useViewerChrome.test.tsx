// @vitest-environment happy-dom
//
// #853: the chart viewers' chrome shows on a click on the chart, never on
// mouse movement. useViewerChrome is the one copy of that wiring both viewers
// (PDFViewer, BarstockViewer) call. Fake timers drive the auto-hide clock.
import { useState } from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useViewerChrome, type UseViewerChromeOptions } from './useViewerChrome';

const DELAY = 4000;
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

  describe('a mouse resting on the toolbar', () => {
    const toolbar = () => screen.getByTestId('toolbar');
    const mouseOver = (el: Element) => act(() => { fireEvent.pointerOver(el, { pointerType: 'mouse' }); });
    const mouseOut = (el: Element, to: Element | null) => act(() => {
      fireEvent.pointerOut(el, { pointerType: 'mouse', relatedTarget: to });
    });

    it('keeps it up for as long as the pointer rests, then fades the delay after it leaves', () => {
      render(<Viewer />);
      mouseOver(toolbar());
      tick(10_000);
      expect(visible()).toBe(true);

      mouseOut(toolbar(), screen.getByText('Outside'));
      tick(DELAY - 1);
      expect(visible()).toBe(true);
      tick(1);
      expect(visible()).toBe(false);
    });

    it('moving between controls inside the toolbar keeps the hold', () => {
      render(<Viewer />);
      mouseOver(screen.getByText('First'));
      mouseOut(screen.getByText('First'), screen.getByText('Second'));
      mouseOver(screen.getByText('Second'));
      tick(10_000);
      expect(visible()).toBe(true);
    });

    it('leaving the window (no related target) releases the hold', () => {
      render(<Viewer />);
      mouseOver(toolbar());
      mouseOut(toolbar(), null);
      tick(DELAY);
      expect(visible()).toBe(false);
    });

    it('a touch contact does not hold it (the compatibility mouse events are not pointer events)', () => {
      render(<Viewer />);
      act(() => { fireEvent.pointerOver(toolbar(), { pointerType: 'touch' }); });
      tick(DELAY + EXTEND + 1);
      expect(visible()).toBe(false);
    });

    it('mouseover and mousemove alone (a touch tap fires them) do not hold it', () => {
      render(<Viewer />);
      act(() => {
        fireEvent.mouseOver(toolbar());
        fireEvent.mouseMove(toolbar());
      });
      tick(DELAY);
      expect(visible()).toBe(false);
    });

    it('a mouse over the chart reveals nothing on a hidden toolbar and a mouse over a hidden toolbar does not either', () => {
      render(<Viewer />);
      tick(DELAY);
      mouseOver(screen.getByTestId('chart'));
      expect(visible()).toBe(false);
      mouseOver(toolbar());
      mouseOut(toolbar(), screen.getByText('Outside'));
      expect(visible()).toBe(false);
    });

    it('leaving a toolbar that faded under the pointer does not bring it back', () => {
      let covered = false;
      render(<Viewer options={{ covered: () => covered }} />);
      mouseOver(toolbar());
      covered = true;
      tick(DELAY);
      expect(visible()).toBe(false);
      covered = false;
      mouseOut(toolbar(), screen.getByText('Outside'));
      expect(visible()).toBe(false);
    });

    it('a viewer that becomes covered with no pointer event does not hold its toolbar up', () => {
      let covered = false;
      render(<Viewer options={{ covered: () => covered }} />);
      mouseOver(toolbar());
      covered = true;
      tick(DELAY);
      expect(visible()).toBe(false);
    });

    it('a toolbar removed from the document under the pointer does not hold the next timer', () => {
      function Removable() {
        const [shown, setShown] = useState(true);
        const { visible: v } = useViewerChrome(DELAY, { extendMs: EXTEND });
        return (
          <div>
            {shown && <div data-testid="toolbar" data-viewer-toolbar data-visible={String(v)}><button>First</button></div>}
            <div data-testid="chart" data-viewer-chart />
            <button onClick={() => setShown(false)}>Remove toolbar</button>
            <span data-testid="state" data-visible={String(v)} />
          </div>
        );
      }
      render(<Removable />);
      mouseOver(toolbar());
      click(screen.getByText('Remove toolbar'));
      click(screen.getByTestId('chart'));
      click(screen.getByTestId('chart'));
      expect(screen.getByTestId('state').getAttribute('data-visible')).toBe('true');
      tick(DELAY);
      expect(screen.getByTestId('state').getAttribute('data-visible')).toBe('false');
    });

    it('a press on the chart releases a stale hold (the toolbar faded under the pointer)', () => {
      render(<Viewer />);
      mouseOver(toolbar());
      act(() => { fireEvent.pointerDown(screen.getByTestId('chart'), { pointerType: 'mouse' }); });
      click(screen.getByTestId('chart'));
      click(screen.getByTestId('chart'));
      expect(visible()).toBe(true);
      tick(DELAY);
      expect(visible()).toBe(false);
    });

    it('while covered, the hold does not block the fade', () => {
      let covered = false;
      render(<Viewer options={{ covered: () => covered }} />);
      mouseOver(toolbar());
      tick(DELAY);
      expect(visible()).toBe(true);
      covered = true;
      mouseOut(toolbar(), null);
      mouseOver(toolbar());
      click(screen.getByTestId('chart'));
      tick(DELAY);
      expect(visible()).toBe(false);
    });

    it('canHide still guards the timer after the pointer leaves', () => {
      render(<Viewer options={{ canHide: () => false }} />);
      mouseOver(toolbar());
      mouseOut(toolbar(), null);
      tick(DELAY * 3);
      expect(visible()).toBe(true);
    });

    it('unmounting with the pointer inside leaves no timer behind', () => {
      const { unmount } = render(<Viewer />);
      mouseOver(toolbar());
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
