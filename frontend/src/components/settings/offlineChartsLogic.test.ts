import { describe, it, expect } from 'vitest';
import {
  OFFLINE_CHARTS_COPY,
  approxSizeLabel,
  clearConfirmText,
  clearPlan,
  keptPdfLines,
  keptPdfsSummaryText,
  offlineChartsSummaryText,
  pdfClearPlan,
  summarizeKeptPdfs,
  summarizeOfflineCharts,
  type OfflineChartEntry,
} from './offlineChartsLogic';
import type { PdfHead } from '@/storage/scoreMirrorLogic';

const entry = (url: string, pinned: boolean, bytes: number): OfflineChartEntry => ({ url, pinned, bytes });

const ENTRIES: OfflineChartEntry[] = [
  entry('https://www.musicforge.org/__pdf-cache/a', true, 200_000),
  entry('https://www.musicforge.org/__pdf-cache/b', false, 150_000),
  entry('https://www.musicforge.org/__pdf-cache/c', true, 300_000),
  entry('https://www.musicforge.org/__pdf-cache/d', false, 400_000),
  entry('https://www.musicforge.org/__pdf-cache/e', false, 0),
];

describe('summarizeOfflineCharts (#528)', () => {
  it('counts every cached chart, the saved-offline ones among them, and sums the bytes', () => {
    expect(summarizeOfflineCharts(ENTRIES)).toEqual({ total: 5, pinned: 2, unpinned: 3, bytes: 1_050_000 });
  });

  it('is all zeros for an empty cache', () => {
    expect(summarizeOfflineCharts([])).toEqual({ total: 0, pinned: 0, unpinned: 0, bytes: 0 });
  });

  it('never lets a bad size poison the sum', () => {
    expect(summarizeOfflineCharts([entry('x', false, Number.NaN), entry('y', false, -5), entry('z', true, 10)]).bytes).toBe(10);
  });
});

describe('approxSizeLabel (#528)', () => {
  it('labels the size as approximate, in KB under a megabyte', () => {
    expect(approxSizeLabel(0)).toBe('about 0 KB');
    expect(approxSizeLabel(1)).toBe('about 1 KB');
    expect(approxSizeLabel(150 * 1024)).toBe('about 150 KB');
  });

  it('switches to MB, one decimal under 10 MB, whole above', () => {
    expect(approxSizeLabel(1024 * 1024)).toBe('about 1.0 MB');
    expect(approxSizeLabel(3.46 * 1024 * 1024)).toBe('about 3.5 MB');
    expect(approxSizeLabel(87.4 * 1024 * 1024)).toBe('about 87 MB');
  });

  it('switches to GB past a thousand megabytes', () => {
    expect(approxSizeLabel(1.25 * 1024 * 1024 * 1024)).toBe('about 1.3 GB');
  });
});

describe('offlineChartsSummaryText (#528)', () => {
  it('names the count, the saved-offline count and the size', () => {
    expect(offlineChartsSummaryText({ total: 5, pinned: 2, unpinned: 3, bytes: 1024 * 1024 }))
      .toBe('5 charts cached · 2 saved offline · about 1.0 MB');
  });

  it('uses the singular for one chart', () => {
    expect(offlineChartsSummaryText({ total: 1, pinned: 0, unpinned: 1, bytes: 2048 }))
      .toBe('1 chart cached · 0 saved offline · about 2 KB');
  });

  it('says so plainly when nothing is cached', () => {
    expect(offlineChartsSummaryText({ total: 0, pinned: 0, unpinned: 0, bytes: 0 }))
      .toBe(OFFLINE_CHARTS_COPY.empty);
  });
});

describe('clearPlan (#528 ruling 6)', () => {
  it('removes only the unpinned entries by default', () => {
    expect(clearPlan(ENTRIES, false)).toEqual([
      'https://www.musicforge.org/__pdf-cache/b',
      'https://www.musicforge.org/__pdf-cache/d',
      'https://www.musicforge.org/__pdf-cache/e',
    ]);
  });

  it('removes the saved-offline entries too only when asked', () => {
    expect(clearPlan(ENTRIES, true)).toEqual(ENTRIES.map(e => e.url));
  });

  it('is empty when every chart is saved offline and pinned ones are kept', () => {
    expect(clearPlan([entry('p', true, 1)], false)).toEqual([]);
  });
});

