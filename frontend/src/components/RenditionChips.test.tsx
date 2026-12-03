// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, within } from '@testing-library/react';
import { RenditionChips } from './RenditionChips';
import { FALLBACK } from '@/services/chartOptionsRegistry';

afterEach(cleanup);

describe('RenditionChips (#585 final review M1)', () => {
  it('a shortened chip paints the short label aria-hidden and carries the full text sr-only', () => {
    const { container } = render(
      <RenditionChips
        registry={FALLBACK}
        rendition={{
          title: 'T',
          concertKey: 'c',
          octaveOffset: 0,
          options: { alternateChords: 'oldreal' },
        }}
      />,
    );
    const chip = container.querySelector('[title="Old (illegal) Real Book Chords"]')!;
    expect(chip).toBeTruthy();
    expect(chip.hasAttribute('aria-label')).toBe(false);
    const painted = within(chip as HTMLElement).getByText('Old Real Book');
    expect(painted.getAttribute('aria-hidden')).toBe('true');
    const full = within(chip as HTMLElement).getByText('Old (illegal) Real Book Chords');
    expect(full.className).toContain('sr-only');
  });

  it('an unshortened chip is just its text, with no duplicate', () => {
    const { container } = render(
      <RenditionChips
        registry={FALLBACK}
        rendition={{ title: 'T', concertKey: 'c', octaveOffset: 0, lyricsLanguage: 'french' }}
      />,
    );
    const chip = container.querySelector('[title="French"]')!;
    expect(chip.textContent).toBe('French');
    expect(chip.querySelector('.sr-only')).toBeNull();
  });
});
