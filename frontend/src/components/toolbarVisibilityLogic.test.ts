// @vitest-environment happy-dom
//
// #676: a tap on the chart toggles the viewer toolbar; taps on anything else
// leave it alone; one action per tap.
import { describe, it, expect } from 'vitest';
import {
  classifyViewerTap,
  isInViewerToolbar,
  toolbarOpensHidden,
  toolbarTapAction,
  type ViewerTapTarget,
} from './toolbarVisibilityLogic';

describe('toolbarTapAction (#676 ruling 1)', () => {
  it('a chart tap hides a visible toolbar', () => {
    expect(toolbarTapAction(true, 'chart')).toBe('hide');
  });

  it('a chart tap shows a hidden toolbar', () => {
    expect(toolbarTapAction(false, 'chart')).toBe('show');
  });

  it.each<ViewerTapTarget>(['toolbar', 'panel', 'close', 'row', 'other'])(
    'a tap on %s does nothing, whether the toolbar is visible or not',
    (target) => {
      expect(toolbarTapAction(true, target)).toBe('none');
      expect(toolbarTapAction(false, target)).toBe('none');
    },
  );

  // Ruling 2: the tap that dismisses the floating metronome is spent on that.
  it('a chart tap with the floating metronome open is the dismissal only', () => {
    expect(toolbarTapAction(true, 'chart', true)).toBe('none');
    expect(toolbarTapAction(false, 'chart', true)).toBe('none');
  });
});

describe('classifyViewerTap', () => {
  function dom(html: string) {
    document.body.innerHTML = html;
    return (sel: string) => document.querySelector(sel)!;
  }

  it('the sheet and the letterbox around it are chart taps', () => {
    const q = dom('<div data-viewer-chart id="chart"><canvas id="sheet"></canvas></div>');
    expect(classifyViewerTap(q('#chart'), { rowsAreActions: false })).toBe('chart');
    expect(classifyViewerTap(q('#sheet'), { rowsAreActions: false })).toBe('chart');
  });

  it('the toolbar, a menu nested in it, and the Close button are not chart taps', () => {
    const q = dom(`
      <div data-viewer-toolbar>
        <button id="btn"></button>
        <div data-overflow-menu><button id="menu-row"></button></div>
        <button data-viewer-close id="close"></button>
      </div>`);
    expect(classifyViewerTap(q('#btn'), { rowsAreActions: false })).toBe('toolbar');
    expect(classifyViewerTap(q('#menu-row'), { rowsAreActions: false })).toBe('toolbar');
    expect(classifyViewerTap(q('#close'), { rowsAreActions: false })).toBe('close');
  });

  it('a floating or docked metronome, Chart Options (frame or scrim) and the note panel are panel taps', () => {
    const q = dom(`
      <div data-metronome-overlay data-docked="true"><div data-metronome-panel><button id="bpm"></button></div></div>
      <div data-chart-options-frame id="scrim"><div><button id="key"></button></div></div>
      <div data-note-panel><textarea id="note"></textarea></div>`);
    expect(classifyViewerTap(q('#bpm'), { rowsAreActions: false })).toBe('panel');
    expect(classifyViewerTap(q('#scrim'), { rowsAreActions: false })).toBe('panel');
    expect(classifyViewerTap(q('#key'), { rowsAreActions: false })).toBe('panel');
    expect(classifyViewerTap(q('#note'), { rowsAreActions: false })).toBe('panel');
  });

  it('a control inside the chart surface (the scroll viewer\'s tempo editor) is other, not chart', () => {
    const q = dom('<div data-viewer-chart><div data-chart-control><button id="tempo">120 bpm</button></div><p id="line">C F G</p></div>');
    expect(classifyViewerTap(q('#tempo'), { rowsAreActions: false })).toBe('other');
    expect(classifyViewerTap(q('#line'), { rowsAreActions: false })).toBe('chart');
  });

  it('a BarStock row is a row tap only when rows do something', () => {
    const q = dom('<div data-viewer-chart><div class="sb-line" data-measure-start="4"><span id="chord">C</span></div></div>');
    expect(classifyViewerTap(q('#chord'), { rowsAreActions: true })).toBe('row');
    expect(classifyViewerTap(q('#chord'), { rowsAreActions: false })).toBe('chart');
  });

  it('anything outside the chart is other: the floating control, a badge, a non-element', () => {
    const q = dom('<div id="root"><div data-viewer-chart></div><button id="floating"></button></div>');
    expect(classifyViewerTap(q('#floating'), { rowsAreActions: false })).toBe('other');
    expect(classifyViewerTap(q('#root'), { rowsAreActions: false })).toBe('other');
    expect(classifyViewerTap(null, { rowsAreActions: false })).toBe('other');
    expect(classifyViewerTap(window, { rowsAreActions: false })).toBe('other');
  });
});

// #853: keyboard focus inside the toolbar keeps it up.
describe('isInViewerToolbar', () => {
  it('a toolbar control, and a menu row nested in the toolbar, are in it', () => {
    document.body.innerHTML = `
      <div data-viewer-toolbar><button id="btn"></button><div data-overflow-menu><button id="row"></button></div></div>
      <div data-viewer-chart><button id="chart-btn"></button></div>`;
    expect(isInViewerToolbar(document.querySelector('#btn'))).toBe(true);
    expect(isInViewerToolbar(document.querySelector('#row'))).toBe(true);
    expect(isInViewerToolbar(document.querySelector('#chart-btn'))).toBe(false);
    expect(isInViewerToolbar(document.body)).toBe(false);
    expect(isInViewerToolbar(null)).toBe(false);
    expect(isInViewerToolbar(window)).toBe(false);
  });
});

// Public issue 156 (Eric): a song change by key, pedal or swipe never brings
// the toolbar up, also when the chart opens in the other viewer.
describe('toolbarOpensHidden', () => {
  it('a viewer opened by a quiet song change starts with its toolbar hidden', () => {
    expect(toolbarOpensHidden({ quietToolbar: true, isFollowing: false })).toBe(true);
  });

  it('any other open starts with it shown', () => {
    expect(toolbarOpensHidden({ quietToolbar: false, isFollowing: false })).toBe(false);
  });

  it("a Groove Sync follower's viewer always starts with it shown", () => {
    expect(toolbarOpensHidden({ quietToolbar: true, isFollowing: true })).toBe(false);
    expect(toolbarOpensHidden({ quietToolbar: false, isFollowing: true })).toBe(false);
  });
});
