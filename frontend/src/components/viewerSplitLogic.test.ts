import { describe, it, expect } from 'vitest';
import {
  SPLIT_MIN_VIEWPORT_WIDTH,
  SPLIT_PANEL_WIDTH,
  broadcastPagesPerView,
  DOCKED_METRONOME_CLOSES_ON_CHART_TAP,
  chartTapAction,
  pdfPagesPerView,
  splitLayout,
  splitViewportFits,
} from './viewerSplitLogic';

describe('splitViewportFits (#660 ruling 1)', () => {
  it('splits an 11-inch iPad in landscape', () => {
    expect(splitViewportFits(1180, 820)).toBe(true);
  });

  it('splits a 1024px iPad in landscape, exactly at the floor', () => {
    expect(splitViewportFits(1024, 768)).toBe(true);
    expect(splitViewportFits(SPLIT_MIN_VIEWPORT_WIDTH, 700)).toBe(true);
  });

  it('never splits portrait, however wide', () => {
    expect(splitViewportFits(820, 1180)).toBe(false);
    expect(splitViewportFits(1200, 1200)).toBe(false);
    expect(splitViewportFits(1400, 1600)).toBe(false);
  });

  it('never splits a landscape viewport under 1000px', () => {
    expect(splitViewportFits(999, 600)).toBe(false);
    expect(splitViewportFits(844, 390)).toBe(false);
  });

  it('refuses non-finite sizes', () => {
    expect(splitViewportFits(NaN, 800)).toBe(false);
    expect(splitViewportFits(1200, Infinity)).toBe(false);
  });
});

describe('splitLayout', () => {
  it('reserves the 420px metronome column when a dockable surface is open on a fitting viewport', () => {
    expect(SPLIT_PANEL_WIDTH).toBe(420);
    expect(splitLayout(1180, 820, 'metronome')).toEqual({ split: true, panelWidth: 420, chartWidth: 760 });
    expect(splitLayout(1180, 820, 'chart-options')).toEqual({ split: true, panelWidth: 420, chartWidth: 760 });
  });

  it('gives the chart the whole viewport when nothing dockable is open', () => {
    expect(splitLayout(1180, 820, null)).toEqual({ split: false, panelWidth: 0, chartWidth: 1180 });
  });

  it('gives the chart the whole viewport when the viewport does not fit (the panel floats as today)', () => {
    expect(splitLayout(820, 1180, 'metronome')).toEqual({ split: false, panelWidth: 0, chartWidth: 820 });
    expect(splitLayout(960, 600, 'chart-options')).toEqual({ split: false, panelWidth: 0, chartWidth: 960 });
  });
});

describe('pdfPagesPerView (2026-12-23) and broadcastPagesPerView (ruling 4)', () => {
  it('shows two pages beside a docked panel when the region is wider than tall', () => {
    expect(pdfPagesPerView(true, true, 1920 - 420, 1080)).toBe(2);
  });

  it('keeps one page beside a docked panel on an iPad in landscape', () => {
    expect(pdfPagesPerView(true, true, 1366 - 420, 1024)).toBe(1);
    expect(pdfPagesPerView(true, true, 1180 - 420, 820)).toBe(1);
  });

  it('a square region is one page', () => {
    expect(pdfPagesPerView(true, true, 1000, 1000)).toBe(1);
  });

  it('is unchanged when not docked: two in landscape, one in portrait', () => {
    expect(pdfPagesPerView(true, false, 1920, 1080)).toBe(2);
    expect(pdfPagesPerView(false, false, 820, 1180)).toBe(1);
    expect(pdfPagesPerView(false, true, 1500, 1080)).toBe(1);
  });

  it('the leader broadcast ignores the panel: two in landscape, one in portrait', () => {
    expect(broadcastPagesPerView(true)).toBe(2);
    expect(broadcastPagesPerView(false)).toBe(1);
  });
});

describe('chartTapAction (#752)', () => {
  it('closes docked Chart Options', () => {
    expect(chartTapAction({ docked: true, chartOptionsOpen: true, metronomeOpen: false })).toBe('close-chart-options');
  });

  it('with neither surface open a docked viewport takes a plain chart tap', () => {
    expect(chartTapAction({ docked: true, chartOptionsOpen: false, metronomeOpen: false })).toBe('chart-tap');
  });

  it('is a plain chart tap when not docked', () => {
    expect(chartTapAction({ docked: false, chartOptionsOpen: true, metronomeOpen: false })).toBe('chart-tap');
    expect(chartTapAction({ docked: false, chartOptionsOpen: false, metronomeOpen: false })).toBe('chart-tap');
  });
});

describe('chartTapAction', () => {
  it('a docked metronome closes on a chart tap', () => {
    expect(chartTapAction({ docked: true, chartOptionsOpen: false, metronomeOpen: true })).toBe('close-metronome');
  });

  it('a docked Chart Options still closes on a chart tap', () => {
    expect(chartTapAction({ docked: true, chartOptionsOpen: true, metronomeOpen: false })).toBe('close-chart-options');
  });

  it('not docked, a chart tap is a chart tap whatever is open', () => {
    // The sheet closes by its own pointer-down rule, not here.
    expect(chartTapAction({ docked: false, chartOptionsOpen: true, metronomeOpen: true })).toBe('chart-tap');
    expect(chartTapAction({ docked: false, chartOptionsOpen: false, metronomeOpen: true })).toBe('chart-tap');
  });

  it('nothing open: a chart tap', () => {
    expect(chartTapAction({ docked: true, chartOptionsOpen: false, metronomeOpen: false })).toBe('chart-tap');
    expect(chartTapAction({ docked: false, chartOptionsOpen: false, metronomeOpen: false })).toBe('chart-tap');
  });

  it('with DOCKED_METRONOME_CLOSES_ON_CHART_TAP off the docked metronome stays', () => {
    expect(DOCKED_METRONOME_CLOSES_ON_CHART_TAP).toBe(true);
    expect(chartTapAction({ docked: true, chartOptionsOpen: false, metronomeOpen: true }, false)).toBe('chart-tap');
    expect(chartTapAction({ docked: true, chartOptionsOpen: true, metronomeOpen: false }, false)).toBe('close-chart-options');
  });
});
