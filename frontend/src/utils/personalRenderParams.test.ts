import { describe, it, expect } from 'vitest';
import { personalRenderParamsFrom } from './personalRenderParams';

describe('personalRenderParamsFrom', () => {
  it('is empty when nothing is set', () => {
    expect(personalRenderParamsFrom({})).toEqual({});
  });

  it('holds only the names that are true', () => {
    expect(
      personalRenderParamsFrom({
        printNoteNames: false,
        multiMeasureChords: false,
        chartLayout: 'spacious',
        hideLyrics: false,
      }),
    ).toEqual({});
  });

  it('builds all four preferences into one holder', () => {
    expect(
      personalRenderParamsFrom({ printNoteNames: true, chartLayout: 'compact', hideLyrics: true }),
    ).toEqual({
      printNoteNames: true,
      noManualBreaks: true,
      noManualPageBreaks: true,
      hideLyrics: true,
    });
  });

  it('extra compact adds the section-break name', () => {
    expect(personalRenderParamsFrom({ multiMeasureChords: true, chartLayout: 'extraCompact' })).toEqual({
      multiMeasureChords: true,
      noManualBreaks: true,
      noManualPageBreaks: true,
      noSectionBreaks: true,
    });
  });

  it('spacious sets no layout key', () => {
    const params = personalRenderParamsFrom({ chartLayout: 'spacious' });
    expect(Object.keys(params)).toEqual([]);
  });
});
