import { describe, it, expect } from 'vitest';
import { VIEWER_BELOW_PILL_TOP_REM } from '@/components/joinBadgeLogic';
import {
  fitToolbarRow,
  pdfToolbarLayout,
  viewerChromeLayout,
  menuRows,
  closeTapAction,
  isMenuOnlyViewerItem,
  PDF_ROW_GEOMETRY,
  VIEWER_PILL_GEOMETRY,
  VIEWER_ITEM_PRIORITY,
  VIEWER_NOTE_BADGE_PLACE,
  viewerNoteBadgePlace,
  type PdfToolbarInput,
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

// #825: Return to a minimized Groove Sync session joins both rows as the
// highest-priority control, in the Groove Sync slot right before Share. It
// folds into ⋯ like any other control, never while Share is still inline.
describe('returnToSession in the viewer rows (#825)', () => {
  const pdfPresent: PdfToolbarInput['present'] = {
    share: true, addToSetlist: true, chordChart: true, bandNote: true, listen: true, chartOptions: true,
  };
  const sharedPresent: ViewerChromeInput['present'] = { share: true, addToSetlist: true, listen: true, sheetMusic: true };

  it('is absent unless present (not following, or the follower view is up)', () => {
    const pdf = pdfToolbarLayout({ viewportWidth: 1440, present: pdfPresent });
    expect([...pdf.inline, ...pdf.overflow]).not.toContain('returnToSession');
    const shared = viewerChromeLayout({ chartWidth: 1440, keyChip: true, inSetlist: false, present: sharedPresent });
    expect([...shared.inline, ...shared.overflow]).not.toContain('returnToSession');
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

  it('shared pill: first in priority, so it is inline at every width where Share is, in and out of a setlist', () => {
    for (const inSetlist of [false, true]) {
      for (const remPx of [16, 20]) {
        for (let w = 320; w <= 1440; w += 10) {
          const l = viewerChromeLayout({ chartWidth: w, remPx, keyChip: true, inSetlist, present: { ...sharedPresent, returnToSession: true } });
          if (l.inline.has('share')) expect(l.inline.has('returnToSession'), `width ${w}`).toBe(true);
          expect(l.inline.has('returnToSession') || l.overflow.includes('returnToSession'), `width ${w}`).toBe(true);
        }
      }
    }
  });

  it('shared pill at 390 and a 20px root: Return folds into ⋯ ahead of Share', () => {
    const l = viewerChromeLayout({ chartWidth: 390, remPx: 20, keyChip: true, inSetlist: true, present: { ...sharedPresent, returnToSession: true } });
    expect([...l.inline]).toEqual([]);
    expect(l.overflow.slice(0, 2)).toEqual(['returnToSession', 'share']);
  });

  it('the PDF row never needs more than the viewport with Return present, at 16px and 20px roots', () => {
    const pg = PDF_ROW_GEOMETRY;
    for (const remPx of [16, 20]) {
      const k = remPx / 16;
      const pdfFixed = (pg.reserve + pg.chartOptions + pg.overflowTrigger) * k;
      for (let w = 320; w <= 1440; w += 10) {
        const l = pdfToolbarLayout({ viewportWidth: w, present: { ...pdfPresent, returnToSession: true }, remPx });
        const used = pdfFixed + l.inline.size * pg.slot * k;
        expect(used, `pdf width ${w} at ${remPx}px`).toBeLessThanOrEqual(Math.max(w, pdfFixed));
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
  const sharedPresent: ViewerChromeInput['present'] = { share: true, addToSetlist: true, listen: true, sheetMusic: true };

  for (const w of [390, 1440]) {
    it(`PDF at ${w}: in ⋯ right after Chord chart, never in the row`, () => {
      const l = pdfToolbarLayout({ viewportWidth: w, present: { ...pdfPresent, versions: true } });
      expect(l.inline.has('versions')).toBe(false);
      expect(l.overflow).toContain('versions');
      expect(l.overflow[l.overflow.indexOf('chordChart') + 1]).toBe('versions');
    });

    it(`shared pill at ${w}: in ⋯ right after Sheet music, last, never in the row`, () => {
      const l = viewerChromeLayout({ chartWidth: w, keyChip: true, inSetlist: false, present: { ...sharedPresent, versions: true } });
      expect(l.inline.has('versions')).toBe(false);
      expect(l.overflow.indexOf('versions')).toBe(l.overflow.indexOf('sheetMusic') + 1);
      expect(l.overflow[l.overflow.length - 1]).toBe('versions');
    });

    it(`absent at ${w} when not present`, () => {
      const pdf = pdfToolbarLayout({ viewportWidth: w, present: pdfPresent });
      expect([...pdf.inline, ...pdf.overflow]).not.toContain('versions');
      const shared = viewerChromeLayout({ chartWidth: w, keyChip: true, inSetlist: false, present: sharedPresent });
      expect([...shared.inline, ...shared.overflow]).not.toContain('versions');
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

  it('the geometry is the PDF pill\'s, plus the count on its own surface', () => {
    // "12/12" measured 82px wide in headless Edge at a 16px root (19px bold
    // type, px-3, a 2px border), plus the toolbar's 10px gap.
    expect(VIEWER_PILL_GEOMETRY).toEqual({ ...PDF_ROW_GEOMETRY, count: 82 + 10 });
  });

  it('a 640 px chart in a setlist folds the fifth row item to make room for the count', () => {
    const l = layout({ chartWidth: 640, inSetlist: true, present: rowOnly });
    expect(l.count).toBe(true);
    expect([...l.inline]).toEqual(ROW_ITEMS.slice(0, 4));
    expect(l.overflow).toEqual(['addToSetlist']);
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

  it('count turns on at a 640 px chart, the sm breakpoint, and is off at 639', () => {
    expect(layout({ chartWidth: 639, inSetlist: true }).count).toBe(false);
    expect(layout({ chartWidth: 640, inSetlist: true }).count).toBe(true);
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

describe('viewerNoteBadgePlace: the song note badge below the pill on a phone', () => {
  const BELOW_PILL = { left: '1rem', top: 'calc(env(safe-area-inset-top, 0px) + 6.25rem)' };

  it('the collapsed badge stays at the top left at every width', () => {
    for (const viewportWidth of [320, 390, 639, 640, 820, 1366]) {
      expect(viewerNoteBadgePlace({ viewportWidth, open: false })).toEqual(VIEWER_NOTE_BADGE_PLACE);
    }
  });

  it('under 640 px an open note (its text showing) goes to the join badge\'s slot, 100 px below the safe area', () => {
    expect(VIEWER_BELOW_PILL_TOP_REM * 16).toBe(100);
    for (const viewportWidth of [320, 390, 639]) {
      expect(viewerNoteBadgePlace({ viewportWidth, open: true })).toEqual(BELOW_PILL);
    }
  });

  it('from 640 px up an open note stays where it was', () => {
    for (const viewportWidth of [640, 820, 1366]) {
      expect(viewerNoteBadgePlace({ viewportWidth, open: true })).toEqual(VIEWER_NOTE_BADGE_PLACE);
    }
  });
});
