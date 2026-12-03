import { describe, it, expect } from 'vitest';
import { computeKeyboardInset } from './keyboardInsetLogic';

describe('computeKeyboardInset', () => {
  it('is 0 when the visual viewport matches the layout viewport (no keyboard)', () => {
    expect(computeKeyboardInset(844, 844, 0)).toBe(0);
  });

  it('is the gap when a keyboard has shrunk the visual viewport', () => {
    // A ~300px software keyboard on an 844-tall phone.
    expect(computeKeyboardInset(844, 544, 0)).toBe(300);
  });

  it('accounts for visualViewport.offsetTop (the page scrolled under the keyboard)', () => {
    expect(computeKeyboardInset(844, 500, 20)).toBe(324);
  });

  it('never goes negative — a larger visual viewport than layout is not a keyboard', () => {
    expect(computeKeyboardInset(844, 900, 0)).toBe(0);
  });

  it('rounds to a whole pixel', () => {
    expect(computeKeyboardInset(844.6, 544.2, 0)).toBe(300);
  });
});
