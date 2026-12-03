// @vitest-environment happy-dom
//
// #786: a BarStock print is the paged viewer's sheet laid out for letter
// paper. The orientation picks the page shape and its columns, and the
// reader's "Your view" barline style carries into the print. (happy-dom lays
// nothing out; the e2e print spec measures the real pages.)
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { parseChart } from '@/lib/chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart } from '@/lib/printChartModel';
import { BarstockPrintSheet } from './BarstockPrintSheet';
import { LANDSCAPE_PAGE_RULE } from './printSurfaceLogic';

const CHART = buildPrintChart(parseChart('Title: Test\nKey: C\n\n[Verse 1]\n| C | G7 |\nWhen I ^wake up ^alone\n'), {
  title: 'Test Song', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: 120, timeSignature: '4/4', formatKey,
});

afterEach(() => cleanup());

function sheet(props: Partial<Parameters<typeof BarstockPrintSheet>[0]> = {}) {
  return render(
    <BarstockPrintSheet chart={CHART} title="Test Song" orientation="portrait" barlineStyle="full" textStep={0} {...props} />,
  ).container;
}

describe('BarstockPrintSheet (#786)', () => {
  it('portrait: a 720 x 960 page (7.5 x 10in), two columns, no landscape page rule', () => {
    const c = sheet({ orientation: 'portrait' });
    const page = c.querySelector<HTMLElement>('.print-page.sb-sheet')!;
    expect(page.style.width).toBe('720px');
    expect(page.style.height).toBe('960px');
    expect(c.querySelector<HTMLElement>('.sb-columns')!.style.getPropertyValue('--sb-column-count')).toBe('');
    expect(c.innerHTML).not.toContain('landscape');
  });

  it('landscape: a 960 x 720 page, three columns, and the landscape page rule', () => {
    const c = sheet({ orientation: 'landscape' });
    const page = c.querySelector<HTMLElement>('.print-page.sb-sheet')!;
    expect(page.style.width).toBe('960px');
    expect(page.style.height).toBe('720px');
    expect(c.querySelector<HTMLElement>('.sb-columns')!.style.getPropertyValue('--sb-column-count')).toBe('3');
    expect(c.querySelector('style')!.textContent).toBe(LANDSCAPE_PAGE_RULE);
  });

  it('carries the barline style: none draws no bars, full draws them', () => {
    expect(sheet({ barlineStyle: 'none' }).querySelector('.sb-bar')).toBeNull();
    cleanup();
    expect(sheet({ barlineStyle: 'full' }).querySelector('.sb-bar')).not.toBeNull();
  });

  it('the sheet has no inset of its own: the browser page margin is its margin', () => {
    const page = sheet().querySelector<HTMLElement>('.print-page.sb-sheet')!;
    expect(page.style.getPropertyValue('--sb-inset-top')).toBe('0px');
    expect(page.style.getPropertyValue('--sb-inset-side')).toBe('0px');
    expect(page.style.getPropertyValue('--sb-inset-bottom')).toBe('0px');
  });
});
