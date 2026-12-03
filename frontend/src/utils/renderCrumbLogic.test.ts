import { describe, expect, it } from 'vitest';
import { createFallbackDeduper, logTail, renderConsoleLine } from './renderCrumbLogic';

describe('renderConsoleLine (the exact [render] shapes, #911)', () => {
  it('engraved here, fresh and from the PDF cache, in whole milliseconds', () => {
    expect(renderConsoleLine('All of Me', { kind: 'engraved', ms: 612.4, cached: false })).toBe('[render] All of Me: engraved here 612 ms');
    expect(renderConsoleLine('All of Me', { kind: 'engraved', ms: 14, cached: true })).toBe('[render] All of Me: engraved here (cached) 14 ms');
  });

  it('a fallback names its reason, and the exit code when there is one', () => {
    expect(renderConsoleLine('All of Me', { kind: 'fallback', reason: 'compile', exitCode: 1 })).toBe('[render] All of Me: server (fallback: compile, exit 1)');
    expect(renderConsoleLine('All of Me', { kind: 'fallback', reason: 'no-include' })).toBe('[render] All of Me: server (fallback: no-include)');
    expect(renderConsoleLine('All of Me', { kind: 'fallback', reason: 'crash', exitCode: 0 })).toBe('[render] All of Me: server (fallback: crash, exit 0)');
  });

  it('a hosted chart with no mirrored score', () => {
    expect(renderConsoleLine('All of Me', { kind: 'not-in-library' })).toBe('[render] All of Me: server (not in your library)');
  });

  it('a hosted chart whose device copy is not current yet', () => {
    expect(renderConsoleLine('All of Me', { kind: 'library-behind' })).toBe('[render] All of Me: server (device copy not current yet)');
  });

  it('library-off', () => {
    expect(renderConsoleLine('All of Me', { kind: 'library-off' })).toBe('[render] All of Me: server (device library off)');
  });

  it('a score error with nothing to fall back to', () => {
    expect(renderConsoleLine('My Tune', { kind: 'failed-here', reason: 'compile', exitCode: 1 })).toBe('[render] My Tune: failed here (compile, exit 1)');
    expect(renderConsoleLine('My Tune', { kind: 'failed-here', reason: 'compile' })).toBe('[render] My Tune: failed here (compile)');
  });
});

describe('logTail', () => {
  it('the last three non-empty lines, joined with newlines', () => {
    expect(logTail(['one', '', 'two', '   ', 'three', 'four', ''])).toBe('two\nthree\nfour');
  });

  it('splits multi-line entries and drops trailing whitespace', () => {
    expect(logTail(['a\nb  ', 'c\n\nd\n'])).toBe('b\nc\nd');
  });

  it('keeps the end of a tail longer than 300 characters', () => {
    const tail = logTail(['x'.repeat(200), 'y'.repeat(200), 'Core/a.ly:3:1: error: syntax error']);
    expect(tail).toHaveLength(300);
    expect(tail.endsWith('Core/a.ly:3:1: error: syntax error')).toBe(true);
  });

  it('empty logs give an empty tail', () => {
    expect(logTail([])).toBe('');
    expect(logTail(['', '  '])).toBe('');
  });
});

describe('createFallbackDeduper', () => {
  it('true the first time per (title, reason), false after', () => {
    const first = createFallbackDeduper();
    expect(first('All of Me', 'compile')).toBe(true);
    expect(first('All of Me', 'compile')).toBe(false);
    expect(first('All of Me', 'crash')).toBe(true);
    expect(first('Blue Bossa', 'compile')).toBe(true);
  });

  it('two dedupers keep separate records', () => {
    const a = createFallbackDeduper();
    const b = createFallbackDeduper();
    expect(a('All of Me', 'no-include')).toBe(true);
    expect(b('All of Me', 'no-include')).toBe(true);
  });
});
