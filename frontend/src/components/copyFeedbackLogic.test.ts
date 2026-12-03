import { describe, expect, it, vi } from 'vitest';
import { COPIED_MS, copyText } from './copyFeedbackLogic';
import copy from '@/content/copyFeedback.json';

describe('copyText (#1094)', () => {
  it('is true once the clipboard write has resolved', async () => {
    const write = vi.fn(async () => {});
    await expect(copyText('swing', write)).resolves.toBe(true);
    expect(write).toHaveBeenCalledWith('swing');
  });

  it('is false when the clipboard refuses the write', async () => {
    const write = vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError'); });
    await expect(copyText('swing', write)).resolves.toBe(false);
  });

  it('is false when the write throws before it returns a promise', async () => {
    const write = vi.fn(() => { throw new TypeError('no clipboard'); });
    await expect(copyText('swing', write)).resolves.toBe(false);
  });

  it('is false when there is no clipboard to write to', async () => {
    await expect(copyText('swing', undefined)).resolves.toBe(false);
  });
});

describe('the copy-feedback constants (#1094)', () => {
  it('holds "Copied!" for two seconds, as Copy invite link does', () => {
    expect(COPIED_MS).toBe(2000);
    expect(copy.copied).toBe('Copied!');
    expect(copy.clickToCopy).toBe('Click to copy');
  });
});
