// @vitest-environment happy-dom
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { parseChart } from '@/lib/chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart, type PrintChart } from '@/lib/printChartModel';
import { BarstockPagedBody, type BarstockPagedBodyProps } from './BarstockPagedBody';
import { pageForMeasure } from './barstockPagedLogic';
import { pagedBandPx } from './metronomeControlLogic';
import { PAGE_INDICATOR_BAND_PX, PAGE_INDICATOR_BOTTOM_PX, PAGE_INDICATOR_PILL, PHONE_PAGE_INSET } from '@/lib/songbookGeometry';

function build(content: string): PrintChart {
  return buildPrintChart(parseChart(content), {
    title: 'Test Song',
    composer: null,
    viewKey: 'C',
    defaultKey: 'C',
    tempoBpm: 120,
    timeSignature: '4/4',
    formatKey,
  });
}

const SHORT = `Title: Test Song
Key: C

[Verse 1]
| C | F | G | C |
When I ^wake up, ^there is so ^much to ^say
`;

function longChart(rows: number): PrintChart {
  const lines = Array.from({ length: rows }, () => '| C | F | G | C |\nA ^line of ^lyric to ^fill it up');
  return build(`Title: Long\nKey: C\n\n[Verse 1]\n${lines.join('\n')}\n`);
}

let viewport = { w: 0, h: 0 };
let observers: Array<() => void> = [];
let blockHeight = 200;

class FakeResizeObserver {
  private cb: () => void;
  constructor(cb: () => void) { this.cb = cb; }
  observe() { observers.push(this.cb); }
  disconnect() { observers = observers.filter(o => o !== this.cb); }
  unobserve() {}
}

function setPointerCoarse(coarse: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: coarse && q.includes('coarse'), media: q }));
}

function resizeTo(w: number, h: number) {
  act(() => {
    viewport = { w, h };
    observers.forEach(cb => cb());
  });
}

beforeEach(() => {
  viewport = { w: 0, h: 0 };
  observers = [];
  blockHeight = 200;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  // The viewer scales from the device's short side; pin it to an iPad's.
  vi.spyOn(window, 'screen', 'get').mockReturnValue({ width: 768, height: 1024 } as Screen);
  setPointerCoarse(true);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    let width = 0;
    let height = 0;
    if (this.getAttribute('data-testid') === 'barstock-paged-body') {
      width = viewport.w;
      height = viewport.h;
    } else if (this.hasAttribute('data-block')) {
      height = blockHeight;
    } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
      height = 40;
    }
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function props(over: Partial<BarstockPagedBodyProps> & { chart: PrintChart }) {
  return {
    onPageChange: vi.fn<(page: number) => void>(),
    onNumPages: vi.fn<(numPages: number) => void>(),
    onEdgeSwipe: vi.fn<(dir: 'forward' | 'backward') => void>(),
    barlineStyle: 'none',
    textStep: 0,
    page: 0,
    ...over,
  } as BarstockPagedBodyProps & {
    onPageChange: Mock<(page: number) => void>;
    onNumPages: Mock<(numPages: number) => void>;
    onEdgeSwipe: Mock<(dir: 'forward' | 'backward') => void>;
  };
}

const pages = (c: HTMLElement) => c.querySelectorAll('.sbv-page-wrap .sb-sheet');
const indicator = (c: HTMLElement) => c.querySelector('[data-testid="barstock-page-indicator"]')?.textContent;
const scaleOf = (c: HTMLElement) => Number((c.querySelector('.sbv-page') as HTMLElement).style.getPropertyValue('--sbv-scale'));
const visibleMeasures = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('.sbv-page .sb-line, .sbv-page .sb-interlude-row')).map(r => Number(r.getAttribute('data-measure-start')));
const root = (c: HTMLElement) => c.querySelector('[data-testid="barstock-paged-body"]') as HTMLElement;

function touch(x: number, y = 0) { return { clientX: x, clientY: y }; }
function swipe(el: HTMLElement, dx: number) {
  fireEvent.touchStart(el, { touches: [touch(200)], targetTouches: [touch(200)] });
  fireEvent.touchEnd(el, { touches: [], changedTouches: [touch(200 + dx)] });
}

/** The --sb-scale of the nearest ancestor (or self) that sets one inline; 1 when none does. */
function nearestSbScale(el: HTMLElement): number {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const v = n.style.getPropertyValue('--sb-scale');
    if (v) return Number(v);
  }
  return 1;
}

