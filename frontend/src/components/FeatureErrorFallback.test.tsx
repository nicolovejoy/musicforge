// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { FeatureErrorFallback } from './FeatureErrorFallback';

describe('FeatureErrorFallback', () => {
  afterEach(cleanup);

  it('shows the label and a Reload button', () => {
    const { container } = render(<FeatureErrorFallback label="Chart viewer" />);
    expect(screen.getByText('Chart viewer hit an error')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(container.firstElementChild?.getAttribute('data-ground')).toBe('studio');
  });

  it('omits Close when no onClose is given', () => {
    render(<FeatureErrorFallback label="Groove Sync follower" />);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('renders Close and wires it to onClose', () => {
    const onClose = vi.fn();
    render(<FeatureErrorFallback label="Chart viewer" onClose={onClose} />);
    screen.getByRole('button', { name: 'Close' }).click();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
