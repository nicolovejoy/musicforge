// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useEffect, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { parseChart } from '@/lib/chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart, type PrintChart } from '@/lib/printChartModel';
import { LETTER_GEOMETRY, type SongbookGeometry } from '@/lib/songbookGeometry';
import { barlinesShown, type BarlineStyle } from '@/lib/songbookBarlines';
import { chooseChordsFit } from '@/lib/chordsViewFit';
import { SongbookSheet, useSongbookLayout, type SongbookLayout } from './songbookLayout';

// A pass-through spy, so a test can read the arguments the hook passes.
vi.mock('@/lib/chordsViewFit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/chordsViewFit')>();
  return { ...actual, chooseChordsFit: vi.fn(actual.chooseChordsFit) };
});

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
Tempo: 120
Time: 4/4

[Verse 1]
| C | F | G | C |
When I ^wake up, ^there is so ^much to ^say

[Interlude]
| C | F | G |
`;

function longChart(rows: number): PrintChart {
  const lines = Array.from({ length: rows }, () => '| C | F | G | C |\nA ^line of ^lyric to ^fill it up');
  return build(`Title: Long\nKey: C\n\n[Verse 1]\n${lines.join('\n')}\n`);
}

let captured: { layout: SongbookLayout | null } = { layout: null };

function Harness({ chart, geometry = LETTER_GEOMETRY, fitAlsoFor, textStep, showBarlines, barlineStyle, markedRow, onRowTap, ladder, measureClass, squareRows, squareFit }: {
  chart: PrintChart;
  geometry?: SongbookGeometry;
  fitAlsoFor?: SongbookGeometry;
  textStep?: number;
  showBarlines?: boolean;
  barlineStyle?: BarlineStyle;
  markedRow?: { measureStart: number; kind: 'playing' | 'armed' } | null;
  onRowTap?: (measureStart: number) => void;
  ladder?: boolean;
  measureClass?: string;
  squareRows?: { barsPerRow: number; columns: number };
  /** The hook's own square fit (#1087); the sheets then draw what it chose. */
  squareFit?: boolean;
}) {
  const { measurers, layout } = useSongbookLayout(chart, { geometry, fitAlsoFor, textStep, showBarlines: barlineStyle ? barlinesShown(barlineStyle) : showBarlines, ladder, measureClass, squareRows: squareFit });
  const sheetSquare = squareRows ?? (layout?.columns !== undefined && layout.barsPerRow !== undefined ? { columns: layout.columns, barsPerRow: layout.barsPerRow } : undefined);
  useEffect(() => { captured.layout = layout; }, [layout]);
  return (
    <>
      {measurers}
      {layout && layout.pages.map((_, i) => (
        <SongbookSheet key={i} chart={chart} layout={layout} pageIndex={i} geometry={geometry} showBarlines={showBarlines} barlineStyle={barlineStyle} markedRow={markedRow} onRowTap={onRowTap} squareRows={sheetSquare} className="test-page" />
      ))}
    </>
  );
}

type Stub = (el: HTMLElement) => number;
function stubHeights(stub: Stub) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: stub(this), toJSON: () => ({}) } as DOMRect;
  });
}

/** Height stub: blocks at `block(el)`, hidden header/footer measurers at 40. */
function chromeStub(block: Stub): Stub {
  return (el) => {
    if (el.hasAttribute('data-block')) return block(el);
    if (el.style.visibility === 'hidden' && (el.querySelector('.sb-head') || el.querySelector('.sb-foot'))) return 40;
    return 0;
  };
}

/** The --sb-scale of the nearest ancestor (or self) that sets one inline. */
function scaleOf(el: HTMLElement): number {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const v = n.style.getPropertyValue('--sb-scale');
    if (v) return Number(v);
  }
  return 1;
}

beforeEach(() => { captured = { layout: null }; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('songbook layout engine', () => {
  it('letter geometry, short chart: one page, no column-count or unit override', () => {
    const { container } = render(<Harness chart={build(SHORT)} />);
    expect(captured.layout?.pages).toHaveLength(1);
    const cols = container.querySelector('.sb-columns') as HTMLElement;
    const sheet = container.querySelector('.sb-sheet') as HTMLElement;
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('');
    expect(sheet.style.getPropertyValue('--sb-unit')).toBe('');
    expect(sheet.className).toBe('test-page sb-sheet');
  });

  it('landscape geometry sets the column count and pins the unit', () => {
    const geometry = { pageWidth: 1088, pageHeight: 816, columns: 3 };
    const { container } = render(<Harness chart={build(SHORT)} geometry={geometry} />);
    const cols = container.querySelector('.sb-columns') as HTMLElement;
    const sheet = container.querySelector('.sb-sheet') as HTMLElement;
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('3');
    expect(sheet.style.getPropertyValue('--sb-unit')).toBe('8.16px');
  });

  it('barlineStyle: chords draws every bar and marks the sheet; none draws nothing; full marks nothing', () => {
    const chart = build(SHORT);
    const expected = chart.sections
      .flatMap(s => s.rows)
      .flatMap(r => (r.kind === 'line' ? r.cells : []))
      .filter(c => c.barBefore).length;

    const chords = render(<Harness chart={chart} barlineStyle="chords" />);
    expect(chords.container.querySelectorAll('.sb-sheet .sb-bar')).toHaveLength(expected);
    expect(chords.container.querySelector('.sb-sheet')!.classList.contains('sb-bars-chords')).toBe(true);
    chords.unmount();

    const none = render(<Harness chart={chart} barlineStyle="none" />);
    expect(document.querySelectorAll('.sb-bar')).toHaveLength(0);
    none.unmount();

    const full = render(<Harness chart={chart} barlineStyle="full" />);
    expect(full.container.querySelectorAll('.sb-sheet .sb-bar')).toHaveLength(expected);
    expect(full.container.querySelector('.sb-sheet')!.classList.contains('sb-bars-chords')).toBe(false);
    full.unmount();
  });

  it('print (no barlineStyle) never gets the chords modifier', () => {
    const { container } = render(<Harness chart={build(SHORT)} showBarlines />);
    expect(container.querySelector('.sb-sheet')!.classList.contains('sb-bars-chords')).toBe(false);
  });

  it('barlines render only when asked, measurers included', () => {
    const chart = build(SHORT);
    const expected = chart.sections
      .flatMap(s => s.rows)
      .flatMap(r => (r.kind === 'line' ? r.cells : []))
      .filter(c => c.barBefore).length;
    expect(expected).toBeGreaterThan(0);

    const on = render(<Harness chart={chart} showBarlines />);
    // Rendered pages only: the measurers are aria-hidden and hidden-styled.
    expect(on.container.querySelectorAll('.sb-sheet .sb-bar')).toHaveLength(expected);
    on.unmount();

    const off = render(<Harness chart={chart} />);
    expect(document.querySelectorAll('.sb-bar')).toHaveLength(0);
    off.unmount();

    const explicitOff = render(<Harness chart={chart} showBarlines={false} />);
    expect(document.querySelectorAll('.sb-bar')).toHaveLength(0);
    explicitOff.unmount();
  });

  it('line rows carry their measure', () => {
    const chart = build(SHORT);
    const starts = chart.sections.flatMap(s => s.rows).flatMap(r => (r.kind === 'line' ? [r.measureStart] : []));
    const { container } = render(<Harness chart={chart} />);
    const rows = Array.from(container.querySelectorAll('.sb-sheet .sb-line, .sb-sheet .sb-interlude-row'));
    expect(rows.map(r => Number(r.getAttribute('data-measure-start')))).toEqual(starts);
    expect(starts.length).toBeGreaterThan(1);
  });

  it('overflow paginates, every block once and in order', () => {
    stubHeights(chromeStub(() => 200));
    const chart = longChart(40);
    render(<Harness chart={chart} />);
    const pages = captured.layout!.pages;
    expect(pages.length).toBeGreaterThan(1);
    const flat = pages.flat();
    // label + 40 lines
    expect(flat).toEqual(Array.from({ length: 41 }, (_, i) => i));
  });

  // #864: letter columns are about 906px (1056 less the margins, the stage
  // padding and the 40px header and footer stubs). A fixed 8px per block, and
  // a 6% safety margin on top, spilled charts that fit.
  describe('page fit (#864)', () => {
    function stubBlockMargins(marginBottomPx: number) {
      const real = window.getComputedStyle.bind(window);
      vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
        const style = real(el, pseudo);
        if (!(el as HTMLElement).hasAttribute?.('data-block')) return style;
        return { ...style, marginTop: '0px', marginBottom: `${marginBottomPx}px` } as CSSStyleDeclaration;
      });
    }

    it('counts each block\'s own margins: 110px blocks, eight to a column, fit one page at full size', () => {
      // Label + 15 rows = 16 blocks of 100px plus a 10px margin: 880px a column.
      stubHeights(chromeStub(() => 100));
      stubBlockMargins(10);
      render(<Harness chart={longChart(15)} />);
      expect(captured.layout).toMatchObject({ scale: 1, pages: [Array.from({ length: 16 }, (_, i) => i)] });
    });

    it('a larger margin is counted too: 120px blocks hold seven to a column and spill', () => {
      stubHeights(chromeStub(() => 100));
      stubBlockMargins(20);
      render(<Harness chart={longChart(15)} />);
      expect(captured.layout!.pages.map(p => p.length)).toEqual([14, 2]);
    });

    it('a page holds only the blocks that pack into its columns: three 460px blocks take two pages', () => {
      // 1380px is well under two columns' 1812, but one 460px block fills a column.
      stubHeights(chromeStub(() => 460));
      render(<Harness chart={longChart(2)} />);
      expect(captured.layout!.pages).toEqual([[0, 1], [2]]);
    });

    it('each page\'s columns carry the column budget and the heights its blocks were packed with', () => {
      stubHeights(chromeStub(() => 460));
      const { container } = render(<Harness chart={longChart(2)} />);
      const cols = Array.from(container.querySelectorAll<HTMLElement>('.sb-sheet .sb-columns'));
      expect(cols.map(c => c.dataset.blockHeights)).toEqual(['460,460', '460']);
      expect(Number(cols[0].dataset.columnBudget)).toBeCloseTo(captured.layout!.columnBudget);
      expect(captured.layout!.columnBudget).toBeGreaterThan(900);
    });
  });

  it('a larger text step never yields fewer pages', () => {
    stubHeights(chromeStub(el => 200 * scaleOf(el)));
    const chart = longChart(40);
    const zero = render(<Harness chart={chart} textStep={0} />);
    const pages0 = captured.layout!.pages.length;
    const scale0 = captured.layout!.scale;
    zero.unmount();

    render(<Harness chart={chart} textStep={2} />);
    expect(captured.layout!.pages.length).toBeGreaterThanOrEqual(pages0);
    expect(Math.abs(captured.layout!.scale - scale0 * 1.15 ** 2)).toBeLessThan(1e-6);
  });

  it('a block taller than the page sits alone and nothing goes missing', () => {
    stubHeights(chromeStub(el => (el.textContent?.includes('TALL') ? 5000 : 20)));
    const rows = ['| C | F |', 'one', '| C | F |', 'TALL lyric', '| C | F |', 'three', '| C | F |', 'four'];
    const chart = build(`Title: T\nKey: C\n\n[Verse 1]\n${rows.join('\n')}\n`);
    render(<Harness chart={chart} />);
    const pages = captured.layout!.pages;
    // label, one, TALL, three, four -> indexes 0..4
    expect(pages.flat()).toEqual([0, 1, 2, 3, 4]);
    const tallPage = pages.find(p => p.includes(2))!;
    expect(tallPage[tallPage.length - 1]).toBe(2);
    expect(pages[pages.length - 1]).not.toContain(2);
  });

  it('pageFirstMeasures has one entry per page, null where no line row starts', () => {
    stubHeights(chromeStub(el => (el.classList.contains('sb-line') ? 1400 : 100)));
    const chart = build(`Title: T\nKey: C\n\n[A]\n| C | F |\nfirst line\n\n[Aside]\n(a spoken aside)\n(another aside)\n`);
    render(<Harness chart={chart} />);
    const { pages, pageFirstMeasures } = captured.layout!;
    expect(pages.length).toBeGreaterThan(1);
    expect(pageFirstMeasures).toHaveLength(pages.length);
    expect(pageFirstMeasures[0]).toBe(0);
    expect(pageFirstMeasures).toContain(null);
  });

  it('fitAlsoFor: a chart that fits the letter page at 100% but a landscape page only at 85% gets 85% on both', () => {
    // 200px blocks at scale 1. Letter: ~906px columns hold four each, eight
    // a page. Landscape 1088x700x3: ~550px columns hold two each, six a page;
    // at 0.85 (170px) three each, nine. Label + 7 rows = 8 blocks.
    stubHeights(chromeStub(el => 200 * scaleOf(el)));
    const chart = longChart(7);
    const landscape = { pageWidth: 1088, pageHeight: 700, columns: 3 };

    const letterAlone = render(<Harness chart={chart} geometry={LETTER_GEOMETRY} />);
    expect(captured.layout!.scale).toBe(1);
    letterAlone.unmount();

    const landscapeAlone = render(<Harness chart={chart} geometry={landscape} />);
    expect(captured.layout!.scale).toBe(0.85);
    landscapeAlone.unmount();

    const letterPaired = render(<Harness chart={chart} geometry={LETTER_GEOMETRY} fitAlsoFor={landscape} />);
    expect(captured.layout!.scale).toBe(0.85);
    expect(captured.layout!.pages).toHaveLength(1);
    letterPaired.unmount();

    render(<Harness chart={chart} geometry={landscape} fitAlsoFor={LETTER_GEOMETRY} />);
    expect(captured.layout!.scale).toBe(0.85);
  });

  it('fitAlsoFor never loosens the step the current geometry needs', () => {
    stubHeights(chromeStub(el => 200 * scaleOf(el)));
    const chart = longChart(7);
    const landscape = { pageWidth: 1088, pageHeight: 700, columns: 3 };
    const roomy = { pageWidth: 816, pageHeight: 4000, columns: 2 };
    render(<Harness chart={chart} geometry={landscape} fitAlsoFor={roomy} />);
    expect(captured.layout!.scale).toBe(0.85);
  });

  describe('phone page (#728)', () => {
    // A one-column page about 415 by 897 design px with tight margins: the
    // stubbed 200px rows fill it at about four per page.
    const PHONE: SongbookGeometry = { pageWidth: 415, pageHeight: 897, columns: 1, inset: { top: 16, side: 20, bottom: 13 } };

    it('ladder off: full-size type, paginated, and only the full-size step is measured', () => {
      stubHeights(chromeStub(() => 200));
      const { container } = render(<Harness chart={longChart(10)} geometry={PHONE} ladder={false} />);
      expect(captured.layout?.scale).toBe(1);
      expect(captured.layout!.pages.length).toBeGreaterThan(1);
      // One ladder pass: the hidden passes that hold every row.
      const passes = Array.from(container.querySelectorAll('[aria-hidden="true"]'))
        .filter(el => el.querySelectorAll('.sb-line').length === 10);
      expect(passes).toHaveLength(1);
      // Every block lands on exactly one page, in order.
      const all = captured.layout!.pages.flat();
      expect(all).toEqual([...all].sort((a, b) => a - b));
      expect(new Set(all).size).toBe(all.length);
    });

    it('ladder on, the same geometry, shrinks the type to fit', () => {
      stubHeights(chromeStub(() => 200));
      render(<Harness chart={longChart(5)} geometry={PHONE} />);
      expect(captured.layout?.scale).toBeLessThan(1);
    });

    it('the sheet carries the page margins as variables; a letter page sets none', () => {
      stubHeights(chromeStub(() => 200));
      const { container } = render(<Harness chart={build(SHORT)} geometry={PHONE} ladder={false} />);
      const sheet = container.querySelector('.sb-sheet') as HTMLElement;
      expect(sheet.style.getPropertyValue('--sb-inset-top')).toBe('16px');
      expect(sheet.style.getPropertyValue('--sb-inset-side')).toBe('20px');
      expect(sheet.style.getPropertyValue('--sb-inset-bottom')).toBe('13px');
      expect(sheet.style.getPropertyValue('--sb-unit')).toBe('8.16px');
      const cols = container.querySelector('.sb-columns') as HTMLElement;
      expect(cols.style.getPropertyValue('--sb-column-count')).toBe('1');
      cleanup();
      const letter = render(<Harness chart={build(SHORT)} />);
      expect((letter.container.querySelector('.sb-sheet') as HTMLElement).style.getPropertyValue('--sb-inset-side')).toBe('');
    });

    it('tighter margins hold at least as many rows per page as the letter margins on the same page shape', () => {
      stubHeights(chromeStub(() => 200));
      render(<Harness chart={longChart(12)} geometry={PHONE} ladder={false} />);
      const tight = captured.layout!.pages.map(p => p.length);
      cleanup();
      render(<Harness chart={longChart(12)} geometry={{ ...PHONE, inset: undefined }} ladder={false} />);
      const letter = captured.layout!.pages.map(p => p.length);
      expect(tight[0]).toBeGreaterThanOrEqual(letter[0]);
      expect(tight.length).toBeLessThanOrEqual(letter.length);
    });

    it('measureClass reaches every hidden measuring pass and not the sheet', () => {
      const { container } = render(<Harness chart={build(SHORT)} geometry={PHONE} ladder={false} measureClass="sbv-phone" />);
      const hidden = Array.from(container.querySelectorAll('[aria-hidden="true"]'));
      expect(hidden.length).toBeGreaterThan(0);
      expect(hidden.every(el => el.classList.contains('sbv-phone'))).toBe(true);
      expect(container.querySelector('.sb-sheet')!.classList.contains('sbv-phone')).toBe(false);
    });
  });

  it('a chart with no sections is one empty page and renders', () => {
    const chart = build('Title: Empty\nKey: C\n');
    expect(chart.sections).toHaveLength(0);
    expect(() => render(<Harness chart={chart} />)).not.toThrow();
    expect(captured.layout?.pages).toEqual([[]]);
  });

  it('SongbookSheet skips a block index the chart no longer has', () => {
    const chart = build(SHORT);
    const staleLayout: SongbookLayout = { scale: 1, pages: [[0, 1, 999]], pageFirstMeasures: [0], columnBudget: 900, blockHeights: [], wholeSections: false };
    let container!: HTMLElement;
    expect(() => {
      ({ container } = render(
        <SongbookSheet chart={chart} layout={staleLayout} pageIndex={0} geometry={LETTER_GEOMETRY} />,
      ));
    }).not.toThrow();
    expect(container.querySelectorAll('.sb-columns [data-block]')).toHaveLength(2);
  });

  it('markedRow puts one dot on the row holding that measure, playing or armed', () => {
    const chart = build(SHORT);
    const playing = render(<Harness chart={chart} markedRow={{ measureStart: 0, kind: 'playing' }} />);
    const dots = playing.container.querySelectorAll('.sb-sheet .sb-dot');
    expect(dots).toHaveLength(1);
    expect(dots[0].getAttribute('data-dot')).toBe('playing');
    expect(dots[0].parentElement!.getAttribute('data-measure-start')).toBe('0');
    expect(playing.container.querySelectorAll('[aria-hidden="true"] .sb-dot')).toHaveLength(0);
    playing.unmount();

    const starts = chart.sections.flatMap(s => s.rows).flatMap(r => (r.kind === 'line' ? [r.measureStart] : []));
    const armed = render(<Harness chart={chart} markedRow={{ measureStart: starts[1], kind: 'armed' }} />);
    const dot = armed.container.querySelector('.sb-sheet .sb-dot')!;
    expect(dot.classList.contains('sb-dot-armed')).toBe(true);
    expect(dot.parentElement!.getAttribute('data-measure-start')).toBe(String(starts[1]));
    armed.unmount();

    const none = render(<Harness chart={chart} markedRow={null} />);
    expect(none.container.querySelectorAll('.sb-dot')).toHaveLength(0);
  });

  it('onRowTap fires with the row measure; print rows have no handler', () => {
    const chart = build(SHORT);
    const onRowTap = vi.fn();
    const { container } = render(<Harness chart={chart} onRowTap={onRowTap} />);
    const rows = container.querySelectorAll<HTMLElement>('.sb-sheet .sb-line, .sb-sheet .sb-interlude-row');
    expect(rows.length).toBeGreaterThan(1);
    rows[1].click();
    expect(onRowTap).toHaveBeenCalledWith(Number(rows[1].getAttribute('data-measure-start')));
    expect(rows[1].style.cursor).toBe('pointer');
    cleanup();

    const print = render(<Harness chart={chart} />);
    const row = print.container.querySelector<HTMLElement>('.sb-sheet .sb-line')!;
    expect(row.style.cursor).toBe('');
  });
});

/**
 * #740: in a lyric row the chord used to be absolutely placed over its lyric,
 * so it added no width to its cell; a long chord over a short lyric ran over
 * the next barline into the next bar's chord (All of Me, section C, bar 3:
 * `Cmaj7 Em7b5/Bb` over "bad and" / "go", then A7). The cell is now a
 * two-row inline grid: the chord in flow on the first row, the lyric on the
 * second, so the cell (and the bar) is at least as wide as its chord. Layout
 * is not computed here (happy-dom), so the markup is checked here and the
 * stylesheet rule that sizes the cell is read from the CSS; e2e measures it.
 */
describe('a wide chord fits its cell (#740)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/components/print/printLayouts.css'), 'utf8');
  /** The declarations of the rule whose selector list is exactly `selector`. */
  function rule(selector: string): Record<string, string> {
    const re = new RegExp(`(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm');
    const m = css.match(re);
    if (!m) throw new Error(`printLayouts.css has no rule for ${selector}`);
    return Object.fromEntries(
      m[2].replace(/\/\*[\s\S]*?\*\//g, '').split(';').map(d => d.trim()).filter(Boolean)
        .map(d => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
    );
  }

  const BAR = `Title: T
Key: C

[C]
| F | Fm | Cmaj7 Em7b5/Bb | A7 |
^Take the ^good with the ^bad and ^go ^on
`;

  it('the two-chord bar: each chord sits in its own cell over its own lyric, and a barline precedes the next bar', () => {
    const { container } = render(<Harness chart={build(BAR)} barlineStyle="full" />);
    const row = container.querySelector('.sb-sheet .sb-line')!;
    const cells = Array.from(row.querySelectorAll<HTMLElement>(':scope > .sb-cell'));
    const chordText = (c: HTMLElement) => c.querySelector('.sb-chord')?.textContent;
    expect(cells.map(chordText)).toEqual(['F', 'Fm', 'Cmaj7', 'Em7♭5/B♭', 'A7']);
    const wide = cells[3];
    // Chord first, lyric second: the two rows of the cell's grid.
    expect(Array.from(wide.children).map(c => c.className)).toEqual(['sb-chord', 'sb-lyric']);
    expect(wide.querySelector('.sb-lyric')!.textContent).toBe('go');
    expect(wide.classList.contains('sb-cell-chord-only')).toBe(false);
    // The bar after the wide chord's bar starts with a barline.
    expect(cells[4].previousElementSibling?.classList.contains('sb-bar')).toBe(true);
  });

  it('a lyric cell is a two-row inline grid, so its chord counts toward its width', () => {
    const cell = rule('.sb-line .sb-cell:not(.sb-cell-chord-only)');
    expect(cell.display).toBe('inline-grid');
    // The first row is the chord line the padding used to reserve: the lyric
    // sits exactly where it did.
    expect(cell['grid-template-rows']).toBe('1.02em auto');
    expect(cell['padding-top']).toBe('0');
    const chord = rule('.sb-line .sb-cell:not(.sb-cell-chord-only) > .sb-chord');
    expect(chord.position).toBe('static');
    expect(chord['grid-row']).toBe('1');
    expect(rule('.sb-line .sb-cell:not(.sb-cell-chord-only) > .sb-lyric')['grid-row']).toBe('2');
  });

  it('chord-only cells and interlude rows keep their in-flow chords (unchanged)', () => {
    expect(rule('.sb-cell-chord-only .sb-chord').position).toBe('static');
    expect(rule('.sb-chord-static').position).toBe('static');
  });
});

