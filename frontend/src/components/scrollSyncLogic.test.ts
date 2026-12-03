import { describe, it, expect } from 'vitest';
import { cursorPositionToLineNumber, sourceLineToChartLine } from './scrollSyncLogic';

describe('cursorPositionToLineNumber', () => {
  it('returns 1 for cursor at start', () => {
    expect(cursorPositionToLineNumber('hello\nworld', 0)).toBe(1);
  });

  it('returns 1 for cursor within first line', () => {
    expect(cursorPositionToLineNumber('hello\nworld', 3)).toBe(1);
  });

  it('returns 2 for cursor at start of second line', () => {
    expect(cursorPositionToLineNumber('hello\nworld', 6)).toBe(2);
  });

  it('returns correct line for multi-line content', () => {
    const content = 'line1\nline2\nline3\nline4';
    expect(cursorPositionToLineNumber(content, 18)).toBe(4);
  });

  it('handles empty content', () => {
    expect(cursorPositionToLineNumber('', 0)).toBe(1);
  });
});

describe('sourceLineToChartLine', () => {
  const chart = `Title: My Song
Author: Me
Key: C
Tempo: 120

[Verse]
| C | Am | F | G |
hello world
| Dm | Em | Am | G |
more lyrics

[Chorus]
| F | G | C | Am |`;

  it('returns 0 for cursor in header area', () => {
    expect(sourceLineToChartLine(chart, 1)).toBe(0); // Title
    expect(sourceLineToChartLine(chart, 3)).toBe(0); // Key
  });

  it('returns 0 for cursor on section marker', () => {
    expect(sourceLineToChartLine(chart, 6)).toBe(0); // [Verse]
  });

  it('returns 1 for cursor on first bars line', () => {
    expect(sourceLineToChartLine(chart, 7)).toBe(1);
  });

  it('returns 1 for cursor on lyric after first bars', () => {
    // Lyric line doesn't increment — still chart line 1
    expect(sourceLineToChartLine(chart, 8)).toBe(1);
  });

  it('returns 2 for cursor on second bars line', () => {
    expect(sourceLineToChartLine(chart, 9)).toBe(2);
  });

  it('returns 3 for cursor on bars in chorus', () => {
    expect(sourceLineToChartLine(chart, 13)).toBe(3);
  });

  it('handles empty content', () => {
    expect(sourceLineToChartLine('', 1)).toBe(0);
  });

  it('skips comment lines', () => {
    const content = '# comment\n| C | G |';
    expect(sourceLineToChartLine(content, 2)).toBe(1);
  });
});
