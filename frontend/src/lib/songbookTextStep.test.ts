import { describe, it, expect } from 'vitest';
import {
  TEXT_STEP_DEFAULT, TEXT_STEP_FACTOR, TEXT_STEP_MAX, TEXT_STEP_MIN,
  clampTextStep, resolvePageTextStep, textStepFactor, textStepLabel,
} from './songbookTextStep';

describe('songbookTextStep', () => {
  it('has a range of one smaller to three larger', () => {
    expect([TEXT_STEP_MIN, TEXT_STEP_DEFAULT, TEXT_STEP_MAX]).toEqual([-1, 0, 3]);
  });

  it('clamps into range and rounds to a whole step', () => {
    expect(clampTextStep(2)).toBe(2);
    expect(clampTextStep(9)).toBe(3);
    expect(clampTextStep(-5)).toBe(-1);
    expect(clampTextStep(1.6)).toBe(2);
  });

  it('turns anything that is not a finite number into the default', () => {
    for (const bad of [NaN, Infinity, -Infinity, undefined, null, '2', {}, []]) {
      expect(clampTextStep(bad)).toBe(0);
    }
  });

  it('step 0 leaves the auto-fit size alone', () => {
    expect(textStepFactor(0)).toBe(1);
  });

  it('each step multiplies the size by the factor', () => {
    expect(textStepFactor(1)).toBeCloseTo(TEXT_STEP_FACTOR, 5);
    expect(textStepFactor(2)).toBeCloseTo(TEXT_STEP_FACTOR ** 2, 5);
    expect(textStepFactor(-1)).toBeCloseTo(1 / TEXT_STEP_FACTOR, 5);
  });

  it('the factor clamps an out-of-range step', () => {
    expect(textStepFactor(99)).toBeCloseTo(TEXT_STEP_FACTOR ** 3, 5);
  });

  it('labels the step for the modal', () => {
    expect(textStepLabel(0)).toBe('Auto');
    expect(textStepLabel(2)).toBe('+2');
    expect(textStepLabel(-1)).toBe('−1');
  });

  it('resolves from stored defaults', () => {
    expect(resolvePageTextStep(undefined)).toBe(0);
    expect(resolvePageTextStep({})).toBe(0);
    expect(resolvePageTextStep({ pageTextStep: 2 })).toBe(2);
    expect(resolvePageTextStep({ pageTextStep: 40 })).toBe(3);
    expect(resolvePageTextStep({ textScale: 5, pageTextStep: NaN })).toBe(0);
  });
});
