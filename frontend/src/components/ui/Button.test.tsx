// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Button } from './Button';
import { createRef } from 'react';

afterEach(cleanup);

describe('Button', () => {
  it('forwards a ref to the native button for focus management', () => {
    const ref = createRef<HTMLButtonElement>();
    render(<Button ref={ref}>Continue</Button>);
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Continue' }));
  });

  it('is a real button and defaults to type="button"', () => {
    // A bare <button> inside a <form> submits it. Every primitive in this
    // app that forgot that shipped a form that reloaded the page.
    render(<Button>Add to Setlist</Button>);
    const el = screen.getByRole('button', { name: 'Add to Setlist' });
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('type')).toBe('button');
  });

  it('keeps an explicit type, so it can still submit a form', () => {
    render(<Button type="submit">Sign In</Button>);
    expect(screen.getByRole('button', { name: 'Sign In' }).getAttribute('type')).toBe('submit');
  });

  it('calls onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Done</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not call onClick when disabled', () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Publish</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  // The kit's rules, pinned at the only level happy-dom can see them.
  it('primary is outlined ink, not a filled blob', () => {
    render(<Button>Add to Setlist</Button>);
    const cls = screen.getByRole('button', { name: 'Add to Setlist' }).className;
    expect(cls).toContain('border-ink-strong');
    expect(cls).toContain('text-ink-strong');
    expect(cls).not.toContain('bg-accent');
  });

  it('reserves the filled ember for the action variant', () => {
    render(<Button variant="action">Follow</Button>);
    const cls = screen.getByRole('button', { name: 'Follow' }).className;
    expect(cls).toContain('bg-accent-strong');
    expect(cls).toContain('text-on-accent');
  });

  it('disabled is a dotted border, never faded opacity', () => {
    render(<Button disabled>Publish</Button>);
    const cls = screen.getByRole('button', { name: 'Publish' }).className;
    expect(cls).toContain('border-dotted');
    expect(cls).not.toContain('opacity-50');
  });

  it('is a 44px target at the default size', () => {
    render(<Button>Done</Button>);
    expect(screen.getByRole('button', { name: 'Done' }).className).toContain('h-11');
  });

  it('appends caller classes rather than replacing the base', () => {
    render(<Button className="w-full">Done</Button>);
    const cls = screen.getByRole('button', { name: 'Done' }).className;
    expect(cls).toContain('w-full');
    expect(cls).toContain('h-11');
  });
});