/**
 * #746: since #740 a lyric cell is at least as wide as its chord, so a
 * caret mid-word under a wide chord ("at^tention" under Em7b5/Bb) opens a
 * gap inside the word. A lyric extender, as engraving draws under a held
 * syllable, fills the gap from the end of the lyric text to the cell's right
 * edge: zero width, so nothing visible, when the lyric governs the cell's
 * width. Drawn only when the next cell continues the word with a letter;
 * punctuation continuations ("alone^, ^there") get nothing. Layout is not
 * computed here (happy-dom): the markup is checked, and the stylesheet rule
 * that fills the gap is read from the CSS.
 */
describe('a word split by a caret reads as one word (#746)', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/components/print/printLayouts.css'), 'utf8');
  function rule(selector: string): Record<string, string> {
    const re = new RegExp(`(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm');
    const m = css.match(re);
    if (!m) throw new Error(`printLayouts.css has no rule for ${selector}`);
    return Object.fromEntries(
      m[2].replace(/\/\*[\s\S]*?\*\//g, '').split(';').map(d => d.trim()).filter(Boolean)
        .map(d => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
    );
  }

  /** A sheet with one lyric row of the given cells. */
  function renderRow(cells: Array<{ chord: string; text: string; noLeadingSpace?: boolean }>) {
    const chart = build(`Title: T\nKey: C\n\n[A]\n| ${cells.map(c => c.chord).join(' | ')} |\n${
      cells.map((c, i) => `${i > 0 && !c.noLeadingSpace ? ' ' : ''}^${c.text}`).join('')
    }\n`);
    const row = chart.sections[0].rows.find(r => r.kind === 'line');
    if (!row || row.kind !== 'line') throw new Error('no line row');
    expect(row.cells.map(c => ({ text: c.text, noLeadingSpace: !!c.noLeadingSpace })))
      .toEqual(cells.map(c => ({ text: c.text, noLeadingSpace: !!c.noLeadingSpace })));
    const { container } = render(<Harness chart={chart} />);
    return Array.from(container.querySelectorAll<HTMLElement>('.sb-sheet .sb-line > .sb-cell'));
  }

  it('a mid-word caret: the first cell\'s lyric carries the extender, the second does not', () => {
    const cells = renderRow([{ chord: 'Em7b5/Bb', text: 'at' }, { chord: 'A7', text: 'tention', noLeadingSpace: true }]);
    expect(cells).toHaveLength(2);
    const first = cells[0].querySelector('.sb-lyric')!;
    expect(first.classList.contains('sb-lyric-joins')).toBe(true);
    const join = first.querySelector('.sb-join');
    expect(join).not.toBeNull();
    expect(join!.getAttribute('aria-hidden')).toBe('true');
    expect(first.textContent).toBe('at');
    expect(cells[1].querySelector('.sb-join')).toBeNull();
    expect(cells[1].querySelector('.sb-lyric')!.classList.contains('sb-lyric-joins')).toBe(false);
  });

  it('a caret before punctuation gets no extender', () => {
    const cells = renderRow([{ chord: 'C', text: 'alone' }, { chord: 'F', text: ', there', noLeadingSpace: true }]);
    expect(cells).toHaveLength(2);
    expect(cells[0].querySelector('.sb-join')).toBeNull();
    expect(cells[1].querySelector('.sb-join')).toBeNull();
  });

  it('a caret at a word boundary gets no extender, and the last cell never does', () => {
    const cells = renderRow([{ chord: 'C', text: 'one' }, { chord: 'F', text: 'two' }]);
    expect(cells).toHaveLength(2);
    expect(cells[0].querySelector('.sb-join')).toBeNull();
    expect(cells[1].querySelector('.sb-join')).toBeNull();
    const three = renderRow([{ chord: 'C', text: 'at' }, { chord: 'F', text: 'tention', noLeadingSpace: true }, { chord: 'G', text: 'now' }]);
    expect(three.map(c => c.querySelectorAll('.sb-join').length)).toEqual([1, 0, 0]);
  });

  it('the extender fills the cell from the lyric text to its right edge, a stroke that straddles the baseline, and adds no width of its own', () => {
    const lyric = rule('.sb-lyric-joins');
    expect(lyric.display).toBe('flex');
    expect(lyric['align-items']).toBe('baseline');
    const join = rule('.sb-join');
    expect(join.flex).toBe('1 1 0');
    expect(join['min-width']).toBe('0');
    expect(join['border-bottom']).toMatch(/solid currentColor$/);
    // The gap after the text is clipped off the stroke, not a margin: a
    // zero-width extender leaves the cell exactly as wide as its text.
    expect(join['clip-path']).toMatch(/^inset\(0 0 0 /);
    expect(join['margin-left']).toBeUndefined();
    expect(join.margin).toBeUndefined();
  });
});


describe('chord marks: push, stop and hold are drawn before their chord', () => {
  const MARKED = `Title: Marks
Key: C

[A]
| C >Em7 | ^F *G |
One ^two ^three ^four

[B]
| >Em7 | C |
`;
  /** [mark, whole chord text] of every chord on the drawn sheets. */
  function drawn(container: HTMLElement): [string | null, string | null][] {
    return Array.from(container.querySelectorAll('.test-page .sb-chord'))
      .map(c => [c.querySelector('.sb-mark')?.textContent ?? null, c.textContent]);
  }
  const EXPECTED = [
    [null, 'C'], ['>', '>Em7'], ['^', '^F'], ['\u25C7', '\u25C7G'],
    ['>', '>Em7'], [null, 'C'],
  ];

  it('the page and the print sheet (rows with words and chords-only rows)', () => {
    const { container } = render(<Harness chart={build(MARKED)} />);
    expect(drawn(container)).toEqual(EXPECTED);
    expect(container.querySelector('.test-page .sb-mark')?.getAttribute('data-mark')).toBe('push');
  });

  it('the chords view (square rows)', () => {
    const { container } = render(<Harness chart={build(MARKED)} squareRows={{ barsPerRow: 4, columns: 1 }} />);
    expect(drawn(container)).toEqual(EXPECTED);
  });

  // Ruled 2026-12-26: the outline diamond is too faint at 70% ink. Read from the CSS; nothing is painted here.
  it('the hold mark is the colour of its chord at the size of the other marks; push and stop stay at 70% ink', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/components/print/printLayouts.css'), 'utf8');
    const declarations = (selector: string) => {
      const at = css.indexOf(`\n${selector} {`);
      if (at < 0) throw new Error(`printLayouts.css has no rule for ${selector}`);
      return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)).replace(/\s+/g, ' ').trim();
    };
    expect(declarations('.sb-mark')).toContain('font-size: 0.7em;');
    expect(declarations('.sb-mark')).toContain('color: rgba(23, 19, 15, 0.7);');
    expect(declarations('.sb-mark[data-mark="hold"]')).toBe('color: inherit;');

    const { container } = render(<Harness chart={build(MARKED)} />);
    const byGlyph = (glyph: string) => Array.from(container.querySelectorAll('.test-page .sb-mark'))
      .filter(m => m.textContent === glyph).map(m => m.getAttribute('data-mark'));
    expect(new Set(byGlyph('\u25C7'))).toEqual(new Set(['hold']));
    expect(new Set(byGlyph('>'))).toEqual(new Set(['push']));
    expect(new Set(byGlyph('^'))).toEqual(new Set(['stop']));
  });

  it('the mark is the first thing in its chord, so the measuring passes size the bar with it', () => {
    const { container } = render(<Harness chart={build(MARKED)} />);
    const marks = Array.from(container.querySelectorAll('.sb-mark'));
    // Drawn sheets and hidden measurers alike.
    expect(marks.length).toBeGreaterThan(4);
    for (const m of marks) expect(m.parentElement?.firstElementChild).toBe(m);
  });
});

/**
 * #1087: square rows are opt-in (`squareRows`), and only the chords view sets
 * it. Without it the sheet's markup, the hidden measuring passes included, is
 * the markup it drew before square rows existed: the snapshot below was taken
 * on that code and must never be updated to follow a change here.
 */
describe('without squareRows the markup is unchanged (#1087)', () => {
  // A leading lyric, a mid-word caret, a beat offset, a two-chord bar, a
  // chord with no lyric under it, an instrumental row, a note and a break:
  // every branch of the row renderer.
  const EVERY_BRANCH = `Title: Every Branch
Key: C
Tempo: 96
Time: 3/4

[Verse 1]
| C | F G | Am | Em7b5/Bb |
Oh ^when I ^wake ^. up at^tention ^alone^, ^there
;
| Dm | G7 | C |
^so ^much to

[Interlude]
| C | F | G | C |

[Aside]
(spoken)
`;

  it('plain, print-like (barlines on), and the paged viewer (chords barlines, a dot, tappable rows) render as before', () => {
    const chart = build(EVERY_BRANCH);
    const html: string[] = [];
    const plain = render(<Harness chart={chart} />);
    html.push(plain.container.innerHTML);
    plain.unmount();
    const print = render(<Harness chart={chart} showBarlines />);
    html.push(print.container.innerHTML);
    print.unmount();
    const viewer = render(
      <Harness chart={chart} barlineStyle="chords" markedRow={{ measureStart: 4, kind: 'playing' }} onRowTap={() => {}} geometry={{ pageWidth: 1088, pageHeight: 816, columns: 3 }} />,
    );
    html.push(viewer.container.innerHTML);
    expect(html.join('\n\n')).toMatchSnapshot();
  });
});

/**
 * #1087: square rows, the chords view's grid. Each bar of a line row is one
 * `[data-measure]` wrapper, a grid cell of equal width (printLayouts.css,
 * under `.sb-square`). happy-dom computes no layout, so the structure, the
 * classes and the inline custom properties are checked here, the rules'
 * scope is read from the stylesheet, and the grid itself is measured in a
 * real browser by e2e/chords-view.spec.ts.
 */
describe('square rows (#1087)', () => {
  const FOUR_BARS = `Title: T
Key: C

[A]
| C G | F | Am D7 | G |
Oh ^when I ^wake ^up at^tention ^alone^, there

[B]
| C | F | G | C |
`;
  const SQUARE = { barsPerRow: 4, columns: 1 };

  /** The row with words (section A's). A square row is a beat grid whether or
   *  not it has words, so both rows carry the chords-only row's class. */
  function lineRow(container: HTMLElement): HTMLElement {
    return container.querySelector<HTMLElement>('.sb-sheet .sb-interlude-row')!;
  }

  it('the sheet is marked, sets the bars per row, and lays out squareRows.columns', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} />);
    const sheet = container.querySelector<HTMLElement>('.sb-sheet')!;
    expect(sheet.classList.contains('sb-square')).toBe(true);
    const cols = container.querySelector<HTMLElement>('.sb-columns')!;
    expect(cols.style.getPropertyValue('--sb-bars-per-row')).toBe('4');
    // Letter geometry is two columns; square rows asked for one.
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('1');
    // The page shape is still letter: no unit pin.
    expect(sheet.style.getPropertyValue('--sb-unit')).toBe('');
  });

  it('two square columns on a letter page set no column count, as geometry does', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={{ barsPerRow: 3, columns: 2 }} />);
    const cols = container.querySelector<HTMLElement>('.sb-columns')!;
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('');
    expect(cols.style.getPropertyValue('--sb-bars-per-row')).toBe('3');
  });

  it('a four-bar row renders four [data-measure] children holding every cell in order', () => {
    const chart = build(FOUR_BARS);
    const { container } = render(<Harness chart={chart} squareRows={SQUARE} />);
    const row = lineRow(container);
    const bars = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-measure]'));
    expect(bars).toHaveLength(4);
    expect(bars.every(b => b.tagName === 'SPAN' && b.className === 'sb-square-measure')).toBe(true);
    // The row's children are its bars, then its words: no cell, barline or space outside a bar.
    const kids = Array.from(row.childNodes);
    expect(kids.every(n => n instanceof HTMLElement)).toBe(true);
    expect(kids.slice(0, 4).every(n => (n as HTMLElement).hasAttribute('data-measure'))).toBe(true);
    expect(kids.slice(4).map(n => (n as HTMLElement).className)).toEqual(['sb-square-words']);
    const chordsIn = (b: HTMLElement) => Array.from(b.querySelectorAll('.sb-chord')).map(c => c.textContent);
    expect(bars.map(chordsIn)).toEqual([['C', 'G'], ['F'], ['Am', 'D7'], ['G']]);
    // A bar holds chords only, one beat-grid cell each; the leading lyric is in the words.
    expect(bars.map(b => b.querySelector('.sb-square-beats')!.getAttribute('data-beats'))).toEqual(['2', '1', '2', '1']);
    expect(row.querySelector('[data-measure] .sb-lyric')).toBeNull();
  });

  it('a row\'s words read as one running line under its bars; the plain row keeps them under their chords', () => {
    const chart = build(FOUR_BARS);
    const square = render(<Harness chart={chart} squareRows={SQUARE} />);
    const bars = Array.from(lineRow(square.container).querySelectorAll<HTMLElement>(':scope > [data-measure]'));
    expect(bars.map(b => b.textContent)).toEqual(['CG', 'F', 'AmD7', 'G']);
    // "at^tention" and "alone^, there" continue with no space.
    const words = Array.from(lineRow(square.container).querySelectorAll('.sb-square-words'));
    expect(words.map(w => w.textContent)).toEqual(['Oh when I wake up attention alone, there']);
    square.unmount();
    // Two bars a row: the words are cut where the grid wraps, each line after its bars.
    const two = render(<Harness chart={chart} squareRows={{ barsPerRow: 2, columns: 1 }} />);
    const kids = Array.from(lineRow(two.container).children);
    expect(kids.map(k => (k.hasAttribute('data-measure') ? 'bar' : k.textContent))).toEqual(['bar', 'bar', 'Oh when I wake up at', 'bar', 'bar', 'tention alone, there']);
    two.unmount();
    // A row with no words has no words line.
    const none = render(<Harness chart={chart} squareRows={SQUARE} />);
    expect(none.container.querySelectorAll('.sb-sheet .sb-interlude-row')[1].querySelector('.sb-square-words')).toBeNull();
    none.unmount();
    const plain = render(<Harness chart={chart} />);
    expect(plain.container.querySelector('.sb-sheet .sb-line')!.textContent).toBe('Oh Cwhen I Gwake Fup atAmtention D7aloneG, there');
  });

  it('a barline, when drawn, is the first child of its bar; the first bar has none', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} barlineStyle="full" />);
    const bars = Array.from(lineRow(container).querySelectorAll<HTMLElement>(':scope > [data-measure]'));
    expect(bars[0].querySelector('.sb-bar')).toBeNull();
    for (const bar of bars.slice(1)) {
      expect(bar.firstElementChild!.classList.contains('sb-bar')).toBe(true);
      expect(bar.querySelectorAll('.sb-bar')).toHaveLength(1);
    }
    const none = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} barlineStyle="none" />);
    expect(none.container.querySelectorAll('.sb-sheet .sb-bar')).toHaveLength(0);
  });

  it('the chords barline style still marks the sheet', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} barlineStyle="chords" />);
    expect(container.querySelector('.sb-sheet')!.className).toBe('test-page sb-sheet sb-bars-chords sb-square');
  });

  it('an instrumental row is wrapped per bar too', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} barlineStyle="full" />);
    const row = container.querySelectorAll<HTMLElement>('.sb-sheet .sb-interlude-row')[1];
    const bars = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-measure]'));
    expect(bars.map(b => b.querySelector('.sb-chord')!.textContent)).toEqual(['C', 'F', 'G', 'C']);
    expect(bars.slice(1).every(b => b.firstElementChild!.classList.contains('sb-bar'))).toBe(true);
  });

  it('the metronome dot stays the row\'s first child, outside every bar', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} markedRow={{ measureStart: 0, kind: 'playing' }} />);
    const row = lineRow(container);
    expect(row.firstElementChild!.classList.contains('sb-dot')).toBe(true);
    expect(row.querySelectorAll(':scope > [data-measure]')).toHaveLength(4);
    expect(row.querySelector('[data-measure] .sb-dot')).toBeNull();
  });

  it('the hidden measuring passes are not square (the layout hook owns that)', () => {
    const { container } = render(<Harness chart={build(FOUR_BARS)} squareRows={SQUARE} />);
    expect(container.querySelectorAll('[aria-hidden="true"] [data-measure]')).toHaveLength(0);
    expect(container.querySelectorAll('.sb-sheet [data-measure]').length).toBeGreaterThan(0);
  });

  // The grid itself (equal tracks, one line a bar, the row gap) is checked
  // from the real layout by e2e/chords-view.spec.ts; happy-dom has none.
  describe('the grid rules, all under .sb-square', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/components/print/printLayouts.css'), 'utf8');
    it('every rule that names a square class is scoped under .sb-square', () => {
      const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
      const selectors = Array.from(bare.matchAll(/(^|\})\s*([^{}@]+)\{/g)).map(m => m[2].trim());
      const square = selectors.filter(s => /sb-square/.test(s));
      expect(square.length).toBeGreaterThan(0);
      for (const sel of square) {
        for (const part of sel.split(',')) expect(part.trim().startsWith('.sb-square ')).toBe(true);
      }
    });
  });
});

describe('numeral chords (#1074)', () => {
  it('a numeral accidental is drawn in front, at the accidental size; a slash bass is a numeral', () => {
    const chart = buildPrintChart(parseChart('Title: T\nKey: G\n\n[A]\n| G | F | C#dim | D7/F# |\n'), {
      title: 'T', composer: null, viewKey: 'G', defaultKey: 'G', tempoBpm: null, timeSignature: null, formatKey, chordNames: 'numerals',
    });
    const { container } = render(<Harness chart={chart} />);
    const chords = Array.from(container.querySelectorAll<HTMLElement>('.sb-sheet .sb-chord'));
    expect(chords.map(c => c.textContent)).toEqual(['I', '♭VII', '♯IVdim', 'V7/VII']);
    const flat = chords[1];
    expect(flat.firstElementChild?.className).toBe('sb-acc');
    expect(flat.firstElementChild?.textContent).toBe('♭');
    expect(chords[0].querySelector('.sb-acc')).toBeNull();
  });

  it('a letter root keeps its accidental after the letter', () => {
    const { container } = render(<Harness chart={build('Title: T\nKey: C\n\n[A]\n| Bb |\n')} />);
    const chord = container.querySelector<HTMLElement>('.sb-sheet .sb-chord')!;
    expect(chord.textContent).toBe('B♭');
    expect(chord.firstChild?.textContent).toBe('B');
  });
});

/**
 * #1087, Phase 3: the hook's square fit, the chords view's layout. One hidden
 * natural pass at scale 1 with every bar at its own width, then
 * chooseChordsFit, then a second hidden pass at the chosen bars per row and
 * scale whose real heights are paginated. happy-dom has no layout, so the
 * stub sizes a bar at `barWidth` design px a unit of scale and a line row at
 * 60 a visual row (its bars over the bars per row in force), a label at 30.
 */
describe('the square fit (#1087)', () => {
  /** The --sb-bars-per-row of the nearest ancestor (or self) that sets one inline. */
  function barsPerRowOf(el: HTMLElement): number {
    for (let n: HTMLElement | null = el; n; n = n.parentElement) {
      const v = n.style.getPropertyValue('--sb-bars-per-row');
      if (v) return Number(v);
    }
    return Infinity;
  }

  function squareStub(barWidth: number) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const s = scaleOf(this);
      let width = 0;
      let height = 0;
      if (this.hasAttribute('data-measure')) {
        width = barWidth * s;
      } else if (this.hasAttribute('data-block')) {
        if (this.classList.contains('sb-line') || this.classList.contains('sb-interlude-row')) {
          const bars = this.querySelectorAll(':scope > [data-measure]').length;
          height = 60 * s * (bars > 0 ? Math.ceil(bars / barsPerRowOf(this)) : 1);
        } else {
          height = 30 * s;
        }
      } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
        height = 40;
      }
      return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
    });
  }

  /** The hidden passes that hold every line row of `rows`. */
  function fullPasses(container: HTMLElement, rows: number): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>('[aria-hidden="true"]'))
      .filter(el => el.querySelectorAll('.sb-line, .sb-interlude-row').length === rows);
  }

  it('eight four-bar rows on a letter page: one column, four bars a row, type larger than full size, one page', () => {
    squareStub(80);
    const { container } = render(<Harness chart={longChart(8)} squareFit />);
    const layout = captured.layout!;
    expect(layout.columns).toBe(1);
    expect(layout.barsPerRow).toBe(4);
    expect(layout.scale).toBeGreaterThan(1);
    expect(layout.pages).toEqual([Array.from({ length: 9 }, (_, i) => i)]);
    // The sheet draws what the layout chose.
    const sheet = container.querySelector<HTMLElement>('.sb-sheet')!;
    expect(sheet.classList.contains('sb-square')).toBe(true);
    const cols = sheet.querySelector<HTMLElement>('.sb-columns')!;
    expect(Number(cols.style.getPropertyValue('--sb-scale'))).toBe(layout.scale);
    expect(cols.style.getPropertyValue('--sb-bars-per-row')).toBe('4');
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('1');
  });

  it('the pages are packed from the second pass\'s real heights, at the chosen scale', () => {
    squareStub(80);
    render(<Harness chart={longChart(8)} squareFit />);
    const { scale, blockHeights } = captured.layout!;
    expect(blockHeights).toHaveLength(9);
    expect(blockHeights[0]).toBeCloseTo(30 * scale, 6);
    for (const h of blockHeights.slice(1)) expect(h).toBeCloseTo(60 * scale, 6);
  });

  it('a chart too long for one page at the floor takes more than one page, at no more than full size', () => {
    squareStub(80);
    render(<Harness chart={longChart(80)} squareFit />);
    const layout = captured.layout!;
    expect(layout.pages.length).toBeGreaterThan(1);
    expect(layout.scale).toBeLessThanOrEqual(1);
    expect(layout.columns).toBe(2);
    // Every block on exactly one page, in order.
    expect(layout.pages.flat()).toEqual(Array.from({ length: 81 }, (_, i) => i));
  });

  it('without squareRows the same chart lays out as before: the ladder\'s step, no columns or bars per row', () => {
    squareStub(80);
    const { container } = render(<Harness chart={longChart(8)} />);
    const layout = captured.layout!;
    expect(layout.scale).toBe(1);
    expect(layout.pages).toHaveLength(1);
    expect(layout.columns).toBeUndefined();
    expect(layout.barsPerRow).toBeUndefined();
    expect(container.querySelector('.sb-square')).toBeNull();
    expect(container.querySelectorAll('[data-measure]')).toHaveLength(0);
    // The three ladder passes, as ever.
    expect(fullPasses(container, 8)).toHaveLength(3);
  });

  it('measures in two square passes only: the natural one at scale 1 and the widest row\'s bar count, then the chosen one', () => {
    squareStub(80);
    const { container } = render(<Harness chart={longChart(8)} squareFit fitAlsoFor={{ pageWidth: 1088, pageHeight: 700, columns: 3 }} textStep={1} />);
    const layout = captured.layout!;
    const passes = fullPasses(container, 8);
    // No ladder passes, no fitAlsoFor passes, no text step passes.
    expect(passes).toHaveLength(2);
    expect(container.querySelector('[data-measurer="alt"]')).toBeNull();
    for (const pass of passes) {
      expect(pass.classList.contains('sb-measure')).toBe(true);
      expect(pass.classList.contains('sb-square')).toBe(true);
      expect(pass.querySelectorAll('[data-measure]').length).toBe(32);
    }
    const [natural, fitted] = passes.map(p => p.firstElementChild as HTMLElement);
    expect(natural.classList.contains('sb-square-natural')).toBe(true);
    expect(natural.style.getPropertyValue('--sb-scale')).toBe('1');
    expect(natural.style.getPropertyValue('--sb-bars-per-row')).toBe('4');
    expect(fitted.classList.contains('sb-square-natural')).toBe(false);
    expect(Number(fitted.style.getPropertyValue('--sb-scale'))).toBe(layout.scale);
    expect(fitted.style.getPropertyValue('--sb-bars-per-row')).toBe(String(layout.barsPerRow));
  });

  it('the natural pass sets the widest row\'s bar count: two-bar rows get two', () => {
    squareStub(80);
    const chart = build('Title: T\nKey: C\n\n[A]\n| C | F |\none\n| G | C |\ntwo\n');
    const { container } = render(<Harness chart={chart} squareFit />);
    const natural = container.querySelector<HTMLElement>('.sb-square-natural')!;
    expect(natural.style.getPropertyValue('--sb-bars-per-row')).toBe('2');
    expect(captured.layout!.barsPerRow).toBe(2);
  });

  it('the text step multiplies the chosen scale and the pages are packed again from real heights', () => {
    squareStub(80);
    const zero = render(<Harness chart={longChart(8)} squareFit />);
    const base = captured.layout!.scale;
    zero.unmount();
    render(<Harness chart={longChart(8)} squareFit textStep={1} />);
    const layout = captured.layout!;
    expect(layout.scale).toBeCloseTo(base * 1.15, 9);
    expect(layout.barsPerRow).toBe(4);
    for (const h of layout.blockHeights.slice(1)) expect(h).toBeCloseTo(60 * layout.scale, 6);
  });

  it('with barlines drawn, a bar with no barline of its own starts with the barline\'s room, unseen; without barlines, nothing', () => {
    const chart = build('Title: T\nKey: C\n\n[A]\n| C | F | G | C |\nOne ^two ^three ^four ^five\n\n[B]\n| C | F | G | C |\n');
    const on = render(<Harness chart={chart} squareRows={{ barsPerRow: 2, columns: 1 }} barlineStyle="full" />);
    for (const row of Array.from(on.container.querySelectorAll<HTMLElement>('.sb-sheet .sb-line, .sb-sheet .sb-interlude-row'))) {
      const bars = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-measure]'));
      expect(bars[0].firstElementChild!.className).toBe('sb-square-lead');
      expect(bars[0].firstElementChild!.getAttribute('aria-hidden')).toBe('true');
      expect(bars[0].querySelector('.sb-bar')).toBeNull();
      for (const bar of bars.slice(1)) expect(bar.querySelector('.sb-square-lead')).toBeNull();
    }
    on.unmount();
    const off = render(<Harness chart={chart} squareRows={{ barsPerRow: 2, columns: 1 }} barlineStyle="none" />);
    expect(off.container.querySelectorAll('.sb-square-lead')).toHaveLength(0);
    off.unmount();
    // Never outside square rows.
    render(<Harness chart={chart} barlineStyle="full" />);
    expect(document.querySelectorAll('.sb-square-lead')).toHaveLength(0);
  });

  describe('full rows preferred: the phone page and any landscape page', () => {
    const LANDSCAPE: SongbookGeometry = { pageWidth: 1088, pageHeight: 816, columns: 2 };
    const PORTRAIT: SongbookGeometry = { pageWidth: 816, pageHeight: 1056, columns: 1 };

    function preferFullRowsFor(geometry: SongbookGeometry, ladder: boolean): boolean | undefined {
      squareStub(80);
      vi.mocked(chooseChordsFit).mockClear();
      render(<Harness chart={longChart(8)} geometry={geometry} ladder={ladder} squareFit />);
      return vi.mocked(chooseChordsFit).mock.lastCall?.[0].preferFullRows;
    }

    it('a landscape full-size page prefers full rows', () => {
      expect(preferFullRowsFor(LANDSCAPE, true)).toBe(true);
    });

    it('a portrait full-size page does not', () => {
      expect(preferFullRowsFor(PORTRAIT, true)).toBe(false);
    });

    it('the phone page (ladder off) does, as before', () => {
      expect(preferFullRowsFor(PORTRAIT, false)).toBe(true);
    });
  });

  describe('a re-fit on the same mounted hook', () => {
    /** The layout a fresh mount gives, for comparison. */
    function freshLayout(el: ReactElement): SongbookLayout {
      const r = render(el);
      const layout = captured.layout!;
      r.unmount();
      return layout;
    }

    it('a new chart (as the Lyrics switch makes) is measured and fitted afresh', () => {
      squareStub(80);
      const expected = freshLayout(<Harness chart={longChart(4)} squareFit />);
      const { container, rerender } = render(<Harness chart={longChart(8)} squareFit />);
      expect(captured.layout!.pages.flat()).toHaveLength(9);
      const before = captured.layout!.scale;
      rerender(<Harness chart={longChart(4)} squareFit />);
      expect(captured.layout).toEqual(expected);
      expect(captured.layout!.pages.flat()).toEqual([0, 1, 2, 3, 4]);
      expect(captured.layout!.scale).toBeGreaterThan(before);
      expect(container.querySelector('.sb-square-natural')!.querySelectorAll('.sb-interlude-row')).toHaveLength(4);
    });

    it('a new geometry is fitted afresh', () => {
      squareStub(80);
      const narrow: SongbookGeometry = { pageWidth: 415, pageHeight: 897, columns: 1, inset: { top: 16, side: 20, bottom: 13 } };
      const expected = freshLayout(<Harness chart={longChart(8)} geometry={narrow} squareFit />);
      const { rerender } = render(<Harness chart={longChart(8)} squareFit />);
      const letter = captured.layout!;
      rerender(<Harness chart={longChart(8)} geometry={narrow} squareFit />);
      expect(captured.layout).toEqual(expected);
      expect(captured.layout!.scale).not.toBe(letter.scale);
    });

    it('squareRows turned off returns to the layout it had without them', () => {
      squareStub(80);
      const expected = freshLayout(<Harness chart={longChart(8)} />);
      const { container, rerender } = render(<Harness chart={longChart(8)} squareFit />);
      expect(captured.layout!.columns).toBe(1);
      rerender(<Harness chart={longChart(8)} />);
      expect(captured.layout).toEqual(expected);
      expect(captured.layout!.columns).toBeUndefined();
      expect(captured.layout!.barsPerRow).toBeUndefined();
      expect(container.querySelectorAll('[data-measure]')).toHaveLength(0);
      expect(container.querySelector('.sb-square')).toBeNull();
      expect(fullPasses(container, 8)).toHaveLength(3);
    });
  });

  it('a text step that would widen a bar past its track halves the bars a row, and the rows grow to match', () => {
    // 175px bars: four fill the letter column at about 1.04, so the fit's
    // scale leaves no room for a larger text step.
    squareStub(175);
    const zero = render(<Harness chart={longChart(8)} squareFit />);
    expect(captured.layout!.barsPerRow).toBe(4);
    const base = captured.layout!.scale;
    zero.unmount();
    render(<Harness chart={longChart(8)} squareFit textStep={1} />);
    const layout = captured.layout!;
    expect(layout.scale).toBeCloseTo(base * 1.15, 9);
    expect(layout.barsPerRow).toBe(2);
    // Each four-bar row now draws two visual rows.
    for (const h of layout.blockHeights.slice(1)) expect(h).toBeCloseTo(120 * layout.scale, 6);
  });
});
