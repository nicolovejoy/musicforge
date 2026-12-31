import { describe, it, expect } from 'vitest';
import {
  SINK_VALUE,
  SINK_CARET,
  sinkShouldHoldFocus,
  sinkShouldRelease,
  type SinkFocusInput,
} from './pedalKeySinkLogic';

const ALL_TRUE: SinkFocusInput = { touchDevice: true, enabled: true, focusIsFree: true, pageVisible: true };

describe('sink constants', () => {
  it('four no-break spaces, caret in the middle', () => {
    expect(SINK_VALUE).toBe('\u00a0\u00a0\u00a0\u00a0');
    expect(SINK_CARET).toBe(2);
  });
});

describe('sinkShouldHoldFocus', () => {
  it('all four true → true', () => {
    expect(sinkShouldHoldFocus(ALL_TRUE)).toBe(true);
  });
  for (const key of ['touchDevice', 'enabled', 'focusIsFree', 'pageVisible'] as const) {
    it(`${key} false → false`, () => {
      expect(sinkShouldHoldFocus({ ...ALL_TRUE, [key]: false })).toBe(false);
    });
  }
});

describe('sinkShouldRelease', () => {
  it('disabled while holding focus → true', () => {
    expect(sinkShouldRelease({ enabled: false, sinkHasFocus: true })).toBe(true);
  });
  it('enabled → false', () => {
    expect(sinkShouldRelease({ enabled: true, sinkHasFocus: true })).toBe(false);
  });
  it('not holding focus → false', () => {
    expect(sinkShouldRelease({ enabled: false, sinkHasFocus: false })).toBe(false);
  });
});
