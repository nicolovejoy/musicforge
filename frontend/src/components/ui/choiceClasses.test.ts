import { describe, expect, it } from 'vitest';
import { choiceClasses } from './choiceClasses';

describe('choiceClasses — ruling 11', () => {
  it('selects with the Row inset 2px ember outline, ink at 600, and no fill', () => {
    const classes = choiceClasses(true).split(' ');
    for (const token of ['bg-transparent', 'text-ink-strong', 'font-semibold', 'outline', 'outline-2', 'outline-offset-[-2px]', 'outline-accent-strong']) {
      expect(classes).toContain(token);
    }
    expect(classes.some(c => /^(bg-(accent|forge)|text-on-accent)/.test(c))).toBe(false);
  });
  it('leaves an unselected choice without selection outline or weight', () => {
    const classes = choiceClasses(false).split(' ');
    expect(classes).toContain('text-ink');
    expect(classes).not.toContain('outline-accent-strong');
    expect(classes).not.toContain('font-semibold');
  });
  it('keeps the selection outline at keyboard focus with a separate ink ring', () => {
    const classes = choiceClasses(true).split(' ');
    for (const token of ['focus-visible:outline-accent-strong', 'focus-visible:outline-2', 'focus-visible:outline-offset-[-2px]', 'focus-visible:ring-2', 'focus-visible:ring-focus', 'focus-visible:ring-offset-2', 'focus-visible:ring-offset-ground']) {
      expect(classes).toContain(token);
    }
  });
});
