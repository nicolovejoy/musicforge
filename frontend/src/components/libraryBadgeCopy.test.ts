import { describe, it, expect } from 'vitest';
import { libraryBadgeText, libraryBadgeLabel, LIBRARY_BADGE_LABEL } from './libraryBadgeCopy';

describe('libraryBadgeText', () => {
  it.each([
    [4, 6, '4 new, 6 changed charts'],
    [4, 0, '4 new charts'],
    [0, 6, '6 changed charts'],
    [1, 0, '1 new chart'],
    [0, 1, '1 changed chart'],
    [1, 1, '1 new, 1 changed charts'],
    [0, 0, null],
  ])('%i new and %i changed read %s', (newCount, changedCount, expected) => {
    expect(libraryBadgeText(newCount, changedCount)).toBe(expected);
  });

  it('names the action', () => {
    expect(LIBRARY_BADGE_LABEL).toBe('Show the updated charts');
  });

  it('the button name is the visible text followed by the action', () => {
    expect(libraryBadgeLabel('4 new, 6 changed charts')).toBe('4 new, 6 changed charts. Show the updated charts');
    expect(libraryBadgeLabel('1 new chart')).toBe('1 new chart. Show the updated charts');
  });
});
