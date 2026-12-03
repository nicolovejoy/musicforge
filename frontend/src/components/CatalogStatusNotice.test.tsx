// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { CatalogOutageBanner, CatalogUnavailable, DriveListFailedBanner, DriveReconnectBanner } from './CatalogStatusNotice';

afterEach(cleanup);

describe('CatalogOutageBanner (#291)', () => {
  it('says nothing while the catalog is healthy', () => {
    const { container } = render(
      <CatalogOutageBanner status="live" onRetry={vi.fn()} retrying={false} />
    );
    expect(container.innerHTML).toBe('');
  });

  it('says nothing before the first fetch settles — a spinner is not an outage', () => {
    const { container } = render(
      <CatalogOutageBanner status="loading" onRetry={vi.fn()} retrying={false} />
    );
    expect(container.innerHTML).toBe('');
  });

  it('tells the reader the list may be stale when it came from cache', () => {
    render(<CatalogOutageBanner status="cached" onRetry={vi.fn()} retrying={false} />);
    expect(screen.getByRole('status').textContent).toMatch(/out of date/i);
  });

  it('offers a retry and reports it in flight', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <CatalogOutageBanner status="cached" onRetry={onRetry} retrying={false} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<CatalogOutageBanner status="cached" onRetry={onRetry} retrying={true} />);
    const button = screen.getByRole('button', { name: /retrying/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  // A banner over a chart during a gig would be worse than the outage.
  it('sits in normal flow, never fixed over the page', () => {
    render(<CatalogOutageBanner status="cached" onRetry={vi.fn()} retrying={false} />);
    expect(screen.getByRole('status').className).not.toMatch(/\bfixed\b/);
  });

  it('does not print', () => {
    render(<CatalogOutageBanner status="cached" onRetry={vi.fn()} retrying={false} />);
    expect(screen.getByRole('status').className).toContain('print:hidden');
  });
});

describe('CatalogUnavailable (#291)', () => {
  it('explains the dead end instead of spinning', () => {
    render(<CatalogUnavailable onRetry={vi.fn()} retrying={false} />);
    expect(screen.getByText(/can't reach the server/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('retries on demand', () => {
    const onRetry = vi.fn();
    render(<CatalogUnavailable onRetry={onRetry} retrying={false} />);
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('disables the button while a retry is in flight', () => {
    render(<CatalogUnavailable onRetry={vi.fn()} retrying={true} />);
    const button = screen.getByRole('button', { name: /retrying/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});

describe('DriveListFailedBanner', () => {
  it('renders nothing without an error', () => {
    const { container } = render(<DriveListFailedBanner error={null} onRetry={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
  it('names the Drive failure and retries', () => {
    const onRetry = vi.fn();
    render(<DriveListFailedBanner error="boom" onRetry={onRetry} />);
    expect(screen.getByRole('status').textContent).toContain("Couldn't load your Drive charts. Your shared charts are still here.");
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('DriveReconnectBanner (#481)', () => {
  it('renders nothing when no reconnect is needed', () => {
    const { container } = render(<DriveReconnectBanner show={false} connecting={false} error={null} onConnect={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('names the problem and offers an interactive Connect', () => {
    const onConnect = vi.fn();
    render(<DriveReconnectBanner show connecting={false} error={null} onConnect={onConnect} />);
    expect(screen.getByRole('status').textContent).toMatch(/needs to be reconnected/);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('disables the button while connecting and shows a failed attempt inline', () => {
    const { rerender } = render(<DriveReconnectBanner show connecting error={null} onConnect={vi.fn()} />);
    expect((screen.getByRole('button', { name: /connecting/i }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<DriveReconnectBanner show connecting={false} error="Could not connect to Google Drive. Try again." onConnect={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toMatch(/Could not connect/);
  });
});
