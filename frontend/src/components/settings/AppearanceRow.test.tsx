// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { APPEARANCE_STORAGE_KEY, appearance } from '@/utils/theme';
import { AppearanceRow } from './AppearanceRow';

beforeEach(() => {
  localStorage.clear();
  appearance.start();
});

afterEach(() => {
  cleanup();
  appearance.stop();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

const group = () => screen.getByRole('radiogroup', { name: 'Appearance' });
const checked = () => within(group()).getAllByRole('radio')
  .filter(r => r.getAttribute('aria-checked') === 'true')
  .map(r => r.textContent);

describe('AppearanceRow (#563)', () => {
  it('offers Paper, Studio and System, never light or dark, and marks Paper by default', () => {
    render(<AppearanceRow />);
    expect(within(group()).getAllByRole('radio').map(r => r.textContent)).toEqual(['Paper', 'Studio', 'System']);
    expect(checked()).toEqual(['Paper']);
    expect(screen.queryByText(/\b(light|dark)\b/i)).toBeNull();
  });

  it('marks the stored choice', () => {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, 'dark');
    appearance.start();
    render(<AppearanceRow />);
    expect(checked()).toEqual(['Studio']);
  });

  it('paints a new choice at once, stores it on the device, and moves the mark', () => {
    render(<AppearanceRow />);
    fireEvent.click(within(group()).getByRole('radio', { name: 'Studio' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe('dark');
    expect(checked()).toEqual(['Studio']);

    fireEvent.click(within(group()).getByRole('radio', { name: 'Paper' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe('light');
    expect(checked()).toEqual(['Paper']);
  });

  it('under System paints what the OS asks for (happy-dom answers not-light)', () => {
    render(<AppearanceRow />);
    fireEvent.click(within(group()).getByRole('radio', { name: 'System' }));
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe('system');
    expect(document.documentElement.getAttribute('data-theme'))
      .toBe(window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    expect(checked()).toEqual(['System']);
  });

  it('says the choice is kept on this device', () => {
    render(<AppearanceRow />);
    expect(screen.getByText('Kept on this device only.')).toBeTruthy();
  });
});
