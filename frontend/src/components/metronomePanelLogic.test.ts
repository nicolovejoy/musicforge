import { describe, expect, it } from 'vitest';
import {
  ADVANCED_SECTIONS,
  EVERYDAY_SECTIONS,
  SHEET_MAX_HEIGHT,
  SHEET_MAX_WIDTH_PX,
  SHOW_MORE_REMEMBERED,
  SHOW_MORE_SETTING,
  initialShowMore,
  metronomePanelLayout,
  timeSignatureControl,
} from './metronomePanelLogic';

describe('metronomePanelLayout', () => {
  it('the editor is a modal whether or not docked is passed', () => {
    expect(metronomePanelLayout({ variant: 'editor', docked: false })).toBe('modal');
    expect(metronomePanelLayout({ variant: 'editor', docked: true })).toBe('modal');
  });

  it("a chart viewer's docked panel is the column", () => {
    expect(metronomePanelLayout({ variant: 'chart', docked: true })).toBe('column');
  });

  it('every other chart panel is the sheet', () => {
    expect(metronomePanelLayout({ variant: 'chart', docked: false })).toBe('sheet');
  });
});

describe('timeSignatureControl', () => {
  it('a menu in the sheet, buttons in the column and the modal', () => {
    expect(timeSignatureControl('sheet')).toBe('menu');
    expect(timeSignatureControl('column')).toBe('buttons');
    expect(timeSignatureControl('modal')).toBe('buttons');
  });
});

describe('PANEL_SECTIONS', () => {
  it('everyday controls, in order', () => {
    expect(EVERYDAY_SECTIONS).toEqual(['tempo', 'tempoSlider', 'transport', 'volume', 'timeSignature']);
  });

  it('advanced settings, in order', () => {
    expect(ADVANCED_SECTIONS).toEqual(['feel', 'sound', 'visual', 'countIn', 'beats', 'autoStart', 'previewOnOpen']);
  });
});

describe('initialShowMore', () => {
  it('closed when nothing is stored', () => {
    expect(initialShowMore(undefined)).toBe(false);
  });

  it('open when true is stored', () => {
    expect(SHOW_MORE_REMEMBERED).toBe(true);
    expect(initialShowMore(true)).toBe(true);
  });

  it('closed for any stored value that is not true', () => {
    expect(initialShowMore('yes')).toBe(false);
    expect(initialShowMore(1)).toBe(false);
    expect(initialShowMore(null)).toBe(false);
  });

  it('always closed when SHOW_MORE_REMEMBERED is off', () => {
    expect(initialShowMore(true, false)).toBe(false);
    expect(initialShowMore(undefined, false)).toBe(false);
  });
});

describe('constants', () => {
  it('the fold is stored as showMore', () => {
    expect(SHOW_MORE_SETTING).toBe('showMore');
  });

  it('the sheet is at most 560 px wide and 85% of the height', () => {
    expect(SHEET_MAX_WIDTH_PX).toBe(560);
    expect(SHEET_MAX_HEIGHT).toBe('85dvh');
  });
});
