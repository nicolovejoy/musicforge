// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Row } from './Row';

afterEach(cleanup);

describe('Row', () => {
  it('is a plain container when it does nothing', () => {
    render(<Row>Autumn Leaves</Row>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Autumn Leaves')).toBeTruthy();
  });

  it('is a real button when it is tappable, so it is keyboard reachable', () => {
    const onClick = vi.fn();
    render(<Row onClick={onClick} ariaLabel="Open Autumn Leaves">Autumn Leaves</Row>);
    const el = screen.getByRole('button', { name: 'Open Autumn Leaves' });
    expect(el.getAttribute('type')).toBe('button');
    fireEvent.click(el);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('separates rows with one hairline rule, not a card', () => {
    render(<Row>Autumn Leaves</Row>);
    const cls = screen.getByText('Autumn Leaves').className;
    expect(cls).toContain('border-b');
    expect(cls).toContain('border-line');
    expect(cls).not.toContain('shadow');
    expect(cls).not.toContain('rounded');
  });

  // Ruling 11, verbatim: "1 ember outline, lovely." The session had
  // recommended an ink fill; Nico overrode it.
  it('marks the selected row with a 2px ember outline and ink text, not a fill', () => {
    render(<Row state="selected">Autumn Leaves</Row>);
    const cls = screen.getByText('Autumn Leaves').className;
    expect(cls).toContain('outline-2');
    expect(cls).toContain('outline-accent-strong');
    expect(cls).toContain('text-ink-strong');
    expect(cls).toContain('font-semibold');
    expect(cls).not.toContain('bg-accent');
    expect(cls).not.toContain('bg-ink');
  });

  // The outline is inset so selecting a row cannot change its height and
  // shove every row below it down by 2px.
  it('insets the outline, so selection does not reflow the list', () => {
    render(<Row state="selected">Autumn Leaves</Row>);
    expect(screen.getByText('Autumn Leaves').className).toContain('outline-offset-[-2px]');
  });

  // The app-wide :focus-visible shorthand would otherwise replace the
  // selected ember outline. Reassert it while adding a distinct outer ring.
  it('keeps the inset ember outline and adds an outer focus ring for a selected button row', () => {
    render(<Row onClick={() => {}} state="selected">Autumn Leaves</Row>);
    const cls = screen.getByRole('button', { name: 'Autumn Leaves' }).className;
    expect(cls).toContain('focus-visible:outline-2');
    expect(cls).toContain('focus-visible:outline-accent-strong');
    expect(cls).toContain('focus-visible:outline-offset-[-2px]');
    expect(cls).toContain('focus-visible:ring-2');
    expect(cls).toContain('focus-visible:ring-focus');
    expect(cls).toContain('focus-visible:ring-offset-2');
    expect(cls).toContain('focus-visible:ring-offset-ground');
  });

  it('does not add the selected focus ring to an unselected button row', () => {
    render(<Row onClick={() => {}}>Autumn Leaves</Row>);
    expect(screen.getByRole('button', { name: 'Autumn Leaves' }).className).not.toContain('focus-visible:ring-2');
  });

  it('is a 60px row, the kit height', () => {
    render(<Row>Autumn Leaves</Row>);
    const classes = screen.getByText('Autumn Leaves').className;
    expect(classes).toContain('min-h-[60px]');
    expect(classes.split(/\s+/)).not.toContain('h-[60px]');
  });

  it('announces selection to assistive tech, not only in colour', () => {
    render(<Row onClick={() => {}} state="selected" ariaLabel="Autumn Leaves">Autumn Leaves</Row>);
    expect(screen.getByRole('button', { name: 'Autumn Leaves' }).getAttribute('aria-current')).toBe('true');
  });
});
