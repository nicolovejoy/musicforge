import { describe, it, expect } from 'vitest';
import { hasCommandModifier } from './keyModifiers';

const none = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

describe('hasCommandModifier', () => {
  it('is false for a bare key', () => {
    expect(hasCommandModifier(none)).toBe(false);
  });

  it('is true when Cmd (meta) is held', () => {
    expect(hasCommandModifier({ ...none, metaKey: true })).toBe(true);
  });

  it('is true when Ctrl is held', () => {
    expect(hasCommandModifier({ ...none, ctrlKey: true })).toBe(true);
  });

  it('is true when Alt/Option is held', () => {
    expect(hasCommandModifier({ ...none, altKey: true })).toBe(true);
  });

  it('is false for Shift alone: Shift only changes the character', () => {
    const shiftOnly = { ...none, shiftKey: true };
    expect(hasCommandModifier(shiftOnly)).toBe(false);
  });
});
