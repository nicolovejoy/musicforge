// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MicroLabel } from './MicroLabel';

afterEach(cleanup);

describe('MicroLabel', () => {
  it('renders its text in a span by default', () => {
    render(<MicroLabel>Preferred</MicroLabel>);
    expect(screen.getByText('Preferred').tagName).toBe('SPAN');
  });

  // happy-dom does no layout, so classes pin the kit's typography contract.
  it('is the kit micro-label: mono, 11px, 14px line height, tracked, uppercase, 500', () => {
    render(<MicroLabel>Preferred</MicroLabel>);
    const el = screen.getByText('Preferred');
    for (const cls of ['font-mono', 'text-[11px]', 'leading-[14px]', 'tracking-[0.08em]', 'uppercase', 'font-medium']) {
      expect(el.classList.contains(cls), cls).toBe(true);
    }
  });

  it('defaults to the faintest tier', () => {
    render(<MicroLabel>Rest</MicroLabel>);
    expect(screen.getByText('Rest').classList.contains('text-ink-faint')).toBe(true);
  });

  it.each([
    ['muted', 'text-ink-muted'],
    ['faint', 'text-ink-faint'],
    ['accent', 'text-accent'],
    ['danger', 'text-danger'],
  ] as const)('renders the %s tone', (tone, expectedClass) => {
    render(<MicroLabel tone={tone}>Live</MicroLabel>);
    expect(screen.getByText('Live').classList.contains(expectedClass)).toBe(true);
  });

  it('appends caller classes rather than replacing the base', () => {
    render(<MicroLabel className="ml-2">Rest</MicroLabel>);
    const el = screen.getByText('Rest');
    expect(el.className.endsWith(' ml-2')).toBe(true);
    expect(el.classList.contains('font-mono')).toBe(true);
  });

  it('can render as a div', () => {
    render(<MicroLabel as="div">Section</MicroLabel>);
    expect(screen.getByText('Section').tagName).toBe('DIV');
  });
});
