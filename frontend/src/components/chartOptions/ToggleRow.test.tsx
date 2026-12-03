// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ToggleRow } from './ToggleRow';

afterEach(cleanup);

describe('ToggleRow', () => {
  it('is one aria-pressed button named by its label', () => {
    render(<ToggleRow label="Hide lyrics" on={false} onToggle={() => {}} />);
    const button = screen.getByRole('button', { name: 'Hide lyrics' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.classList.contains('w-full')).toBe(true);
  });

  it('outlines the on state with an ink track and a ground knob, never an ember fill', () => {
    render(<ToggleRow label="Note names" on onToggle={() => {}} />);
    const button = screen.getByRole('button', { name: 'Note names' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.classList.contains('outline-accent-strong')).toBe(true);
    expect(button.querySelector('.bg-accent-strong')).toBeNull();
    expect(button.querySelector('.bg-ink-strong')).not.toBeNull();
    expect(button.querySelector('.bg-ground')).not.toBeNull();
  });

  it('calls onToggle on click', () => {
    const onToggle = vi.fn();
    render(<ToggleRow label="Skip the intro" on={false} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip the intro' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
