// "Is any modal open other than this one": what a dialog that opens by itself
// asks before it shows, so it never stacks on a dialog a page owns and never
// holds itself back by being on the stack.
import { describe, it, expect, afterEach } from 'vitest';
import { __resetDialogStack, otherDialogOpen, pushDialog } from './dialogStack';

afterEach(() => __resetDialogStack());

describe('otherDialogOpen', () => {
  it('is false with nothing open', () => {
    expect(otherDialogOpen('notice')).toBe(false);
  });

  it('is false when the only dialog open is the one asking', () => {
    pushDialog({ onClose: () => {}, id: 'notice' });
    expect(otherDialogOpen('notice')).toBe(false);
  });

  it('is true for a dialog with no id, and for one with another id', () => {
    const pop = pushDialog({ onClose: () => {} });
    expect(otherDialogOpen('notice')).toBe(true);
    pop();
    expect(otherDialogOpen('notice')).toBe(false);
    pushDialog({ onClose: () => {}, id: 'something-else' });
    expect(otherDialogOpen('notice')).toBe(true);
  });

  it('is true when another dialog is open beside the one asking, and false again once it closes', () => {
    pushDialog({ onClose: () => {}, id: 'notice' });
    const pop = pushDialog({ onClose: () => {} });
    expect(otherDialogOpen('notice')).toBe(true);
    pop();
    expect(otherDialogOpen('notice')).toBe(false);
  });
});
