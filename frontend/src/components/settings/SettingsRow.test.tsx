// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SettingsRow } from './SettingsRow';

afterEach(cleanup);

describe('SettingsRow', () => {
  it('is one button carrying the label and the summary in its accessible name', () => {
    render(<SettingsRow label="Chart Options" summary="Note names off · YouTube · toolbar 1 of 4" onClick={() => {}} />);
    // #410 constraint: must NOT be reachable as the exact name "Chart Options"
    // — the viewer's key chip owns that accessible name (PDFViewer.tsx:1027).
    expect(screen.queryByRole('button', { name: 'Chart Options' })).toBeNull();
    expect(screen.getByRole('button', { name: /Chart Options/ })).toBeTruthy();
  });

  it('fires onClick', () => {
    const onClick = vi.fn();
    render(<SettingsRow label="Bands" summary="Swing Band" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: /Bands/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders a trailing value when given', () => {
    render(<SettingsRow label="Instrument" value="Trumpet" onClick={() => {}} />);
    expect(screen.getByText('Trumpet')).toBeTruthy();
  });

  it('omits the summary line when empty', () => {
    const { container } = render(<SettingsRow label="Bands" summary="" onClick={() => {}} />);
    expect(container.querySelectorAll('[data-testid="settings-row-summary"]').length).toBe(0);
  });
});
