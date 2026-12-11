import { describe, it, expect } from 'vitest';
import {
  fitToolbarRow,
  pdfToolbarLayout,
  barstockToolbarLayout,
  viewerChromeLayout,
  menuRows,
  closeTapAction,
  isMenuOnlyViewerItem,
  PDF_ROW_GEOMETRY,
  BARSTOCK_ROW_GEOMETRY,
  VIEWER_PILL_GEOMETRY,
  VIEWER_ITEM_PRIORITY,
  type PdfToolbarInput,
  type BarstockToolbarInput,
  type ViewerChromeInput,
  type ViewerToolbarItem,
} from './viewerToolbarLogic';

describe('fitToolbarRow (#340)', () => {
  const c = (key: string, width: number) => ({ key, width });

  it('everything fits and nothing needs the menu: all inline, no ⋯', () => {
    const fit = fitToolbarRow([c('a', 40), c('b', 40)], 80, 30, false);
    expect([...fit.inline]).toEqual(['a', 'b']);
    expect(fit.overflow).toEqual([]);
  });

  it('when something must overflow, the ⋯ trigger comes off the budget first', () => {
    // 81 alone is too much for 80; once ⋯ (30) is in, only 50 is left.
    const fit = fitToolbarRow([c('a', 40), c('b', 41)], 80, 30, false);
    expect([...fit.inline]).toEqual(['a']);
    expect(fit.overflow).toEqual(['b']);
  });

  it('strict priority: a small low-priority item never passes a larger higher one', () => {
    const fit = fitToolbarRow([c('a', 40), c('big', 100), c('small', 10)], 120, 20, true);
    expect([...fit.inline]).toEqual(['a']);
    expect(fit.overflow).toEqual(['big', 'small']);
  });

  it('boundary: once ⋯ is in the row, a candidate exactly as wide as the room left goes inline', () => {
    // 100 − 30 (⋯) = 70 left: 40 fits, then exactly 30 is left for the next.
    const exact = fitToolbarRow([c('a', 40), c('b', 30)], 100, 30, true);
    expect([...exact.inline]).toEqual(['a', 'b']);
    // One pixel more and it folds.
    const over = fitToolbarRow([c('a', 40), c('b', 31)], 100, 30, true);
    expect([...over.inline]).toEqual(['a']);
    expect(over.overflow).toEqual(['b']);
  });

  it('a negative budget folds everything', () => {
    expect(fitToolbarRow([c('a', 1)], -5, 10, true).overflow).toEqual(['a']);
  });
});

