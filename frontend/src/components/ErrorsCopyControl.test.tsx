// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorsCopyControl } from './ErrorsCopyControl';
import { COPY_ROW_CAP } from './errorsCopyLogic';
import type { ClientErrorDoc } from './usageDashboardLogic';

vi.mock('../firebase', () => ({ db: {} }));

const writeText = vi.fn<(text: string) => Promise<void>>();

function setClipboard() {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

const recent = (id: string, msAgo: number): ClientErrorDoc => ({
  id,
  message: `Boom ${id}`,
  platform: 'web',
  uid: 'u1',
  receivedAt: new Date(Date.now() - msAgo),
});

afterEach(() => {
  cleanup();
  writeText.mockReset();
});

describe('ErrorsCopyControl (#793)', () => {
  it('defaults to 12h and asks for errors since 12 hours ago', async () => {
    setClipboard();
    writeText.mockResolvedValue();
    const fetchErrors = vi.fn().mockResolvedValue([recent('a', 1000)]);
    render(<ErrorsCopyControl names={{ u1: 'Nico' }} fetchErrors={fetchErrors} />);
    expect(screen.getByRole('button', { name: '12h' }).getAttribute('aria-pressed')).toBe('true');
    const before = Date.now();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect((await screen.findByRole('status')).textContent).toBe('Copied 1 error');
    const [since, cap] = fetchErrors.mock.calls[0];
    expect(cap).toBe(COPY_ROW_CAP);
    expect(before - (since as Date).getTime()).toBeGreaterThanOrEqual(12 * 60 * 60 * 1000 - 50);
    expect(before - (since as Date).getTime()).toBeLessThan(12 * 60 * 60 * 1000 + 1000);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('\tBoom a\tNico\t');
  });

  it('uses the picked window and copies every row in it', async () => {
    setClipboard();
    writeText.mockResolvedValue();
    const fetchErrors = vi.fn().mockResolvedValue([recent('a', 1000), recent('b', 2 * 24 * 60 * 60 * 1000)]);
    render(<ErrorsCopyControl names={{}} fetchErrors={fetchErrors} />);
    fireEvent.click(screen.getByRole('button', { name: '7d' }));
    expect(screen.getByRole('button', { name: '7d' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect((await screen.findByRole('status')).textContent).toBe('Copied 2 errors');
    expect(writeText.mock.calls[0][0].split('\n')).toHaveLength(2);
  });

  it('shows a visible failure when the clipboard is refused', async () => {
    setClipboard();
    writeText.mockRejectedValue(new Error('NotAllowedError'));
    render(<ErrorsCopyControl names={{}} fetchErrors={vi.fn().mockResolvedValue([recent('a', 1000)])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The browser refused the clipboard');
  });

  it('shows a visible failure when the read fails, and writes nothing', async () => {
    setClipboard();
    render(<ErrorsCopyControl names={{}} fetchErrors={vi.fn().mockRejectedValue(new Error('denied'))} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't load the errors to copy");
    expect(writeText).not.toHaveBeenCalled();
  });

  it('says so on an empty window and writes nothing', async () => {
    setClipboard();
    render(<ErrorsCopyControl names={{}} fetchErrors={vi.fn().mockResolvedValue([])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect((await screen.findByRole('status')).textContent).toBe('No errors in this window');
    expect(writeText).not.toHaveBeenCalled();
  });
});
