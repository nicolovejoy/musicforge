import { describe, it, expect } from 'vitest';
import {
  fitToolbarRow,
  viewerChromeLayout,
  menuRows,
  closeTapAction,
  isMenuOnlyViewerItem,
  showsSongPosition,
  VIEWER_PILL_GEOMETRY,
  VIEWER_ITEM_PRIORITY,
  VIEWER_TOOLBAR_LAYERS,
  CHART_OPTIONS_MODAL_LAYER,
  type ViewerChromeInput,
  type ViewerToolbarItem,
} from './viewerToolbarLogic';

// The count and the Previous song / Next song rows are a setlist's: paging
// the catalog carries a nav too, with no `setlistId`.
describe('showsSongPosition', () => {
  const paging = { currentIndex: 411, totalSongs: 842, onPrevSong: () => {}, onNextSong: () => {} };

  it('a chart opened from a setlist shows the position', () => {
    expect(showsSongPosition({ ...paging, setlistId: 's1', itemId: 'i1' })).toBe(true);
  });

  it('a setlist whose id is the empty string still counts as a setlist', () => {
    expect(showsSongPosition({ ...paging, setlistId: '' })).toBe(true);
  });

  it('paging the catalog (no setlistId) does not', () => {
    expect(showsSongPosition(paging)).toBe(false);
    expect(showsSongPosition({ ...paging, setlistId: undefined })).toBe(false);
  });

  it('nothing paged does not', () => {
    expect(showsSongPosition(null)).toBe(false);
    expect(showsSongPosition(undefined)).toBe(false);
  });
});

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