describe('pdfToolbarLayout (#340)', () => {
  const everything: PdfToolbarInput['present'] = {
    share: true, addToSetlist: true, chordChart: true, bandNote: true, listen: true, chartOptions: true,
  };
  const layout = (viewportWidth: number, present = everything) =>
    pdfToolbarLayout({ viewportWidth, present });

  it('iPad PDF: key chip, metronome, print, add to setlist inline; listen, note, chord chart in ⋯', () => {
    const r = pdfToolbarLayout({ viewportWidth: 1024, present: { share: false, addToSetlist: true, chordChart: true, bandNote: true, listen: true, chartOptions: true } });
    expect([...r.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
    expect(r.overflow).toEqual(['listen', 'bandNote', 'chordChart']);
  });
  it('390 phone with Share: share and metronome inline, print folds', () => {
    const r = pdfToolbarLayout({ viewportWidth: 390, present: { share: true, addToSetlist: true, chordChart: true, bandNote: false, listen: true, chartOptions: true } });
    expect([...r.inline]).toEqual(['share', 'metronome']);
    expect(r.overflow[0]).toBe('print');
  });
  it('390 phone PDF upload (no chip, no share): metronome, print, add to setlist inline', () => {
    const r = pdfToolbarLayout({ viewportWidth: 390, present: { share: false, addToSetlist: true, chordChart: false, bandNote: false, listen: true, chartOptions: false } });
    expect([...r.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
  });

  it('iPad portrait (820) with Share: share, metronome, print, add to setlist inline; the rest in ⋯', () => {
    const l = layout(820);
    expect([...l.inline]).toEqual(['share', 'metronome', 'print', 'addToSetlist']);
    expect(l.overflow).toEqual(['listen', 'bandNote', 'chordChart']);
  });

  it('there is no zoom slot', () => {
    expect(PDF_ROW_GEOMETRY).not.toHaveProperty('zoom');
    for (const w of [390, 820, 1440]) {
      const l = layout(w);
      expect([...l.inline, ...l.overflow] as string[]).not.toContain('zoom');
    }
  });

  it('an uploaded PDF (no key chip) gets the chip\'s width back', () => {
    const present = { ...everything, chartOptions: false };
    expect(layout(390, present).inline.size).toBeGreaterThan(layout(390).inline.size);
  });

  it('controls a chart does not have are in neither list', () => {
    const l = layout(1440, { ...everything, share: false, chordChart: false });
    expect(l.inline.has('share') || l.overflow.includes('share')).toBe(false);
    expect(l.inline.has('chordChart') || l.overflow.includes('chordChart')).toBe(false);
  });

  it('the row never needs more than the viewport at any phone or tablet width, at 16px and 20px roots', () => {
    const g = PDF_ROW_GEOMETRY;
    for (const remPx of [16, 20]) {
      const k = remPx / 16;
      const fixed = (g.reserve + g.chartOptions + g.overflowTrigger) * k;
      for (let w = 320; w <= 1440; w += 10) {
        const l = pdfToolbarLayout({ viewportWidth: w, present: everything, remPx });
        const used = fixed + l.inline.size * g.slot * k;
        expect(used, `width ${w} at ${remPx}px`).toBeLessThanOrEqual(Math.max(w, fixed));
      }
    }
  });

  it('a larger root font (Chrome "Large", 20px) moves the fold point: fewer buttons fit at 390', () => {
    const present = { ...everything, share: false, chordChart: false, bandNote: false };
    const at16 = pdfToolbarLayout({ viewportWidth: 390, present, remPx: 16 });
    const at20 = pdfToolbarLayout({ viewportWidth: 390, present, remPx: 20 });
    expect([...at16.inline]).toEqual(['metronome', 'print']);
    // Every slot is 1.25× wider: only the key chip, ⋯ and Close are left.
    expect([...at20.inline]).toEqual([]);
    expect(at20.overflow).toEqual(expect.arrayContaining(['metronome', 'print', 'addToSetlist']));
    // No remPx is the 16px default.
    expect([...pdfToolbarLayout({ viewportWidth: 390, present }).inline]).toEqual([...at16.inline]);
  });

  it('at 20px, 480 folds sooner than at 16px', () => {
    const at16 = layout(480);
    const at20 = pdfToolbarLayout({ viewportWidth: 480, present: everything, remPx: 20 });
    expect(at20.inline.size).toBeLessThan(at16.inline.size);
  });
});

describe('barstockToolbarLayout (#340, #638, #728, #737)', () => {
  // #638: the row's buttons are 56px/28px TOOLBAR_BUTTON/TOOLBAR_ICON
  // targets. #728: zoom, the display group and auto-scroll went with the
  // scroll viewer. The row is fixed (ruled 2026-11-02): Share, Metronome,
  // Print, Add to Setlist inline by width; the note, Sheet music, Listen,
  // Send feedback and Delete are menu-only. #737: the
  // key chip (Chart Options) is a round button in that row, like the PDF
  // pill's, and its slot is reserved at every width. Pinned at 390 (phone),
  // 768 and 1024, per the #638 brief.
  const base: BarstockToolbarInput = {
    viewportWidth: 1024,
    present: { share: false, sheetMusic: false, feedback: true, delete: false, bandNote: false },
    setlistNav: true,
    derived: false,
  };
  const layout = (patch: Partial<BarstockToolbarInput> = {}) => barstockToolbarLayout({ ...base, ...patch });

  it('the key chip slot is the PDF pill\'s chip, plus the row\'s own 8px gap', () => {
    // A minor key with an accidental (B♭m) is the widest chip, 78px; the
    // Barstock row's gap-2 adds 8. The old title badge (48) and its "(was X)"
    // suffix are gone.
    expect(BARSTOCK_ROW_GEOMETRY.chartOptions).toBe(86);
    expect(BARSTOCK_ROW_GEOMETRY).not.toHaveProperty('keyBadge');
    expect(BARSTOCK_ROW_GEOMETRY).not.toHaveProperty('wasSuffix');
  });

  it('phone: the row drops the n/N counter and tightens the chip (#737 final review)', () => {
    // Previous + Next (34 each) + one gap-1 (4) + gap-2 to the title (8) = 80;
    // the chip's px-2 at phone width takes 8 off the widest chip (70 + 8).
    expect(BARSTOCK_ROW_GEOMETRY.setlistNavPhone).toBe(80);
    expect(BARSTOCK_ROW_GEOMETRY.chartOptionsPhone).toBe(78);
  });

  it('phone (390) with setlist paging: the fixed minimum fits, title floor included, at a 16px root', () => {
    const g = BARSTOCK_ROW_GEOMETRY;
    const fixed = g.reserve + g.setlistNavPhone + g.titleMin + g.chartOptionsPhone + g.slot;
    expect(fixed).toBeLessThanOrEqual(390);
  });

  it('BarStock iPad: metronome, print, add to setlist inline; the rest in ⋯ in priority order', () => {
    const r = barstockToolbarLayout({ viewportWidth: 1024, present: { share: false, sheetMusic: true, feedback: true, delete: true, bandNote: true }, setlistNav: true, derived: false });
    expect([...r.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
    expect(r.overflow).toEqual(['listen', 'bandNote', 'sheetMusic', 'feedback', 'delete']);
  });

  it('1024, a plain chart: the three row buttons inline, Listen and feedback in ⋯', () => {
    const l = layout();
    expect([...l.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
    expect(l.overflow).toEqual(['listen', 'feedback']);
  });

  it('820, 768 and 767: the same three inline (no width folds them)', () => {
    for (const w of [820, 768, 767]) {
      expect([...layout({ viewportWidth: w }).inline], `width ${w}`).toEqual(['metronome', 'print', 'addToSetlist']);
    }
  });

  it('900, crowded (share, sheet music, derived, delete): the four row buttons fit, the menu-only ones are in ⋯', () => {
    const l = layout({
      viewportWidth: 900,
      present: { share: true, sheetMusic: true, feedback: true, delete: true, bandNote: false },
      derived: true,
    });
    // 900 − reserve 88 − (nav 156 + title 64 + tag 112) − chip 86 = 394;
    // ⋯ (64) comes off, four 64px slots fit in the 330 left.
    expect([...l.inline]).toEqual(['share', 'metronome', 'print', 'addToSetlist']);
    expect(l.overflow).toEqual(['listen', 'sheetMusic', 'feedback', 'delete']);
  });

  it('phone (390), no setlist paging: Metronome keeps its place beside the chip, the rest fold', () => {
    const l = layout({ viewportWidth: 390, setlistNav: false });
    expect([...l.inline]).toEqual(['metronome']);
    expect(l.overflow).toEqual(['print', 'addToSetlist', 'listen', 'feedback']);
  });

  it('phone (390) with setlist paging: no optional button fits beside the key chip and ⋯', () => {
    const l = layout({ viewportWidth: 390 });
    expect([...l.inline]).toEqual([]);
    expect(l.overflow[0]).toBe('metronome');
  });

  // #742: the Setlist note control is menu-only now (the row is fixed), so ⋯
  // exists for it and for Listen even when the three row buttons fit.
  it('#742: a setlist note lives in ⋯, ahead of Listen, on a row that fits the rest', () => {
    const l = layout({ present: { ...base.present, bandNote: true } });
    expect([...l.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
    expect(l.overflow).toEqual(['listen', 'bandNote', 'feedback']);
  });

  it('#742: with no setlist item there is no note control to place', () => {
    expect([...layout().inline, ...layout().overflow]).not.toContain('bandNote');
  });

  it('the chip never folds: there is no chart-options item to put in ⋯', () => {
    for (const w of [320, 390, 640, 820, 1192, 1440]) {
      const l = layout({ viewportWidth: w, present: { share: true, sheetMusic: true, feedback: true, delete: true, bandNote: false } });
      expect([...l.inline, ...l.overflow]).not.toContain('chartOptions');
    }
  });

  it('the Auto-converted tag only costs width above phone size', () => {
    const plain = layout({ viewportWidth: 390, setlistNav: false });
    const tagged = layout({ viewportWidth: 390, setlistNav: false, derived: true });
    expect([...tagged.inline]).toEqual([...plain.inline]);
  });

  it('a 20px root font folds more of the row at the same width — even Metronome no longer fits', () => {
    const at16 = layout({ viewportWidth: 390, setlistNav: false });
    const at20 = layout({ viewportWidth: 390, setlistNav: false, remPx: 20 });
    expect(at20.inline.size).toBeLessThan(at16.inline.size);
    expect(at20.inline.has('metronome')).toBe(false);
  });

  it('the row never needs more than the viewport, at 16px and 20px roots', () => {
    const g = BARSTOCK_ROW_GEOMETRY;
    for (const remPx of [16, 20]) {
      const k = remPx / 16;
      // Below the row's worst-case fixed minimum (title + key chip + Close +
      // setlist nav + a folded ⋯, scaled by the root font) the row cannot fit
      // regardless of button size; start each root's sweep at that floor.
      const worstCaseFloor = (g.reserve + g.setlistNavPhone + g.titleMin + g.chartOptionsPhone + g.slot) * k;
      for (let w = Math.max(390, Math.ceil(worstCaseFloor)); w <= 1440; w += 10) {
        const input = { ...base, viewportWidth: w, remPx, present: { share: true, sheetMusic: true, feedback: true, delete: true, bandNote: false } };
        const l = barstockToolbarLayout(input);
        const phone = w <= 639;
        const left = (phone ? g.setlistNavPhone : g.setlistNav) + g.titleMin;
        const chip = phone ? g.chartOptionsPhone : g.chartOptions;
        const fixed = (g.reserve + left + chip + (l.overflow.length ? g.slot : 0)) * k;
        const used = fixed + l.inline.size * g.slot * k;
        expect(fixed, `fixed minimum ${fixed} at width ${w}, ${remPx}px root`).toBeLessThanOrEqual(w);
        expect(used, `width ${w} at ${remPx}px`).toBeLessThanOrEqual(w);
      }
    }
  });
});

// #825: Return to a minimized Groove Sync session joins both rows as the
// highest-priority control, in the Groove Sync slot right before Share. It
// folds into ⋯ like any other control, never while Share is still inline.
describe('returnToSession in the viewer rows (#825)', () => {
  const pdfPresent: PdfToolbarInput['present'] = {
    share: true, addToSetlist: true, chordChart: true, bandNote: true, listen: true, chartOptions: true,
  };
  const barPresent: BarstockToolbarInput['present'] = { share: true, sheetMusic: true, feedback: true, delete: true, bandNote: false };

  it('is absent unless present (not following, or the follower view is up)', () => {
    const pdf = pdfToolbarLayout({ viewportWidth: 1440, present: pdfPresent });
    expect([...pdf.inline, ...pdf.overflow]).not.toContain('returnToSession');
    const bar = barstockToolbarLayout({ viewportWidth: 1440, present: barPresent, setlistNav: false, derived: false });
    expect([...bar.inline, ...bar.overflow]).not.toContain('returnToSession');
  });

  it('PDF: first in priority, so it is inline at every width where Share is', () => {
    for (let w = 320; w <= 1440; w += 10) {
      const l = pdfToolbarLayout({ viewportWidth: w, present: { ...pdfPresent, returnToSession: true } });
      if (l.inline.has('share')) expect(l.inline.has('returnToSession'), `width ${w}`).toBe(true);
      expect(l.inline.has('returnToSession') || l.overflow.includes('returnToSession'), `width ${w}`).toBe(true);
    }
    // iPad portrait: both in the row, Return ahead of Share.
    const ipad = pdfToolbarLayout({ viewportWidth: 820, present: { ...pdfPresent, returnToSession: true } });
    expect([...ipad.inline].slice(0, 2)).toEqual(['returnToSession', 'share']);
  });

  it('Barstock: first in priority, so it is inline at every width where Share is', () => {
    for (const setlistNav of [false, true]) {
      for (let w = 390; w <= 1440; w += 10) {
        const l = barstockToolbarLayout({ viewportWidth: w, present: { ...barPresent, returnToSession: true }, setlistNav, derived: false });
        if (l.inline.has('share')) expect(l.inline.has('returnToSession'), `width ${w}`).toBe(true);
        expect(l.inline.has('returnToSession') || l.overflow.includes('returnToSession'), `width ${w}`).toBe(true);
      }
    }
  });

  it('phone (390): Return takes the one free slot Metronome had; with setlist paging it folds into ⋯ ahead of Share', () => {
    const base = { present: { share: true, sheetMusic: false, feedback: true, delete: false, bandNote: false, returnToSession: true }, derived: false };
    const plain = barstockToolbarLayout({ ...base, viewportWidth: 390, setlistNav: false });
    expect([...plain.inline]).toEqual(['returnToSession']);
    expect(plain.overflow[0]).toBe('share');
    const paged = barstockToolbarLayout({ ...base, viewportWidth: 390, setlistNav: true });
    expect([...paged.inline]).toEqual([]);
    expect(paged.overflow.slice(0, 2)).toEqual(['returnToSession', 'share']);
  });

  it('the rows never need more than the viewport with Return present, at 16px and 20px roots', () => {
    const pg = PDF_ROW_GEOMETRY;
    const bg = BARSTOCK_ROW_GEOMETRY;
    for (const remPx of [16, 20]) {
      const k = remPx / 16;
      const pdfFixed = (pg.reserve + pg.chartOptions + pg.overflowTrigger) * k;
      for (let w = 320; w <= 1440; w += 10) {
        const l = pdfToolbarLayout({ viewportWidth: w, present: { ...pdfPresent, returnToSession: true }, remPx });
        const used = pdfFixed + l.inline.size * pg.slot * k;
        expect(used, `pdf width ${w} at ${remPx}px`).toBeLessThanOrEqual(Math.max(w, pdfFixed));
      }
      const floor = (bg.reserve + bg.setlistNavPhone + bg.titleMin + bg.chartOptionsPhone + bg.slot) * k;
      for (let w = Math.max(390, Math.ceil(floor)); w <= 1440; w += 10) {
        const l = barstockToolbarLayout({ viewportWidth: w, remPx, present: { ...barPresent, returnToSession: true }, setlistNav: true, derived: false });
        const phone = w <= 639;
        const fixed = (bg.reserve + (phone ? bg.setlistNavPhone : bg.setlistNav) + bg.titleMin
          + (phone ? bg.chartOptionsPhone : bg.chartOptions) + (l.overflow.length ? bg.slot : 0)) * k;
        expect(fixed + l.inline.size * bg.slot * k, `barstock width ${w} at ${remPx}px`).toBeLessThanOrEqual(w);
      }
    }
  });
});

// Chart import Phase 3: Versions is a ⋯ row in both viewers, present only when
// the open chart's song has two or more versions (App decides).
describe('versions in the viewer rows (chart import Phase 3)', () => {
  const pdfPresent: PdfToolbarInput['present'] = {
    share: true, addToSetlist: true, chordChart: true, bandNote: true, listen: true, chartOptions: true,
  };
  const barPresent: BarstockToolbarInput['present'] = { share: true, sheetMusic: true, feedback: true, delete: true, bandNote: false };

  for (const w of [390, 1440]) {
    it(`PDF at ${w}: in ⋯ right after Chord chart, never in the row`, () => {
      const l = pdfToolbarLayout({ viewportWidth: w, present: { ...pdfPresent, versions: true } });
      expect(l.inline.has('versions')).toBe(false);
      expect(l.overflow).toContain('versions');
      expect(l.overflow[l.overflow.indexOf('chordChart') + 1]).toBe('versions');
    });

    it(`BarStock at ${w}: in ⋯ after Sheet music and before feedback, never in the row`, () => {
      const l = barstockToolbarLayout({ viewportWidth: w, present: { ...barPresent, versions: true }, setlistNav: false, derived: false });
      expect(l.inline.has('versions')).toBe(false);
      expect(l.overflow).toContain('versions');
      expect(l.overflow.indexOf('versions')).toBe(l.overflow.indexOf('sheetMusic') + 1);
      expect(l.overflow.indexOf('feedback')).toBe(l.overflow.indexOf('versions') + 1);
    });

    it(`absent at ${w} when not present`, () => {
      const pdf = pdfToolbarLayout({ viewportWidth: w, present: pdfPresent });
      expect([...pdf.inline, ...pdf.overflow]).not.toContain('versions');
      const bar = barstockToolbarLayout({ viewportWidth: w, present: barPresent, setlistNav: false, derived: false });
      expect([...bar.inline, ...bar.overflow]).not.toContain('versions');
    });
  }
});

describe('shared viewer toolbar: layout, menu order, Close', () => {
  const ROW_ITEMS: ViewerToolbarItem[] = ['returnToSession', 'share', 'metronome', 'print', 'addToSetlist'];
  const MENU_ONLY: ViewerToolbarItem[] = ['listen', 'shareLink', 'bandNote', 'chordChart', 'sheetMusic', 'versions'];
  const allPresent: ViewerChromeInput['present'] = Object.fromEntries(
    VIEWER_ITEM_PRIORITY.map(i => [i, true]),
  ) as ViewerChromeInput['present'];
  const rowOnly: ViewerChromeInput['present'] = Object.fromEntries(ROW_ITEMS.map(i => [i, true]));

  const layout = (over: Partial<ViewerChromeInput>) =>
    viewerChromeLayout({ chartWidth: 1366, keyChip: true, inSetlist: false, present: allPresent, ...over });

  it('priority order and which items are menu-only', () => {
    expect(VIEWER_ITEM_PRIORITY).toEqual([
      'returnToSession', 'share', 'metronome', 'print', 'addToSetlist',
      'listen', 'shareLink', 'bandNote', 'chordChart', 'sheetMusic', 'versions',
    ]);
    for (const i of ROW_ITEMS) expect(isMenuOnlyViewerItem(i)).toBe(false);
    for (const i of MENU_ONLY) expect(isMenuOnlyViewerItem(i)).toBe(true);
  });

  it('the geometry is the PDF pill\'s, plus the count label', () => {
    expect(VIEWER_PILL_GEOMETRY).toEqual({ ...PDF_ROW_GEOMETRY, count: 56 });
  });

  it('metronome and print are present whatever `present` says', () => {
    const l = layout({ chartWidth: 820, present: {} });
    expect([...l.inline]).toEqual(['metronome', 'print']);
    expect(l.overflow).toEqual([]);
  });

  describe('at 390 px, a 16 px root, with the key chip', () => {
    it('fits the same buttons in and out of a setlist', () => {
      const out = layout({ chartWidth: 390, present: rowOnly, inSetlist: false });
      const inn = layout({ chartWidth: 390, present: rowOnly, inSetlist: true });
      expect([...inn.inline]).toEqual([...out.inline]);
      expect([...out.inline]).toEqual(['returnToSession', 'share']);
      expect(inn.overflow).toEqual(['metronome', 'print', 'addToSetlist']);
      expect(inn.count).toBe(false);
      expect(out.count).toBe(false);
    });

    it('a 20 px root fits fewer buttons than a 16 px root', () => {
      const at16 = layout({ chartWidth: 390, present: rowOnly, remPx: 16 });
      const at20 = layout({ chartWidth: 390, present: rowOnly, remPx: 20 });
      expect(at20.inline.size).toBeLessThan(at16.inline.size);
    });
  });

  it('820 and 1366 fit all five row items, in and out of a setlist', () => {
    for (const chartWidth of [820, 1366]) {
      for (const inSetlist of [false, true]) {
        const l = layout({ chartWidth, inSetlist, present: rowOnly });
        expect([...l.inline]).toEqual(ROW_ITEMS);
        expect(l.overflow).toEqual([]);
      }
    }
  });

  it('count is on only in a setlist wider than a phone', () => {
    expect(layout({ chartWidth: 390, inSetlist: true }).count).toBe(false);
    expect(layout({ chartWidth: 600, inSetlist: true }).count).toBe(false);
    expect(layout({ chartWidth: 820, inSetlist: true }).count).toBe(true);
    expect(layout({ chartWidth: 820, inSetlist: false }).count).toBe(false);
  });

  it('docked: a 600 px chart from a 1000 px window fits all five and shows no count', () => {
    const l = layout({ chartWidth: 600, inSetlist: true, present: rowOnly });
    expect([...l.inline]).toEqual(ROW_ITEMS);
    expect(l.count).toBe(false);
  });

  it('menu-only items are always in the overflow, never inline; absent items are in neither', () => {
    for (const chartWidth of [390, 600, 820, 1366]) {
      const l = layout({ chartWidth });
      for (const i of MENU_ONLY) {
        expect(l.inline.has(i)).toBe(false);
        expect(l.overflow).toContain(i);
      }
      const some = layout({ chartWidth, present: { ...rowOnly, listen: true, versions: true } });
      expect([...some.inline, ...some.overflow]).not.toContain('bandNote');
      expect([...some.inline, ...some.overflow]).not.toContain('chordChart');
    }
  });

  it('the overflow is in priority order, row items that did not fit first', () => {
    const l = layout({ chartWidth: 390 });
    expect(l.overflow).toEqual(VIEWER_ITEM_PRIORITY.filter(i => !l.inline.has(i)));
    expect(l.overflow.slice(0, 3)).toEqual(['metronome', 'print', 'addToSetlist']);
  });

  it('the widths add up: slots, reserve, chip, count and ⋯ never exceed the chart width', () => {
    const g = VIEWER_PILL_GEOMETRY;
    for (const chartWidth of [390, 600, 820, 1366]) {
      for (const remPx of [16, 20]) {
        for (const inSetlist of [false, true]) {
          for (const keyChip of [false, true]) {
            const l = layout({ chartWidth, remPx, inSetlist, keyChip, present: allPresent });
            const k = remPx / 16;
            const used = (l.inline.size * g.slot + g.reserve + (keyChip ? g.chartOptions : 0)
              + (l.count ? g.count : 0) + g.overflowTrigger) * k;
            expect(used, `${chartWidth}px ${remPx}px root setlist=${inSetlist} chip=${keyChip}`)
              .toBeLessThanOrEqual(chartWidth);
          }
        }
      }
    }
  });

  describe('menuRows', () => {
    const everything = {
      overflow: ['listen', 'versions'] as ViewerToolbarItem[],
      inSetlist: true, fullscreen: true, download: true, editDetails: true, feedback: true, delete: true,
    };

    it('the full order with everything on', () => {
      expect(menuRows(everything)).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'fullscreen', 'download', 'editDetails', 'feedback', 'divider',
        'delete',
      ]);
    });

    it('BarStock\'s shape: no fullscreen, download or edit details', () => {
      expect(menuRows({ ...everything, fullscreen: false, download: false, editDetails: false })).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'feedback', 'divider',
        'delete',
      ]);
    });

    it('no leading divider outside a setlist', () => {
      expect(menuRows({ ...everything, inSetlist: false })[0]).toBe('listen');
    });

    it('no trailing divider when delete is off', () => {
      const rows = menuRows({ ...everything, delete: false });
      expect(rows[rows.length - 1]).toBe('feedback');
    });

    it('no doubled divider when the overflow is empty', () => {
      expect(menuRows({ ...everything, overflow: [] })).toEqual([
        'prevSong', 'nextSong', 'divider',
        'fullscreen', 'download', 'editDetails', 'feedback', 'divider',
        'delete',
      ]);
    });

    it('a follower (no feedback, no delete) ends on the overflow group', () => {
      expect(menuRows({
        overflow: ['listen'], inSetlist: true, fullscreen: false, download: false, editDetails: false,
        feedback: false, delete: false,
      })).toEqual(['prevSong', 'nextSong', 'divider', 'listen']);
    });

    it('never a leading, trailing or doubled divider, whatever is on', () => {
      for (let mask = 0; mask < 128; mask++) {
        const rows = menuRows({
          overflow: mask & 1 ? ['listen'] : [],
          inSetlist: !!(mask & 2), fullscreen: !!(mask & 4), download: !!(mask & 8),
          editDetails: !!(mask & 16), feedback: !!(mask & 32), delete: !!(mask & 64),
        });
        expect(rows[0]).not.toBe('divider');
        expect(rows[rows.length - 1]).not.toBe('divider');
        rows.forEach((r, i) => { if (r === 'divider') expect(rows[i + 1]).not.toBe('divider'); });
      }
    });

    it('nothing on gives an empty menu', () => {
      expect(menuRows({
        overflow: [], inSetlist: false, fullscreen: false, download: false, editDetails: false,
        feedback: false, delete: false,
      })).toEqual([]);
    });
  });

  describe('closeTapAction', () => {
    it('the three results', () => {
      expect(closeTapAction({ metronomeOverlay: true, chartOptions: false })).toBe('dismiss-metronome');
      expect(closeTapAction({ metronomeOverlay: false, chartOptions: true })).toBe('dismiss-chart-options');
      expect(closeTapAction({ metronomeOverlay: false, chartOptions: false })).toBe('close');
    });

    it('the metronome overlay wins when both are open', () => {
      expect(closeTapAction({ metronomeOverlay: true, chartOptions: true })).toBe('dismiss-metronome');
    });
  });
});
