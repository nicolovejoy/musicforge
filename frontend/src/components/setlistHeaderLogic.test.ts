import { describe, it, expect } from 'vitest';
import { HEADER_ACTION_CLASS, PAGE_TITLE_CLASS, SETLISTS_TITLE } from './setlistHeaderLogic';

describe('setlistHeaderLogic', () => {
  it('titles the page in the same style as Settings, History and Song Forge', () => {
    expect(SETLISTS_TITLE).toBe('Setlists');
    expect(PAGE_TITLE_CLASS).toBe('text-xl font-bold text-ink-hover');
  });

  it('keeps a 44 px tap height below md for the header actions', () => {
    expect(HEADER_ACTION_CLASS).toContain('max-md:h-11');
  });
});
