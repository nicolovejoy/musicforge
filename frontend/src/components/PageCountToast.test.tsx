// @vitest-environment happy-dom
//
// #883: the "Page 1 of N" toast both chart viewers show when a chart opens
// with pages off screen (more pages than the viewer shows at once), whatever
// the chart before it had (#1021). The hook and the component
// together, driven the way a viewer drives them; fake timers run the hold and
// the fade.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { usePageCountToast, type UsePageCountToastInput } from '@/hooks/usePageCountToast';
import { PageCountToast } from './PageCountToast';
import { PAGE_COUNT_TOAST_FADE_MS, PAGE_COUNT_TOAST_HOLD_MS } from './pageCountToastLogic';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Viewer(input: UsePageCountToastInput) {
  const toast = usePageCountToast(input);
  return (
    <div>
      <div data-testid="chart">chart</div>
      <PageCountToast {...toast} />
    </div>
  );
}

const base: UsePageCountToastInput = { chartKey: 'All of Me', numPages: 2, visiblePages: 1, page: 1 };
const toast = () => screen.queryByTestId('page-count-toast');
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('PageCountToast + usePageCountToast (#883)', () => {
  it('shows "Page 1 of 2" centred over the chart, non-interactive, in a polite live region', () => {
    render(<Viewer {...base} />);
    expect(toast()?.textContent).toBe('Page 1 of 2');
    const region = toast()!.parentElement!;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.className).toContain('pointer-events-none');
    expect(region.className).toContain('items-center');
    expect(region.className).toContain('justify-center');
  });

  it('holds for about 1.5 s, fades gently, then is gone', () => {
    render(<Viewer {...base} />);
    tick(PAGE_COUNT_TOAST_HOLD_MS - 1);
    expect(toast()?.dataset.phase).toBe('shown');
    expect(toast()!.className).toContain('opacity-100');
    tick(1);
    expect(toast()?.dataset.phase).toBe('fading');
    expect(toast()!.className).toContain('opacity-0');
    expect(toast()!.style.transitionDuration).toBe(`${PAGE_COUNT_TOAST_FADE_MS}ms`);
    tick(PAGE_COUNT_TOAST_FADE_MS);
    expect(toast()).toBeNull();
  });

  it('a page change hides it at once', () => {
    const { rerender } = render(<Viewer {...base} />);
    expect(toast()).not.toBeNull();
    rerender(<Viewer {...base} page={2} />);
    expect(toast()).toBeNull();
  });

  it('any tap hides it at once', () => {
    render(<Viewer {...base} />);
    act(() => { fireEvent.pointerDown(screen.getByTestId('chart')); });
    expect(toast()).toBeNull();
  });

  it('a re-layout while it shows names the new count, and hides it once every page is visible', () => {
    const { rerender } = render(<Viewer {...base} numPages={3} />);
    expect(toast()?.textContent).toBe('Page 1 of 3');
    tick(500);
    rerender(<Viewer {...base} numPages={2} />);
    expect(toast()?.textContent).toBe('Page 1 of 2');
    // The re-layout does not restart the hold.
    tick(PAGE_COUNT_TOAST_HOLD_MS - 500);
    expect(toast()?.dataset.phase).toBe('fading');
    rerender(<Viewer {...base} numPages={1} />);
    expect(toast()).toBeNull();
  });

  it('does not show for a one-page chart', () => {
    render(<Viewer {...base} numPages={1} />);
    expect(toast()).toBeNull();
  });

  it('does not show when every page is already visible', () => {
    render(<Viewer {...base} visiblePages={2} />);
    expect(toast()).toBeNull();
  });

  it('shows on 1 → 2 across a chart change, and again on 2 → 2 (#1021)', () => {
    const { rerender } = render(<Viewer {...base} chartKey="Blue Bossa" numPages={1} />);
    expect(toast()).toBeNull();
    // The next chart opens; its count is unknown until it loads.
    rerender(<Viewer {...base} chartKey="All of Me" numPages={0} />);
    expect(toast()).toBeNull();
    rerender(<Viewer {...base} chartKey="All of Me" numPages={2} />);
    expect(toast()?.textContent).toBe('Page 1 of 2');
    tick(PAGE_COUNT_TOAST_HOLD_MS + PAGE_COUNT_TOAST_FADE_MS);
    rerender(<Viewer {...base} chartKey="Autumn Leaves" numPages={0} />);
    rerender(<Viewer {...base} chartKey="Autumn Leaves" numPages={2} />);
    expect(toast()?.textContent).toBe('Page 1 of 2');
  });

  it('a chart change hides the previous chart\'s toast and a new one runs its full hold', () => {
    const { rerender } = render(<Viewer {...base} />);
    rerender(<Viewer {...base} chartKey="Solar" numPages={0} />);
    expect(toast()).toBeNull();
    rerender(<Viewer {...base} chartKey="Solar" numPages={3} />);
    tick(1000);
    // A chart whose count is known on its first render replaces the toast in one step.
    rerender(<Viewer {...base} chartKey="Monday" numPages={4} />);
    expect(toast()?.textContent).toBe('Page 1 of 4');
    tick(PAGE_COUNT_TOAST_HOLD_MS - 1);
    expect(toast()?.dataset.phase).toBe('shown');
  });

  // The viewers mount one at a time (App.tsx): each new viewer is a new open.
  it('the same chart closed and opened again shows it again (#1021)', () => {
    const first = render(<Viewer {...base} chartKey="blob:all-of-me" numPages={2} />);
    expect(toast()).not.toBeNull();
    first.unmount();
    render(<Viewer {...base} chartKey="blob:all-of-me" numPages={2} />);
    expect(toast()?.textContent).toBe('Page 1 of 2');
  });

  it('the same count in a new viewer shows it again (#1021)', () => {
    const first = render(<Viewer {...base} chartKey="blob:all-of-me" numPages={2} />);
    expect(toast()).not.toBeNull();
    first.unmount();
    render(<Viewer {...base} chartKey="|Autumn Leaves" numPages={2} />);
    expect(toast()?.textContent).toBe('Page 1 of 2');
  });

  it('a different count in a new viewer shows it', () => {
    const first = render(<Viewer {...base} chartKey="blob:all-of-me" numPages={2} />);
    first.unmount();
    render(<Viewer {...base} chartKey="|Monday" numPages={3} />);
    expect(toast()?.textContent).toBe('Page 1 of 3');
  });
});
