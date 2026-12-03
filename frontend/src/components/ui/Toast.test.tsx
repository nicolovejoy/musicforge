// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Toast } from './Toast';

afterEach(cleanup);

describe('Toast', () => {
  it('announces itself politely, without stealing focus', () => {
    render(<Toast>Added to Friday Rehearsal</Toast>);
    const el = screen.getByRole('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.textContent).toContain('Added to Friday Rehearsal');
  });

  it('is the inverted bar from the kit: ink ground, ground-coloured label', () => {
    render(<Toast>Added to Friday Rehearsal</Toast>);
    const cls = screen.getByRole('status').className;
    expect(cls).toContain('bg-ink-strong');
    expect(cls).toContain('text-ground');
  });

  it('takes the danger tone for a failure', () => {
    render(<Toast tone="danger">Could not save</Toast>);
    expect(screen.getByRole('status').className).toContain('bg-danger-strong');
  });

  it('hides a decorative leading glyph from the a11y tree', () => {
    render(<Toast leading={<svg data-testid="tick" />}>Added</Toast>);
    expect(screen.getByTestId('tick').parentElement?.getAttribute('aria-hidden')).toBe('true');
  });
});
