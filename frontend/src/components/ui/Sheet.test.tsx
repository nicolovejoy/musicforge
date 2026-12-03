// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Sheet } from './Sheet';

afterEach(cleanup);

describe('Sheet', () => {
  it('is a dialog labelled by its own heading', () => {
    render(<Sheet title="Set Break" onClose={() => {}}>body</Sheet>);
    const dialog = screen.getByRole('dialog', { name: 'Set Break' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
  });

  it('renders a subtitle beside the title without adding it to the accessible name', () => {
    render(<Sheet title="Set Break" subtitle="All of Me" onClose={() => {}}>body</Sheet>);

    expect(screen.getByText('All of Me')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Set Break' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: /All of Me/ })).toBeNull();
  });

  it('closes from its own control', () => {
    const onClose = vi.fn();
    render(<Sheet title="Set Break" onClose={onClose}>body</Sheet>);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('is a bordered panel on the page ground — a rule, not a shadow', () => {
    render(<Sheet title="Set Break" onClose={() => {}}>body</Sheet>);
    const cls = screen.getByRole('dialog').className;
    expect(cls).toContain('bg-ground');
    expect(cls).toContain('border-line');
    expect(cls).not.toContain('shadow-2xl');
  });

  it('uses the wide panel width only when requested', () => {
    const { rerender } = render(<Sheet title="Set Break" onClose={() => {}}>body</Sheet>);
    expect(screen.getByRole('dialog').className).toContain('max-w-md');

    rerender(<Sheet title="Set Break" wide onClose={() => {}}>body</Sheet>);
    const cls = screen.getByRole('dialog').className;
    expect(cls).toContain('max-w-xl');
    expect(cls).not.toContain('max-w-md');
  });

  it('closes from the backdrop without treating panel clicks as outside clicks', () => {
    const onClose = vi.fn();
    render(<Sheet title="Set Break" onClose={onClose}>body</Sheet>);

    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape through the shared modal stack', () => {
    const onClose = vi.fn();
    render(<Sheet title="Set Break" onClose={onClose}>body</Sheet>);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', bubbles: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
