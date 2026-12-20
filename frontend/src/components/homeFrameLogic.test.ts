import { describe, it, expect } from 'vitest';
import { homeFrameClasses, WHATS_NEW_LINE_CLASS, WIDE_CATALOG_PX } from './homeFrameLogic';

describe('homeFrameClasses, wide', () => {
  const c = homeFrameClasses({ wide: true, typing: false });

  it('is a grid: the launcher takes what is left, the catalog column is 560 px', () => {
    expect(c.frame).toContain('grid-cols-[minmax(0,1fr)_560px]');
    expect(c.frame).toContain('grid-rows-[auto_minmax(0,1fr)]');
    expect(c.frame).toContain(`${WIDE_CATALOG_PX}px`);
  });

  it('puts the hero top right, the launcher left over both rows, the catalog bottom right', () => {
    expect(c.hero).toContain('col-start-2 row-start-1');
    expect(c.launcher).toContain('col-start-1 row-span-2');
    expect(c.launcher).toContain('overflow-y-auto');
    expect(c.section).toContain('col-start-2 row-start-2');
  });

  it('ends the catalog pane above the feedback button in the bottom right corner', () => {
    expect(c.section.split(' ')).toContain('pb-16');
  });

  it('does not depend on whether something is typed', () => {
    expect(homeFrameClasses({ wide: true, typing: true })).toEqual(c);
  });
});

describe('homeFrameClasses, narrow', () => {
  it('is one column in DOM order, not a grid', () => {
    const c = homeFrameClasses({ wide: false, typing: false });
    expect(c.frame).toContain('max-w-[1072px]');
    expect(c.frame).not.toContain('grid');
    expect(c.hero).toBe('');
    expect(c.launcher).toBe('');
  });

  it('closes the gap above the section while typing', () => {
    expect(homeFrameClasses({ wide: false, typing: true }).section).toBe('mt-4');
    expect(homeFrameClasses({ wide: false, typing: false }).section).toBe('mt-10 md:mt-12');
  });

  it('WIDE_CATALOG_PX is 560', () => {
    expect(WIDE_CATALOG_PX).toBe(560);
  });
});

describe('WHATS_NEW_LINE_CLASS', () => {
  const classes = WHATS_NEW_LINE_CLASS.split(' ');

  it('wraps to two lines at most under 1024 px', () => {
    expect(classes).toContain('max-lg:line-clamp-2');
    // Nothing that holds the line to one row below the switch.
    expect(classes).not.toContain('truncate');
    expect(classes).not.toContain('whitespace-nowrap');
  });

  it('is a block that truncates at 1024 px and up, so it cannot widen the launcher pane', () => {
    expect(classes).toContain('lg:block');
    expect(classes).toContain('lg:truncate');
  });
});