describe('BarstockPagedBody', () => {
  it('renders no page and reports nothing before a size arrives', () => {
    const p = props({ chart: build(SHORT) });
    const { container } = render(<BarstockPagedBody {...p} />);
    expect(root(container)).toBeTruthy();
    expect(pages(container)).toHaveLength(0);
    expect(p.onNumPages).not.toHaveBeenCalled();
  });

  it('portrait 768x1024: one letter page scaled to the width', () => {
    const p = props({ chart: build(SHORT) });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    expect(container.querySelectorAll('.sbv-page')).toHaveLength(1);
    const pg = container.querySelector('.sbv-page') as HTMLElement;
    expect(pg.style.width).toBe('816px');
    expect(pg.style.height).toBe('1056px');
    expect(Math.abs(scaleOf(container) - 768 / 816)).toBeLessThan(1e-3);
    expect(indicator(container)).toBe('(1 page)');
    expect(container.querySelector('[data-testid="barstock-page-indicator"]')?.classList.contains('text-xs')).toBe(true);
    expect(p.onNumPages).toHaveBeenLastCalledWith(1);
  });

  // #563 review: the pill floats over the white sheet. With no ink class it
  // inherited the body's ink, light under Studio (1.8:1). Its own ink class
  // resolves to the floating dark ink under viewer-floating-ink, whatever
  // the shell's appearance (a foreground fix: the backdrop stays translucent).
  it('the page indicator pill carries its own ink, not the shell\'s', () => {
    const p = props({ chart: build(SHORT) });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    const pill = container.querySelector('[data-testid="barstock-page-indicator"]')!;
    expect(pill.classList.contains('viewer-floating-ink')).toBe(true);
    expect(pill.classList.contains('text-ink-strong')).toBe(true);
  });

  it('the full-size page reserves the page indicator\'s band as its bottom margin (#740); the phone page does not', () => {
    setPointerCoarse(false);
    const { container } = render(<BarstockPagedBody {...props({ chart: build(SHORT) })} />);
    resizeTo(1192, 774);
    const sheet = container.querySelector('.sbv-page') as HTMLElement;
    const scale = scaleOf(container);
    // The footer sits on this margin, so it ends PAGE_INDICATOR_BAND_PX above the page bottom.
    expect(parseFloat(sheet.style.getPropertyValue('--sb-inset-bottom')) * scale).toBeCloseTo(PAGE_INDICATOR_BAND_PX, 3);
    const pill = container.querySelector('[data-testid="barstock-page-indicator"]')!.parentElement as HTMLElement;
    expect(pill.style.bottom).toBe(`${PAGE_INDICATOR_BOTTOM_PX}px`);
    cleanup();

    const phone = render(<BarstockPagedBody {...props({ chart: build(SHORT), phone: true, showIndicator: false })} />);
    resizeTo(390, 844);
    const phoneSheet = phone.container.querySelector('.sbv-page') as HTMLElement;
    expect(parseFloat(phoneSheet.style.getPropertyValue('--sb-inset-bottom'))).toBeCloseTo(PHONE_PAGE_INSET.bottom, 5);
  });

  it('without largeControlBand the page keeps the indicator\'s band, whatever the window size', () => {
    setPointerCoarse(false);
    const { container } = render(<BarstockPagedBody {...props({ chart: build(SHORT), viewportWidth: 1920, viewportHeight: 1080 })} />);
    resizeTo(1500, 1080);
    const sheet = container.querySelector('.sbv-page') as HTMLElement;
    expect(parseFloat(sheet.style.getPropertyValue('--sb-inset-bottom')) * scaleOf(container)).toBeCloseTo(PAGE_INDICATOR_BAND_PX, 3);
  });

  it('with largeControlBand on a big landscape window the page reserves the larger control\'s band, by the window\'s size, not the body\'s', () => {
    setPointerCoarse(false);
    const { container } = render(<BarstockPagedBody {...props({ chart: build(SHORT), largeControlBand: true, viewportWidth: 1920, viewportHeight: 1080 })} />);
    // A docked panel has taken the body's width: the window is still 1920 wide.
    resizeTo(1500, 1080);
    const sheet = container.querySelector('.sbv-page') as HTMLElement;
    const scale = scaleOf(container);
    expect(pagedBandPx(1920, 1080)).toBe(92);
    expect(parseFloat(sheet.style.getPropertyValue('--sb-inset-bottom')) * scale).toBeCloseTo(92, 3);
    cleanup();

    // With no window size the body's own decides, as in a window with no panel.
    const own = render(<BarstockPagedBody {...props({ chart: build(SHORT), largeControlBand: true, viewportWidth: undefined, viewportHeight: undefined })} />);
    resizeTo(1192, 774);
    const ownSheet = own.container.querySelector('.sbv-page') as HTMLElement;
    expect(parseFloat(ownSheet.style.getPropertyValue('--sb-inset-bottom')) * scaleOf(own.container)).toBeCloseTo(pagedBandPx(1192, 774), 3);
  });

  it('a coarse pointer scales from the device short side; a fine pointer from the viewport', () => {
    const coarse = render(<BarstockPagedBody {...props({ chart: build(SHORT) })} />);
    resizeTo(1024, 700);
    expect(Math.abs(scaleOf(coarse.container) - 768 / 816)).toBeLessThan(1e-3);
    coarse.unmount();

    setPointerCoarse(false);
    const fine = render(<BarstockPagedBody {...props({ chart: build(SHORT) })} />);
    resizeTo(1024, 700);
    expect(Math.abs(scaleOf(fine.container) - 700 / 816)).toBeLessThan(1e-3);
  });

  it('landscape 1024x768: three columns, same type scale as portrait', () => {
    const { container } = render(<BarstockPagedBody {...props({ chart: build(SHORT) })} />);
    resizeTo(768, 1024);
    const portrait = scaleOf(container);
    resizeTo(1024, 768);
    const cols = container.querySelector('.sbv-page .sb-columns') as HTMLElement;
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('3');
    expect(Math.abs(scaleOf(container) - portrait)).toBeLessThan(1e-3);
  });

  it('shows only the requested page of three', () => {
    const chart = longChart(17);
    const p = props({ chart, page: 1 });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    expect(p.onNumPages).toHaveBeenLastCalledWith(3);
    expect(indicator(container)).toBe('(page 2 of 3)');
    // Twice the single-page label's size (text-xs 12px → 24px), in px from
    // the band constants so a large root font cannot push it out of its
    // band (#746): no rem-based text-2xl / py-1.
    const label = container.querySelector('[data-testid="barstock-page-indicator"]') as HTMLElement;
    expect(label.style.fontSize).toBe(`${PAGE_INDICATOR_PILL.fontSizePx}px`);
    expect(label.style.lineHeight).toBe(`${PAGE_INDICATOR_PILL.lineHeightPx}px`);
    expect(label.style.paddingTop).toBe(`${PAGE_INDICATOR_PILL.paddingYPx}px`);
    expect(label.style.paddingBottom).toBe(`${PAGE_INDICATOR_PILL.paddingYPx}px`);
    expect(label.classList.contains('text-2xl')).toBe(false);
    expect(label.classList.contains('py-1')).toBe(false);
    expect(label.classList.contains('px-5')).toBe(true);
    expect(label.classList.contains('text-xs')).toBe(false);
    const measures = visibleMeasures(container);
    expect(measures.length).toBeGreaterThan(0);
    expect(measures.length).toBeLessThan(17);
    expect(measures[0]).toBeGreaterThan(0);
    expect(container.querySelector('.sbv-page .sb-slug')).toBeNull();
  });

  it('swipes turn pages, edges call onEdgeSwipe, two fingers do nothing', () => {
    const p = props({ chart: longChart(17), page: 0 });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    swipe(root(container), -80);
    expect(p.onPageChange).toHaveBeenCalledWith(1);
    p.onPageChange.mockClear();

    swipe(root(container), 80);
    expect(p.onEdgeSwipe).toHaveBeenCalledWith('backward');
    expect(p.onPageChange).not.toHaveBeenCalled();
    p.onEdgeSwipe.mockClear();

    fireEvent.touchStart(root(container), { touches: [touch(200), touch(300)] });
    fireEvent.touchEnd(root(container), { touches: [], changedTouches: [touch(100)] });
    expect(p.onPageChange).not.toHaveBeenCalled();
    expect(p.onEdgeSwipe).not.toHaveBeenCalled();
  });

  it('a downward swipe calls onSwipeClose; a page swipe and a pinch do not (#858)', () => {
    const onSwipeClose = vi.fn();
    const p = props({ chart: longChart(17), page: 0, onSwipeClose });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    const el = root(container);
    fireEvent.touchStart(el, { touches: [touch(200, 100)], targetTouches: [touch(200, 100)] });
    fireEvent.touchEnd(el, { touches: [], changedTouches: [touch(205, 300)] });
    expect(onSwipeClose).toHaveBeenCalledTimes(1);
    onSwipeClose.mockClear();
    swipe(el, -80);
    expect(onSwipeClose).not.toHaveBeenCalled();
    fireEvent.touchStart(el, { touches: [touch(200, 100), touch(260, 100)] });
    fireEvent.touchEnd(el, { touches: [], changedTouches: [touch(200, 300)] });
    expect(onSwipeClose).not.toHaveBeenCalled();
  });

  it('a rotation keeps the reader on the page that holds their measure, without looping', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    const portraitPages = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    expect(portraitPages).toBeGreaterThanOrEqual(3);
    const last = portraitPages - 1;
    rerender(<BarstockPagedBody {...p} page={last} />);
    const M = visibleMeasures(container)[0];
    expect(M).toBeGreaterThan(0);
    p.onPageChange.mockClear();

    resizeTo(1024, 768);
    const landscapePages = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    const target = (p.onPageChange.mock.calls[0] as number[])[0];

    // Independently read landscape's page starts.
    const firsts: (number | null)[] = [];
    for (let i = 0; i < landscapePages; i++) {
      const probe = render(<BarstockPagedBody {...props({ chart, page: i })} />);
      resizeTo(1024, 768);
      firsts.push(visibleMeasures(probe.container)[0] ?? null);
      probe.unmount();
    }
    expect(target).toBe(pageForMeasure(firsts, M));

    // Parent applies the request, then re-renders with unchanged props: no more calls.
    rerender(<BarstockPagedBody {...p} page={target} />);
    rerender(<BarstockPagedBody {...p} page={target} />);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
  });

  it('a request the parent never echoed does not swallow a later reader turn to that page', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    const portraitPages = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    rerender(<BarstockPagedBody {...p} page={portraitPages - 1} />);
    p.onPageChange.mockClear();

    // Two re-layouts arrive before the parent echoes (a window drag): T1, then T2.
    // The parent's batched updates apply only T2.
    resizeTo(2400, 610);
    const t1 = (p.onPageChange.mock.calls.at(-1) as number[])[0];
    resizeTo(1024, 768);
    const t2 = (p.onPageChange.mock.calls.at(-1) as number[])[0];
    expect(p.onPageChange).toHaveBeenCalledTimes(2);
    expect(t1).not.toBe(t2);
    rerender(<BarstockPagedBody {...p} page={t2} />);
    const M2 = visibleMeasures(container)[0];

    // Then the reader turns to T1 (a swipe, or the parent's keyboard turn).
    rerender(<BarstockPagedBody {...p} page={t1} />);
    const M1 = visibleMeasures(container)[0];
    p.onPageChange.mockClear();

    // Independently read the final layout's page starts.
    resizeTo(1800, 620);
    const finalPages = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    const firsts: (number | null)[] = [];
    for (let i = 0; i < finalPages; i++) {
      const probe = render(<BarstockPagedBody {...props({ chart, page: i })} />);
      resizeTo(1800, 620);
      firsts.push(visibleMeasures(probe.container)[0] ?? null);
      probe.unmount();
    }
    const followsReader = pageForMeasure(firsts, M1);
    const staleAnchor = pageForMeasure(firsts, M2);
    expect(followsReader).not.toBe(staleAnchor);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    expect(p.onPageChange).toHaveBeenCalledWith(followsReader);
  });

  it('a chart with only lyric and note rows renders a page and never moves the page', () => {
    const chart = build(`Title: T\nKey: C\n\n[Aside]\n(a spoken aside)\n(another aside)\n`);
    const p = props({ chart });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    resizeTo(1024, 768);
    expect(pages(container)).toHaveLength(1);
    expect(indicator(container)).toBe('(1 page)');
    expect(p.onPageChange).not.toHaveBeenCalled();
  });

  it('a reported size of 0 by 0 renders no page and does not throw', () => {
    const p = props({ chart: build(SHORT) });
    const { container } = render(<BarstockPagedBody {...p} />);
    expect(() => resizeTo(0, 0)).not.toThrow();
    expect(pages(container)).toHaveLength(0);
    expect(p.onNumPages).not.toHaveBeenCalled();
  });

  it('a page past the end shows the last page', () => {
    const p = props({ chart: longChart(17), page: 7 });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    expect(indicator(container)).toBe('(page 3 of 3)');
  });
  it('the fit step is the same in both orientations for a chart on the boundary (#665)', () => {
    // Blocks scale with --sb-scale so a stricter step actually shrinks them.
    let unitH = 200;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      let width = 0;
      let height = 0;
      if (this.getAttribute('data-testid') === 'barstock-paged-body') {
        width = viewport.w;
        height = viewport.h;
      } else if (this.hasAttribute('data-block')) {
        height = unitH * nearestSbScale(this);
      } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
        height = 40;
      }
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
    const sbScale = (c: HTMLElement) => Number((c.querySelector('.sbv-page .sb-columns') as HTMLElement).style.getPropertyValue('--sb-scale'));
    // Portrait (768x950) fits a little tighter than landscape (1024x694)
    // under this stub, so each pair below sits between the two page
    // capacities: fitted alone, portrait takes the stricter step. Block heights
    // stand in for the "row count either way" adaptation: 8 rows, 9 blocks.
    for (const [height, expected] of [[172, 0.85], [204, 0.72]] as const) {
      unitH = height;
      const p = props({ chart: longChart(8) });
      const { container, unmount } = render(<BarstockPagedBody {...p} />);
      resizeTo(768, 950);
      const portraitScale = sbScale(container);
      resizeTo(1024, 694);
      expect(sbScale(container), `block height ${height}`).toBe(portraitScale);
      expect(portraitScale).toBe(expected);
      unmount();
    }
  });

  it('followMeasure turns to the page holding the dot, once per crossing', () => {
    const chart = longChart(17);
    const p = props({ chart, followMeasure: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    const firsts = visibleMeasures(container);
    expect(firsts.length).toBeGreaterThan(0);
    p.onPageChange.mockClear();

    // Beats inside page 1: no turn.
    rerender(<BarstockPagedBody {...p} followMeasure={firsts[firsts.length - 1]} />);
    expect(p.onPageChange).not.toHaveBeenCalled();

    // The first measure past page 1 is on page 2: one turn.
    const pastPage1 = firsts[firsts.length - 1] + 4;
    rerender(<BarstockPagedBody {...p} followMeasure={pastPage1} />);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    expect(p.onPageChange).toHaveBeenLastCalledWith(1);

    // The reader swipes back to page 1; the next beat on page 2 does not drag them.
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={pastPage1 + 4} />);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);

    // Stop with the parent on page 1, then restart with the dot on page 1 while
    // the parent sits on page 0: the memory cleared on stop, so the turn is
    // requested afresh (a never-clearing version would skip it).
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={null} />);
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={null} />);
    p.onPageChange.mockClear();
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={pastPage1} />);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    expect(p.onPageChange).toHaveBeenLastCalledWith(1);
  });

  it('a re-layout mid-play issues no turn of its own; the next crossing turns once', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 2 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    const dot = visibleMeasures(container)[0];
    // Dot on page 2 (index), then the reader swipes to page 0.
    rerender(<BarstockPagedBody {...p} page={2} followMeasure={dot} />);
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={dot} />);
    p.onPageChange.mockClear();

    resizeTo(1024, 768);
    expect(p.onPageChange).not.toHaveBeenCalled();

    // Page first measures under the new layout.
    const n = p.onNumPages.mock.calls[p.onNumPages.mock.calls.length - 1][0];
    const firsts: number[] = [];
    for (let k = 0; k < n; k++) {
      rerender(<BarstockPagedBody {...p} page={k} followMeasure={dot} />);
      firsts.push(visibleMeasures(container)[0]);
    }
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={dot} />);
    const dotPage = pageForMeasure(firsts, dot);
    expect(dotPage + 1).toBeLessThan(n);
    p.onPageChange.mockClear();

    rerender(<BarstockPagedBody {...p} page={0} followMeasure={firsts[dotPage + 1]} />);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    expect(p.onPageChange).toHaveBeenLastCalledWith(dotPage + 1);
  });

  it('a re-layout mid-play with the reader on the dot page lands on the page holding the dot', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 2 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    const landscape = visibleMeasures(container);
    const pageFirst = landscape[0];
    // The dot on page 2's last row, so it and the page's first measure differ.
    const dot = landscape[landscape.length - 1];
    expect(dot).toBeGreaterThan(pageFirst);
    rerender(<BarstockPagedBody {...p} page={2} followMeasure={dot} />);
    p.onPageChange.mockClear();

    resizeTo(768, 1024);
    const n = (p.onNumPages.mock.calls.at(-1) as number[])[0];

    // Independently read the new layout's page starts.
    const firsts: (number | null)[] = [];
    for (let i = 0; i < n; i++) {
      const probe = render(<BarstockPagedBody {...props({ chart, page: i })} />);
      resizeTo(768, 1024);
      firsts.push(visibleMeasures(probe.container)[0] ?? null);
      probe.unmount();
    }
    const dotPage = pageForMeasure(firsts, dot);
    // The case that matters: anchoring on the page's first measure would stay
    // on page 2 while the dot plays on another page.
    expect(pageForMeasure(firsts, pageFirst)).not.toBe(dotPage);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    expect(p.onPageChange).toHaveBeenCalledWith(dotPage);

    rerender(<BarstockPagedBody {...p} page={dotPage} followMeasure={dot} />);
    expect(visibleMeasures(container)).toContain(dot);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
  });

  it('after play stops, a re-layout lands on the page holding the row at the top of the reader\'s page, not the last dot (#740)', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    // The reader turns to page 2 and plays; the dot reaches the page's last row.
    rerender(<BarstockPagedBody {...p} page={1} />);
    const onPage = visibleMeasures(container);
    const top = onPage[0];
    const dot = onPage[onPage.length - 1];
    expect(dot).toBeGreaterThan(top);
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={dot} />);
    // Play stops: the dot is gone, the reader is still on page 2.
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={null} />);
    p.onPageChange.mockClear();

    resizeTo(768, 1024);
    const n = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    const firsts: (number | null)[] = [];
    for (let i = 0; i < n; i++) {
      const probe = render(<BarstockPagedBody {...props({ chart, page: i })} />);
      resizeTo(768, 1024);
      firsts.push(visibleMeasures(probe.container)[0] ?? null);
      probe.unmount();
    }
    const topPage = pageForMeasure(firsts, top);
    // The case that matters: the stale dot would land on a later page.
    expect(pageForMeasure(firsts, dot)).not.toBe(topPage);
    // At most one request; with none, the reader stays on page 2.
    expect(p.onPageChange.mock.calls.length).toBeLessThanOrEqual(1);
    const landed = (p.onPageChange.mock.calls.at(-1) as number[] | undefined)?.[0] ?? 1;
    expect(landed).toBe(topPage);
  });

  it('play stops with a page request outstanding: the anchor goes to the requested page, not the dot (#747)', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    // The reader turns to page 2 and plays; the dot reaches the page's last row.
    rerender(<BarstockPagedBody {...p} page={1} />);
    const onPage = visibleMeasures(container);
    const dot = onPage[onPage.length - 1];
    expect(dot).toBeGreaterThan(onPage[0]);
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={dot} />);
    p.onPageChange.mockClear();

    // A re-layout: the component asks for the page holding the dot. The
    // parent has not echoed it yet (batched updates) when play stops.
    resizeTo(1200, 620);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    const requested = (p.onPageChange.mock.calls[0] as number[])[0];
    expect(requested).not.toBe(1);
    // The row at the top of the requested page, under that layout.
    const probeA = render(<BarstockPagedBody {...props({ chart, page: requested })} />);
    resizeTo(1200, 620);
    const topOfRequested = visibleMeasures(probeA.container)[0];
    probeA.unmount();
    const probeStale = render(<BarstockPagedBody {...props({ chart, page: 1 })} />);
    resizeTo(1200, 620);
    const topOfStalePage = visibleMeasures(probeStale.container)[0];
    probeStale.unmount();

    // Play stops with the old page prop still in hand, then a second re-layout.
    // 900 wide (#864): with the fixed 8px per block and the 0.94 margin gone,
    // the 200px stub rows break pages elsewhere, and at 1000 x 700 the dot
    // and the requested page's top row fell on one page, so the case no
    // longer discriminated. 900 came from a sweep: 900 x 600 to 700
    // discriminates, 1000 and 1100 wide do not.
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={null} />);
    p.onPageChange.mockClear();
    resizeTo(900, 700);
    const n = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    const firsts: (number | null)[] = [];
    for (let i = 0; i < n; i++) {
      const probe = render(<BarstockPagedBody {...props({ chart, page: i })} />);
      resizeTo(900, 700);
      firsts.push(visibleMeasures(probe.container)[0] ?? null);
      probe.unmount();
    }
    const expected = pageForMeasure(firsts, topOfRequested);
    // The case discriminates: neither the dot nor the page the parent never
    // left would land there.
    expect(pageForMeasure(firsts, dot)).not.toBe(expected);
    expect(pageForMeasure(firsts, topOfStalePage)).not.toBe(expected);
    expect(p.onPageChange.mock.calls.length).toBeLessThanOrEqual(1);
    const landed = (p.onPageChange.mock.calls.at(-1) as number[] | undefined)?.[0] ?? 1;
    expect(landed).toBe(expected);
  });

  it('batching the stop with the resize trigger changes nothing (#747)', () => {
    // Not a same-commit case: the layout is state set from a useLayoutEffect,
    // so it always arrives one commit after the size change and the anchor
    // effect can never run on the new layout in the commit that stops play.
    const chart = longChart(40);
    const p = props({ chart, page: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    rerender(<BarstockPagedBody {...p} page={1} />);
    const onPage = visibleMeasures(container);
    const dot = onPage[onPage.length - 1];
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={dot} />);
    p.onPageChange.mockClear();
    resizeTo(1200, 620);
    const requested = (p.onPageChange.mock.calls[0] as number[])[0];
    expect(requested).not.toBe(1);
    const probeA = render(<BarstockPagedBody {...props({ chart, page: requested })} />);
    resizeTo(1200, 620);
    const topOfRequested = visibleMeasures(probeA.container)[0];
    probeA.unmount();
    p.onPageChange.mockClear();

    // Stop and the resize trigger in one act: the stop branch runs in the
    // first commit, the new layout and the anchor effect in the next. 900
    // wide, as above (#864).
    act(() => {
      rerender(<BarstockPagedBody {...p} page={1} followMeasure={null} />);
      viewport = { w: 900, h: 700 };
      observers.forEach(cb => cb());
    });
    const n = (p.onNumPages.mock.calls.at(-1) as number[])[0];
    const firsts: (number | null)[] = [];
    for (let i = 0; i < n; i++) {
      const probe = render(<BarstockPagedBody {...props({ chart, page: i })} />);
      resizeTo(900, 700);
      firsts.push(visibleMeasures(probe.container)[0] ?? null);
      probe.unmount();
    }
    const expected = pageForMeasure(firsts, topOfRequested);
    expect(pageForMeasure(firsts, dot)).not.toBe(expected);
    const landed = (p.onPageChange.mock.calls.at(-1) as number[] | undefined)?.[0] ?? 1;
    expect(landed).toBe(expected);
  });

  it('a stopped play on the first page keeps a rotation on the first page (#740)', () => {
    const chart = longChart(40);
    const p = props({ chart, page: 0 });
    const { container, rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    const onPage = visibleMeasures(container);
    const dot = onPage[onPage.length - 1];
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={dot} />);
    rerender(<BarstockPagedBody {...p} page={0} followMeasure={null} />);
    p.onPageChange.mockClear();
    resizeTo(768, 1024);
    expect(p.onPageChange).not.toHaveBeenCalled();
    expect(visibleMeasures(container)[0]).toBe(0);
  });

  it('a play start turns to the dot page at once, under an existing layout', () => {
    const chart = longChart(17);
    const p = props({ chart, page: 1 });
    const { rerender } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    p.onPageChange.mockClear();
    rerender(<BarstockPagedBody {...p} page={1} followMeasure={0} />);
    expect(p.onPageChange).toHaveBeenCalledTimes(1);
    expect(p.onPageChange).toHaveBeenLastCalledWith(0);
  });

  it('a followMeasure set before the first layout turns when the layout arrives', () => {
    const chart = longChart(17);
    const p = props({ chart, page: 1, followMeasure: 0 });
    render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    expect(p.onPageChange).toHaveBeenCalledWith(0);
  });

  it('markedRow and onRowTap reach the sheet', () => {
    const chart = build(SHORT);
    const onRowTap = vi.fn();
    const p = props({ chart, markedRow: { measureStart: 0, kind: 'playing' }, onRowTap });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(768, 1024);
    expect(container.querySelectorAll('.sbv-page .sb-dot-playing')).toHaveLength(1);
    (container.querySelector('.sbv-page .sb-line') as HTMLElement).click();
    expect(onRowTap).toHaveBeenCalledWith(0);
  });

  describe('alternate-orientation fit (#665)', () => {
    const altCount = (c: HTMLElement) => c.querySelectorAll('[data-measurer="alt"]').length;

    it('a full-width tablet viewport (768x1024, coarse) renders the alt measurer set', () => {
      const { container } = render(<BarstockPagedBody {...props({ chart: longChart(8) })} />);
      resizeTo(768, 1024);
      // The ladder has several steps; header and footer measurers carry no marker.
      expect(altCount(container)).toBeGreaterThan(0);
    });

    it('Split View (507x1024 on a 768x1024 screen, coarse) fits a single pass with no alt measurers', () => {
      const split = render(<BarstockPagedBody {...props({ chart: longChart(8) })} />);
      resizeTo(507, 1024);
      expect(altCount(split.container)).toBe(0);
      const splitScale = Number((split.container.querySelector('.sbv-page .sb-columns') as HTMLElement).style.getPropertyValue('--sb-scale'));
      split.unmount();

      // Control: a fine pointer at the same viewport never predicts either, and
      // the fit step matches.
      setPointerCoarse(false);
      const fine = render(<BarstockPagedBody {...props({ chart: longChart(8) })} />);
      resizeTo(507, 1024);
      expect(altCount(fine.container)).toBe(0);
      const fineScale = Number((fine.container.querySelector('.sbv-page .sb-columns') as HTMLElement).style.getPropertyValue('--sb-scale'));
      expect(splitScale).toBeGreaterThan(0);
      expect(fineScale).toBeGreaterThan(0);
    });

    it('phone layout (#728): one column at 390 wide, the phone class, no alt measurers, no indicator', () => {
      const { container } = render(<BarstockPagedBody {...props({ chart: longChart(8), phone: true, showIndicator: false })} />);
      resizeTo(390, 844);
      expect(altCount(container)).toBe(0);
      const sheet = container.querySelector('.sbv-page') as HTMLElement;
      expect(sheet.classList.contains('sbv-phone')).toBe(true);
      expect(Number(sheet.style.getPropertyValue('--sbv-scale'))).toBeCloseTo(768 / 816, 5);
      const cols = container.querySelector('.sbv-page .sb-columns') as HTMLElement;
      expect(cols.style.getPropertyValue('--sb-column-count')).toBe('1');
      // Full-size type: the ladder is off.
      expect(Number(cols.style.getPropertyValue('--sb-scale'))).toBe(1);
      expect(container.querySelector('[data-testid="barstock-page-indicator"]')).toBeNull();
      expect(container.querySelector('[data-testid="barstock-paged-body"]')!.getAttribute('data-phone-layout')).toBe('true');
      // The page fills the box it is given.
      const wrap = container.querySelector('.sbv-page-wrap') as HTMLElement;
      expect(parseFloat(wrap.style.width)).toBeCloseTo(390, 3);
      expect(parseFloat(wrap.style.height)).toBeCloseTo(844, 3);
    });

    it('a fine pointer at 768x950 renders no alt measurers', () => {
      setPointerCoarse(false);
      const { container } = render(<BarstockPagedBody {...props({ chart: longChart(8) })} />);
      resizeTo(768, 950);
      expect(altCount(container)).toBe(0);
    });
  });
});

// #1087, Phase 3: the chords view asks for square rows; the body hands the
// layout's columns and bars a row to the sheet it draws.
describe('BarstockPagedBody square rows (#1087)', () => {
  it('squareRows: the sheet draws the layout\'s square rows', () => {
    const p = props({ chart: build(SHORT), squareRows: true });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    const sheet = container.querySelector('.sbv-page') as HTMLElement;
    expect(sheet.classList.contains('sb-square')).toBe(true);
    const cols = sheet.querySelector('.sb-columns') as HTMLElement;
    // happy-dom measures every bar at 0 wide, so the fit keeps its guard: four bars a row.
    expect(cols.style.getPropertyValue('--sb-bars-per-row')).toBe('4');
    expect(sheet.querySelector('.sb-interlude-row')!.querySelectorAll(':scope > [data-measure]')).toHaveLength(4);
  });

  it('without squareRows the sheet is not square', () => {
    const p = props({ chart: build(SHORT) });
    const { container } = render(<BarstockPagedBody {...p} />);
    resizeTo(1024, 768);
    expect(container.querySelector('.sbv-page')!.classList.contains('sb-square')).toBe(false);
    expect(container.querySelectorAll('[data-measure]')).toHaveLength(0);
  });
});