describe('clearConfirmText (#528 ruling 6)', () => {
  const summary = { total: 5, pinned: 2, unpinned: 3, bytes: 0 };

  it('by default says how many go and how many saved-offline charts stay', () => {
    expect(clearConfirmText(summary, false))
      .toBe('Remove 3 cached charts from this device? 2 saved-offline charts stay.');
  });

  it('with saved-offline charts included, says all go and Save offline is needed again', () => {
    expect(clearConfirmText(summary, true))
      .toBe('Remove all 5 cached charts from this device, including 2 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
  });

  it('uses the singular, and says nothing stays when nothing is saved offline', () => {
    expect(clearConfirmText({ total: 1, pinned: 0, unpinned: 1, bytes: 0 }, false))
      .toBe('Remove 1 cached chart from this device? No charts are saved offline.');
    expect(clearConfirmText({ total: 2, pinned: 1, unpinned: 1, bytes: 0 }, false))
      .toBe('Remove 1 cached chart from this device? 1 saved-offline chart stays.');
  });

  it('says there is nothing to remove when every chart is saved offline', () => {
    expect(clearConfirmText({ total: 2, pinned: 2, unpinned: 0, bytes: 0 }, false))
      .toBe('No cached charts to remove. 2 saved-offline charts stay.');
  });
});

const head = (fileId: string, bytes: number, lastUsedAt: number, extra: Partial<PdfHead> = {}): PdfHead => ({ fileId, bytes, lastUsedAt, ...extra });

const MB = 1024 * 1024;

// Newest by `pinnedAt ?? lastUsedAt`: p-old-pinned (900), p-new (500), p-mid-pinned (300), p-untitled (100).
const HEADS: PdfHead[] = [
  head('p-untitled', 4 * MB, 100),
  head('p-old-pinned', 30 * MB, 50, { pinnedAt: 900, title: 'Real Book' }),
  head('p-new', 27 * MB, 500, { title: 'Autumn Leaves' }),
  head('p-mid-pinned', 1 * MB, 40, { pinnedAt: 300, title: 'Blue Monk' }),
];

describe('summarizeKeptPdfs', () => {
  it('counts every kept PDF, the saved ones among them (pinnedAt set), and sums the bytes', () => {
    expect(summarizeKeptPdfs(HEADS)).toEqual({ total: 4, pinned: 2, unpinned: 2, bytes: 62 * MB });
  });

  it('is all zeros for an empty store', () => {
    expect(summarizeKeptPdfs([])).toEqual({ total: 0, pinned: 0, unpinned: 0, bytes: 0 });
  });

  it('never lets a bad size poison the sum', () => {
    expect(summarizeKeptPdfs([head('a', Number.NaN, 1), head('b', -5, 1), head('c', 10, 1)]).bytes).toBe(10);
  });
});

describe('keptPdfsSummaryText', () => {
  it('says so plainly when no PDF is kept', () => {
    expect(keptPdfsSummaryText({ total: 0, pinned: 0, unpinned: 0, bytes: 0 }))
      .toBe('No PDFs are kept on this device.');
  });

  it('uses the singular for one PDF', () => {
    expect(keptPdfsSummaryText({ total: 1, pinned: 0, unpinned: 1, bytes: 2048 }))
      .toBe('1 PDF kept · 0 saved offline · about 2 KB');
  });

  it('names the count, the saved count and the size', () => {
    expect(keptPdfsSummaryText({ total: 3, pinned: 2, unpinned: 1, bytes: 61 * MB }))
      .toBe('3 PDFs kept · 2 saved offline · about 61 MB');
  });
});

describe('keptPdfLines', () => {
  it('lists newest first by pinnedAt, else lastUsedAt', () => {
    expect(keptPdfLines(HEADS).map(l => l.fileId)).toEqual(['p-old-pinned', 'p-new', 'p-mid-pinned', 'p-untitled']);
  });

  it('gives title, size label and the saved flag', () => {
    expect(keptPdfLines(HEADS)[0]).toEqual({ fileId: 'p-old-pinned', title: 'Real Book', size: 'about 30 MB', saved: true });
    expect(keptPdfLines(HEADS)[1]).toEqual({ fileId: 'p-new', title: 'Autumn Leaves', size: 'about 27 MB', saved: false });
  });

  it('falls back to the untitled line when a head has no title', () => {
    expect(keptPdfLines(HEADS)[3].title).toBe('Untitled PDF');
  });

  it('does not reorder its input', () => {
    const copy = [...HEADS];
    keptPdfLines(HEADS);
    expect(HEADS).toEqual(copy);
  });
});

describe('pdfClearPlan', () => {
  it('leaves the saved PDFs without the tick', () => {
    expect(pdfClearPlan(HEADS, false)).toEqual(['p-untitled', 'p-new']);
  });

  it('takes every PDF with the tick', () => {
    expect(pdfClearPlan(HEADS, true)).toEqual(['p-untitled', 'p-old-pinned', 'p-new', 'p-mid-pinned']);
  });
});

describe('clearConfirmText with kept PDFs', () => {
  const charts = { total: 7, pinned: 2, unpinned: 5, bytes: 0 };
  const pdfs = { total: 4, pinned: 2, unpinned: 2, bytes: 0 };

  it('is exactly today\'s text with no PDFs argument or no saved-offline PDFs', () => {
    expect(clearConfirmText(charts, false, undefined)).toBe(clearConfirmText(charts, false));
    expect(clearConfirmText(charts, true, undefined)).toBe(clearConfirmText(charts, true));
    const onlySaved = { total: 2, pinned: 2, unpinned: 0, bytes: 0 };
    expect(clearConfirmText(charts, false, { total: 0, pinned: 0, unpinned: 0, bytes: 0 }))
      .toBe('Remove 5 cached charts from this device? 2 saved-offline charts stay.');
    expect(clearConfirmText(charts, false, { total: 2, pinned: 0, unpinned: 2, bytes: 0 }))
      .toBe('Remove 5 cached charts and 2 kept PDFs from this device? 2 saved-offline charts stay.');
    expect(clearConfirmText(charts, false, onlySaved))
      .toBe('Remove 5 cached charts from this device? 2 saved-offline charts stay. 2 saved-offline PDFs stay.');
  });

  it('plain Clear names the saved-offline PDFs that stay, one, three, none', () => {
    const none = { total: 0, pinned: 0, unpinned: 0, bytes: 0 };
    expect(clearConfirmText(charts, false, { total: 1, pinned: 1, unpinned: 0, bytes: 0 }))
      .toBe('Remove 5 cached charts from this device? 2 saved-offline charts stay. 1 saved-offline PDF stays.');
    expect(clearConfirmText(charts, false, { total: 3, pinned: 3, unpinned: 0, bytes: 0 }))
      .toBe('Remove 5 cached charts from this device? 2 saved-offline charts stay. 3 saved-offline PDFs stay.');
    expect(clearConfirmText(charts, false, none))
      .toBe('Remove 5 cached charts from this device? 2 saved-offline charts stay.');
    expect(clearConfirmText({ total: 0, pinned: 0, unpinned: 0, bytes: 0 }, false, { total: 3, pinned: 3, unpinned: 0, bytes: 0 }))
      .toBe('No cached charts to remove. No charts are saved offline. 3 saved-offline PDFs stay.');
  });

  it('with the tick no saved-offline PDF stays, so no PDF sentence', () => {
    expect(clearConfirmText({ total: 3, pinned: 0, unpinned: 3, bytes: 0 }, true, { total: 3, pinned: 3, unpinned: 0, bytes: 0 }))
      .not.toMatch(/PDFs? stays?\./);
    expect(clearConfirmText(charts, true, { total: 1, pinned: 1, unpinned: 0, bytes: 0 }))
      .not.toMatch(/PDFs? stays?\./);
  });

  it('plain Clear, charts and PDFs go', () => {
    expect(clearConfirmText(charts, false, pdfs))
      .toBe('Remove 5 cached charts and 2 kept PDFs from this device? 2 saved-offline charts stay. 2 saved-offline PDFs stay.');
  });

  it('plain Clear, one PDF goes', () => {
    expect(clearConfirmText(charts, false, { total: 2, pinned: 1, unpinned: 1, bytes: 0 }))
      .toBe('Remove 5 cached charts and 1 kept PDF from this device? 2 saved-offline charts stay. 1 saved-offline PDF stays.');
  });

  it('plain Clear, only PDFs go', () => {
    expect(clearConfirmText({ total: 2, pinned: 2, unpinned: 0, bytes: 0 }, false, pdfs))
      .toBe('Remove 2 kept PDFs from this device? 2 saved-offline charts stay. 2 saved-offline PDFs stay.');
    expect(clearConfirmText({ total: 0, pinned: 0, unpinned: 0, bytes: 0 }, false, { total: 1, pinned: 0, unpinned: 1, bytes: 0 }))
      .toBe('Remove 1 kept PDF from this device? No charts are saved offline.');
  });

  it('with the tick, counts saved charts plus saved PDFs', () => {
    expect(clearConfirmText(charts, true, pdfs))
      .toBe('Remove all 7 cached charts and 4 kept PDFs from this device, including 4 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
  });

  it('with the tick and no charts, names only the PDFs', () => {
    expect(clearConfirmText({ total: 0, pinned: 0, unpinned: 0, bytes: 0 }, true, pdfs))
      .toBe('Remove all 4 kept PDFs from this device, including 2 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
  });

  it('with the tick and only a saved PDF, the PDF is what is saved', () => {
    expect(clearConfirmText({ total: 3, pinned: 0, unpinned: 3, bytes: 0 }, true, { total: 1, pinned: 1, unpinned: 0, bytes: 0 }))
      .toBe('Remove all 3 cached charts and 1 kept PDF from this device, including 1 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
  });

  it('with the tick, drops "all" when the first count named is 1', () => {
    expect(clearConfirmText({ total: 1, pinned: 1, unpinned: 0, bytes: 0 }, true, { total: 1, pinned: 1, unpinned: 0, bytes: 0 }))
      .toBe('Remove 1 cached chart and 1 kept PDF from this device, including 2 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
    expect(clearConfirmText({ total: 1, pinned: 1, unpinned: 0, bytes: 0 }, true))
      .toBe('Remove 1 cached chart from this device, including 1 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
    expect(clearConfirmText({ total: 0, pinned: 0, unpinned: 0, bytes: 0 }, true, { total: 1, pinned: 1, unpinned: 0, bytes: 0 }))
      .toBe('Remove 1 kept PDF from this device, including 1 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
    expect(clearConfirmText({ total: 1, pinned: 1, unpinned: 0, bytes: 0 }, true, { total: 3, pinned: 0, unpinned: 3, bytes: 0 }))
      .toBe('Remove 1 cached chart and 3 kept PDFs from this device, including 1 saved offline? A saved-offline setlist will need Save offline again before it opens without a network.');
  });

  it('with the tick and nothing saved, falls to the plain shape', () => {
    expect(clearConfirmText({ total: 3, pinned: 0, unpinned: 3, bytes: 0 }, true, { total: 2, pinned: 0, unpinned: 2, bytes: 0 }))
      .toBe('Remove 3 cached charts and 2 kept PDFs from this device? No charts are saved offline.');
  });
});

describe('OFFLINE_CHARTS_COPY.covers', () => {
  it('names PDFs as well as charts', () => {
    expect(OFFLINE_CHARTS_COPY.covers).toBe(
      'Charts you have opened in a setlist or saved offline, and PDFs you have opened or saved, kept on this device. The song list and the app itself are not counted here.',
    );
  });
});