// #825: Return to a minimized Groove Sync session joins both rows as the
// highest-priority control, in the Groove Sync slot right before Share. It
// folds into ⋯ like any other control, never while Share is still inline.
describe('returnToSession in the viewer rows (#825)', () => {
  const sharedPresent: ViewerChromeInput['present'] = { share: true, addToSetlist: true, listen: true, sheetMusic: true };

  it('is absent unless present (not following, or the follower view is up)', () => {
    const shared = viewerChromeLayout({ chartWidth: 1440, keyChip: true, inSetlist: false, present: sharedPresent });
    expect([...shared.inline, ...shared.overflow]).not.toContain('returnToSession');
  });

  it('first in priority, so it is inline at every width where Share is, in and out of a setlist', () => {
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

  it('at 390 and a 20px root: Return folds into ⋯ ahead of Share', () => {
    const l = viewerChromeLayout({ chartWidth: 390, remPx: 20, keyChip: true, inSetlist: true, present: { ...sharedPresent, returnToSession: true } });
    expect([...l.inline]).toEqual([]);
    expect(l.overflow.slice(0, 2)).toEqual(['returnToSession', 'share']);
  });

  it('iPad portrait (820) with the full chip: Return leads, then Share, in the row', () => {
    const l = viewerChromeLayout({ chartWidth: 820, keyChip: true, inSetlist: false, present: { ...sharedPresent, returnToSession: true, bandNote: true, chordChart: true } });
    expect([...l.inline].slice(0, 2)).toEqual(['returnToSession', 'share']);
  });
});

// Chart import Phase 3: Versions is a ⋯ row in both viewers, present only when
// the open chart's song has two or more versions (App decides).
describe('versions in the viewer rows (chart import Phase 3)', () => {
  const sharedPresent: ViewerChromeInput['present'] = { share: true, addToSetlist: true, listen: true, sheetMusic: true };

  for (const w of [390, 1440]) {
    it(`a chart with no sheet music, at ${w}: in ⋯ right after Chord chart, never in the row`, () => {
      const l = viewerChromeLayout({
        chartWidth: w, keyChip: true, inSetlist: false,
        present: { share: true, addToSetlist: true, chordChart: true, bandNote: true, listen: true, versions: true },
      });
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

  it('the geometry: slot, key chip, reserve, ⋯, and the count on its own surface', () => {
    // reserve: right-5 (20), a 16px gutter, Close (56) and its 10px gap, the
    // pill's padding and border (12). "12/12" measured 82px wide in headless
    // Edge at a 16px root (19px bold type, px-3, a 2px border), plus the
    // toolbar's 10px gap. There is no zoom slot.
    expect(VIEWER_PILL_GEOMETRY).toEqual({ slot: 62, chartOptions: 86, reserve: 114, overflowTrigger: 56, count: 92 });
    expect(VIEWER_PILL_GEOMETRY).not.toHaveProperty('zoom');
  });

  it('no zoom is ever in the row or ⋯', () => {
    for (const chartWidth of [390, 820, 1440]) {
      const l = layout({ chartWidth });
      expect([...l.inline, ...l.overflow] as string[]).not.toContain('zoom');
    }
  });

  describe('which controls a chart has, and the width its key chip takes', () => {
    const catalog: ViewerChromeInput['present'] = { share: true, addToSetlist: true, chordChart: true, bandNote: true, listen: true };

    it('iPad (1024), no Share: metronome, print, add to setlist inline; listen, note, chord chart in ⋯', () => {
      const l = layout({ chartWidth: 1024, present: { addToSetlist: true, chordChart: true, bandNote: true, listen: true } });
      expect([...l.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
      expect(l.overflow).toEqual(['listen', 'bandNote', 'chordChart']);
    });

    it('390 phone with Share: share and metronome inline, print folds', () => {
      const l = layout({ chartWidth: 390, present: { share: true, addToSetlist: true, chordChart: true, listen: true } });
      expect([...l.inline]).toEqual(['share', 'metronome']);
      expect(l.overflow[0]).toBe('print');
    });

    it('390 phone, an uploaded PDF (no chip, no Share): metronome, print, add to setlist inline', () => {
      const l = layout({ chartWidth: 390, keyChip: false, present: { addToSetlist: true, listen: true } });
      expect([...l.inline]).toEqual(['metronome', 'print', 'addToSetlist']);
    });

    it('iPad portrait (820) with Share: share, metronome, print, add to setlist inline; the rest in ⋯', () => {
      const l = layout({ chartWidth: 820, present: catalog });
      expect([...l.inline]).toEqual(['share', 'metronome', 'print', 'addToSetlist']);
      expect(l.overflow).toEqual(['listen', 'bandNote', 'chordChart']);
    });

    it('a chart with no key chip gets the chip\'s width back', () => {
      expect(layout({ chartWidth: 390, keyChip: false, present: catalog }).inline.size)
        .toBeGreaterThan(layout({ chartWidth: 390, present: catalog }).inline.size);
    });

    it('controls a chart does not have are in neither list', () => {
      const l = layout({ chartWidth: 1440, present: { ...catalog, share: false, chordChart: false } });
      expect(l.inline.has('share') || l.overflow.includes('share')).toBe(false);
      expect(l.inline.has('chordChart') || l.overflow.includes('chordChart')).toBe(false);
    });

    it('a larger root font (Chrome "Large", 20px) moves the fold point: fewer buttons fit at 390', () => {
      const present: ViewerChromeInput['present'] = { addToSetlist: true, listen: true };
      const at16 = layout({ chartWidth: 390, present, remPx: 16 });
      const at20 = layout({ chartWidth: 390, present, remPx: 20 });
      expect([...at16.inline]).toEqual(['metronome', 'print']);
      // Every slot is 1.25x wider: only the key chip, ⋯ and Close are left.
      expect([...at20.inline]).toEqual([]);
      expect(at20.overflow).toEqual(expect.arrayContaining(['metronome', 'print', 'addToSetlist']));
      // No remPx is the 16px default.
      expect([...layout({ chartWidth: 390, present }).inline]).toEqual([...at16.inline]);
    });

    it('at 20px, 480 folds sooner than at 16px', () => {
      expect(layout({ chartWidth: 480, present: catalog, remPx: 20 }).inline.size)
        .toBeLessThan(layout({ chartWidth: 480, present: catalog }).inline.size);
    });
  });

  describe('with a metronome session live, the tempo takes one more slot beside the Metronome icon', () => {
    const G = VIEWER_PILL_GEOMETRY;
    /** The pill's width in px at a 16px root, built from the geometry and the layout alone. */
    const pillPx = (l: ReturnType<typeof layout>) =>
      (l.inline.size + (l.inline.has('metronome') ? 1 : 0)) * G.slot + G.overflowTrigger;
    const room = (chartWidth: number, l: ReturnType<typeof layout>) =>
      chartWidth - (G.reserve + G.chartOptions + (l.count ? G.count : 0));

    for (const chartWidth of [390, 768, 820]) {
      for (const inSetlist of [false, true]) {
        it(`${chartWidth} px with every item present${inSetlist ? ', in a setlist' : ''}: the pill never overflows`, () => {
          const l = layout({ chartWidth, inSetlist, metronomeTempo: true });
          expect(pillPx(l)).toBeLessThanOrEqual(room(chartWidth, l));
        });
      }
    }

    it('820 px, every row item: the tempo fits, the pill still holds all five', () => {
      const l = layout({ chartWidth: 820, present: rowOnly, metronomeTempo: true });
      expect([...l.inline]).toEqual(ROW_ITEMS);
      expect(l.overflow).toEqual([]);
    });

    it('390 px with Share: Metronome (icon and tempo) folds into ⋯ rather than overflow the pill', () => {
      const l = layout({ chartWidth: 390, present: { share: true, addToSetlist: true, chordChart: true, listen: true }, metronomeTempo: true });
      expect([...l.inline]).toEqual(['share']);
      expect(l.overflow.slice(0, 3)).toEqual(['metronome', 'print', 'addToSetlist']);
      // Without a session the same chart keeps Metronome in the row.
      const idle = layout({ chartWidth: 390, present: { share: true, addToSetlist: true, chordChart: true, listen: true } });
      expect([...idle.inline]).toEqual(['share', 'metronome']);
    });

    it('540 px with Share: the tempo costs Add to Setlist its place in the row', () => {
      const present: ViewerChromeInput['present'] = { share: true, addToSetlist: true, listen: true };
      expect([...layout({ chartWidth: 540, present }).inline]).toEqual(['share', 'metronome', 'print', 'addToSetlist']);
      const live = layout({ chartWidth: 540, present, metronomeTempo: true });
      expect([...live.inline]).toEqual(['share', 'metronome', 'print']);
      expect(live.overflow[0]).toBe('addToSetlist');
    });

    it('no session, no change at any width', () => {
      for (let w = 320; w <= 1440; w += 10) {
        const a = layout({ chartWidth: w });
        const b = layout({ chartWidth: w, metronomeTempo: false });
        expect([...b.inline]).toEqual([...a.inline]);
        expect(b.overflow).toEqual(a.overflow);
      }
    });

    it('a 20px root scales the extra slot too', () => {
      for (let w = 320; w <= 1440; w += 10) {
        const l = layout({ chartWidth: w, remPx: 20, metronomeTempo: true });
        const px = (l.inline.size + (l.inline.has('metronome') ? 1 : 0)) * G.slot * 1.25 + G.overflowTrigger * 1.25;
        expect(px, `width ${w}`).toBeLessThanOrEqual(w - (G.reserve + G.chartOptions + (l.count ? G.count : 0)) * 1.25);
      }
    });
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

  it('the row never needs more than the width at any phone or tablet width, at 16px and 20px roots', () => {
    const g = VIEWER_PILL_GEOMETRY;
    for (const remPx of [16, 20]) {
      const k = remPx / 16;
      for (const inSetlist of [false, true]) {
        for (const keyChip of [false, true]) {
          for (let w = 320; w <= 1440; w += 10) {
            const l = layout({ chartWidth: w, remPx, inSetlist, keyChip, present: allPresent });
            const fixed = (g.reserve + (keyChip ? g.chartOptions : 0) + (l.count ? g.count : 0) + g.overflowTrigger) * k;
            const used = fixed + l.inline.size * g.slot * k;
            expect(used, `${w}px ${remPx}px root setlist=${inSetlist} chip=${keyChip}`).toBeLessThanOrEqual(Math.max(w, fixed));
          }
        }
      }
    }
  });

  describe('menuRows', () => {
    const everything = {
      overflow: ['listen', 'versions'] as ViewerToolbarItem[],
      inSetlist: true, fullscreen: true, download: true, editDetails: true, editSongs: true, feedback: true, delete: true,
    };

    it('the full order with everything on', () => {
      expect(menuRows(everything)).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'fullscreen', 'download', 'editDetails', 'editSongs', 'feedback', 'divider',
        'delete',
      ]);
    });

    it('BarStock\'s shape: Fullscreen, no download, edit details or edit songs', () => {
      expect(menuRows({ ...everything, download: false, editDetails: false, editSongs: false })).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'fullscreen', 'feedback', 'divider',
        'delete',
      ]);
    });

    it('a browser with no element fullscreen: no Fullscreen row', () => {
      expect(menuRows({ ...everything, fullscreen: false, download: false, editDetails: false, editSongs: false })).toEqual([
        'prevSong', 'nextSong', 'divider',
        'listen', 'versions', 'divider',
        'feedback', 'divider',
        'delete',
      ]);
    });

    it('Edit songs sits directly after Edit details and before Send feedback', () => {
      const rows = menuRows(everything);
      expect(rows.indexOf('editSongs')).toBe(rows.indexOf('editDetails') + 1);
      expect(rows.indexOf('feedback')).toBe(rows.indexOf('editSongs') + 1);
    });

    it('Remove this PDF sits directly after Edit songs and before Send feedback, and is off unless asked for', () => {
      expect(menuRows(everything)).not.toContain('removeBook');
      const rows = menuRows({ ...everything, removeBook: true });
      expect(rows.indexOf('removeBook')).toBe(rows.indexOf('editSongs') + 1);
      expect(rows.indexOf('feedback')).toBe(rows.indexOf('removeBook') + 1);
    });

    it('with only Edit songs on, its group is that one row, no stray divider', () => {
      expect(menuRows({
        overflow: [], inSetlist: false, fullscreen: false, download: false, editDetails: false, editSongs: true,
        feedback: false, delete: false,
      })).toEqual(['editSongs']);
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
        'fullscreen', 'download', 'editDetails', 'editSongs', 'feedback', 'divider',
        'delete',
      ]);
    });

    it('a follower (no feedback, no delete) ends on the overflow group', () => {
      expect(menuRows({
        overflow: ['listen'], inSetlist: true, fullscreen: false, download: false, editDetails: false, editSongs: false,
        feedback: false, delete: false,
      })).toEqual(['prevSong', 'nextSong', 'divider', 'listen']);
    });

    it('never a leading, trailing or doubled divider, whatever is on', () => {
      for (let mask = 0; mask < 256; mask++) {
        const rows = menuRows({
          overflow: mask & 1 ? ['listen'] : [],
          inSetlist: !!(mask & 2), fullscreen: !!(mask & 4), download: !!(mask & 8),
          editDetails: !!(mask & 16), feedback: !!(mask & 32), delete: !!(mask & 64), editSongs: !!(mask & 128),
        });
        expect(rows[0]).not.toBe('divider');
        expect(rows[rows.length - 1]).not.toBe('divider');
        rows.forEach((r, i) => { if (r === 'divider') expect(rows[i + 1]).not.toBe('divider'); });
      }
    });

    it('nothing on gives an empty menu', () => {
      expect(menuRows({
        overflow: [], inSetlist: false, fullscreen: false, download: false, editDetails: false, editSongs: false,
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

describe('Chart Options modal layer', () => {
  const z = (cls: string) => Number(/^z-\[?(\d+)\]?$/.exec(cls)![1]);

  it('is over both viewers\' toolbars', () => {
    for (const layer of VIEWER_TOOLBAR_LAYERS) expect(z(CHART_OPTIONS_MODAL_LAYER)).toBeGreaterThan(z(layer));
  });

  // Asserted against 80 alone: the metronome and note panels are on z-[85] and up, above a tooltip.
  it('is under a tooltip (z-[80])', () => {
    expect(z(CHART_OPTIONS_MODAL_LAYER)).toBeLessThan(80);
  });
});
