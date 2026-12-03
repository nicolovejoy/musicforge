// @vitest-environment jsdom
// The details fields with guesses marked (chart import Phase 2, Task 9): a marked field is tinted and described by
// where its value was read from; without marks the fields draw as Phase 1's.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PdfDetailsFields } from './PdfDetailsFields';
import type { PdfDetailsDraft } from '@/utils/pdfDetailsLogic';

const DRAFT: PdfDetailsDraft = { title: 'St. Louis Blues', composer: '', writtenFor: 'Bb', pageKey: 'g' };

/** The text an element's aria-describedby points at; null when it has none. */
function description(el: HTMLElement): string | null {
  const ids = el.getAttribute('aria-describedby');
  if (!ids) return null;
  return ids.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

describe('PdfDetailsFields', () => {
  it('describes each marked field by where it was read from', () => {
    render(<PdfDetailsFields value={DRAFT} onChange={vi.fn()}
      marks={{ title: { source: 'pageTop' }, writtenFor: { source: 'fileName' } }} />);
    const title = screen.getByLabelText('Title');
    expect(description(title)).toBe('Read from the top of page 1');
    expect(title.className).toContain('bg-accent-tint');
    expect(title.className).toContain('border-accent');
    const writtenFor = screen.getByRole('group', { name: 'Written for' });
    expect(description(writtenFor)).toBe('Read from the file name');
    expect(writtenFor.className).toContain('bg-accent-tint');
    expect(description(screen.getByLabelText('Composer'))).toBeNull();
    expect(screen.getByLabelText('Composer').className).not.toContain('bg-accent-tint');
    expect(description(screen.getByLabelText('Key, as written on the page'))).toBeNull();
  });

  it('draws no mark without marks', () => {
    const { container } = render(<PdfDetailsFields value={DRAFT} onChange={vi.fn()} />);
    expect(container.querySelector('.bg-accent-tint')).toBeNull();
    expect(container.querySelector('[aria-describedby]')).toBeNull();
  });
});
