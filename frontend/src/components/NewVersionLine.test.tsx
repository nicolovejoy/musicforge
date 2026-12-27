// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { NewVersionLine } from './NewVersionLine';
import { NEW_VERSION_COPY } from './newVersionCopy';
import { markNewVersionReady, _resetNewVersionReadyForTests } from '@/services/newVersionStatus';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  _resetNewVersionReadyForTests();
});

describe('NewVersionLine', () => {
  it('renders nothing at load', () => {
    render(<NewVersionLine />);
    expect(screen.queryByTestId('new-version-line')).toBeNull();
  });

  it('shows the line and a Reload button once a newer version is ready, without a remount', () => {
    render(<NewVersionLine />);
    act(() => markNewVersionReady());
    const line = screen.getByTestId('new-version-line');
    expect(line.getAttribute('role')).toBe('status');
    expect(line.textContent).toContain(NEW_VERSION_COPY.line);
    expect(screen.getByRole('button', { name: 'Reload' }).getAttribute('type')).toBe('button');
  });

  it('shows at once when the newer version was ready before it mounted', () => {
    markNewVersionReady();
    render(<NewVersionLine />);
    expect(screen.getByTestId('new-version-line')).toBeTruthy();
  });

  it('reloads the page, once, when Reload is pressed', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    render(<NewVersionLine />);
    act(() => markNewVersionReady());
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('takes the parent spacing class and sits in the flow, covering nothing', () => {
    render(<NewVersionLine className="mb-3" />);
    act(() => markNewVersionReady());
    const cls = screen.getByTestId('new-version-line').className;
    expect(cls).toContain('mb-3');
    expect(cls).not.toMatch(/\b(fixed|absolute|sticky)\b/);
  });
});
