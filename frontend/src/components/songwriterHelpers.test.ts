import { describe, it, expect } from 'vitest';
import { formatRelativeDate, firstBarPreview, splitEvenly, splitEvenlyByWords } from './songwriterHelpers';

// ============================================================================
// formatRelativeDate
// ============================================================================

describe('formatRelativeDate', () => {
  const now = new Date('2026-03-15T12:00:00Z').getTime();

  it('returns "Just now" for less than 1 minute', () => {
    const date = new Date(now - 30_000); // 30 seconds ago
    expect(formatRelativeDate(date, now)).toBe('Just now');
  });

  it('returns minutes for < 60 minutes', () => {
    const date = new Date(now - 5 * 60_000); // 5 minutes ago
    expect(formatRelativeDate(date, now)).toBe('5m ago');
  });

  it('returns 1m at exactly 1 minute', () => {
    const date = new Date(now - 60_000);
    expect(formatRelativeDate(date, now)).toBe('1m ago');
  });

  it('returns 59m at 59 minutes', () => {
    const date = new Date(now - 59 * 60_000);
    expect(formatRelativeDate(date, now)).toBe('59m ago');
  });

  it('returns hours for < 24 hours', () => {
    const date = new Date(now - 3 * 3_600_000); // 3 hours ago
    expect(formatRelativeDate(date, now)).toBe('3h ago');
  });

  it('returns 1h at exactly 1 hour', () => {
    const date = new Date(now - 3_600_000);
    expect(formatRelativeDate(date, now)).toBe('1h ago');
  });

  it('returns days for < 7 days', () => {
    const date = new Date(now - 3 * 86_400_000); // 3 days ago
    expect(formatRelativeDate(date, now)).toBe('3d ago');
  });

  it('returns formatted date for >= 7 days', () => {
    const date = new Date(now - 10 * 86_400_000); // 10 days ago
    const result = formatRelativeDate(date, now);
    // Should be a locale date string like "Mar 5"
    expect(result).toMatch(/\w+ \d+/);
  });

  it('returns "Just now" at exactly 0ms difference', () => {
    const date = new Date(now);
    expect(formatRelativeDate(date, now)).toBe('Just now');
  });
});

// ============================================================================
// firstBarPreview
// ============================================================================

describe('firstBarPreview', () => {
  it('extracts first bar line from chart content', () => {
    const content = 'Title: My Song\nKey: C\n\n[A]\n| C | Am | F | G |';
    expect(firstBarPreview(content)).toBe('| C | Am | F | G |');
  });

  it('skips header lines that contain pipes', () => {
    // This shouldn't match because it's a header
    const content = 'Title: Song | Draft\nKey: C\n\n| C | G |';
    expect(firstBarPreview(content)).toBe('| C | G |');
  });

  it('returns empty string when no bar lines', () => {
    const content = 'Title: My Song\nKey: C';
    expect(firstBarPreview(content)).toBe('');
  });

  it('trims whitespace from the bar line', () => {
    const content = '  | C | G |  \nmore stuff';
    expect(firstBarPreview(content)).toBe('| C | G |');
  });

  it('ignores Title lines even if they contain pipes', () => {
    const content = 'Title: A|B\n| C | D |';
    expect(firstBarPreview(content)).toBe('| C | D |');
  });

  it('ignores Key/Tempo/Time header lines', () => {
    const content = 'Key: C|Db\nTempo: 120|fast\n| Am | Em |';
    expect(firstBarPreview(content)).toBe('| Am | Em |');
  });

  it('returns empty string for empty content', () => {
    expect(firstBarPreview('')).toBe('');
  });
});

// ============================================================================
// splitEvenly
// ============================================================================

describe('splitEvenly', () => {
  it('returns full text for n <= 1', () => {
    expect(splitEvenly('hello world', 1)).toEqual(['hello world']);
    expect(splitEvenly('hello world', 0)).toEqual(['hello world']);
  });

  it('splits into 2 equal parts', () => {
    expect(splitEvenly('abcdef', 2)).toEqual(['abc', 'def']);
  });

  it('splits into 3 parts with rounding', () => {
    // 'abcdefg' (7 chars), n=3, segLen=ceil(7/3)=3
    // [abc, def, g]
    expect(splitEvenly('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
  });

  it('handles text shorter than n', () => {
    // 'ab' with n=4: segLen=ceil(2/4)=1 → ['a', 'b', '', '']
    expect(splitEvenly('ab', 4)).toEqual(['a', 'b', '', '']);
  });

  it('handles empty string', () => {
    expect(splitEvenly('', 3)).toEqual(['', '', '']);
  });

  it('handles single character with n=2', () => {
    expect(splitEvenly('x', 2)).toEqual(['x', '']);
  });

  it('preserves spaces in segments', () => {
    // 7 chars, segLen=ceil(7/2)=4 → ['a b ', 'c d']
    expect(splitEvenly('a b c d', 2)).toEqual(['a b ', 'c d']);
  });
});

// ============================================================================
// splitEvenlyByWords
// ============================================================================

describe('splitEvenlyByWords', () => {
  it('returns full text for n <= 1', () => {
    expect(splitEvenlyByWords('hello world', 1)).toEqual(['hello world']);
    expect(splitEvenlyByWords('hello world', 0)).toEqual(['hello world']);
  });

  it('splits on word boundaries with 3 parts', () => {
    expect(splitEvenlyByWords('she walks in beauty like the night', 3))
      .toEqual(['she walks', 'in beauty like', 'the night']);
  });

  it('splits evenly with 2 parts', () => {
    expect(splitEvenlyByWords('one two three four', 2))
      .toEqual(['one two', 'three four']);
  });

  it('falls back to character split when fewer words than n', () => {
    expect(splitEvenlyByWords('hi', 4)).toEqual(['h', 'i', '', '']);
  });

  it('handles single word with n=2 by character fallback', () => {
    expect(splitEvenlyByWords('hello', 2)).toEqual(['hel', 'lo']);
  });

  it('distributes 5 words into 3 groups', () => {
    expect(splitEvenlyByWords('a b c d e', 3))
      .toEqual(['a b', 'c', 'd e']);
  });

  it('handles empty string', () => {
    expect(splitEvenlyByWords('', 3)).toEqual(['', '', '']);
  });

  it('handles equal words and parts', () => {
    expect(splitEvenlyByWords('one two three', 3))
      .toEqual(['one', 'two', 'three']);
  });
});
