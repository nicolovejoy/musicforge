// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SettingsSheet } from './SettingsSheet';
import { __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe('SettingsSheet', () => {
  it('renders its title and children', () => {
    render(<SettingsSheet title="Bands" onClose={() => {}}><p>body</p></SettingsSheet>);
    expect(screen.getByText('Bands')).toBeTruthy();
    expect(screen.getByText('body')).toBeTruthy();
  });

  it('closes on the X button', () => {
    const onClose = vi.fn();
    render(<SettingsSheet title="Bands" onClose={onClose}><p>body</p></SettingsSheet>);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // #417: Escape is no longer this component's own document listener — the
  // modal stack (utils/dialogStack.ts) owns one capture-phase listener and
  // dispatches only to the innermost registered dialog. Same key, same result;
  // different mechanism.
  it('closes on Escape (via the modal stack)', () => {
    const onClose = vi.fn();
    render(<SettingsSheet title="Bands" onClose={onClose}><p>body</p></SettingsSheet>);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // #416
  it('is a labelled modal dialog', () => {
    render(<SettingsSheet title="Bands" onClose={() => {}}><p>body</p></SettingsSheet>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByText('Bands').id);
  });

  it('moves focus inside the sheet on open', () => {
    render(<SettingsSheet title="Bands" onClose={() => {}}><button>Sign out</button></SettingsSheet>);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('keeps Tab contained inside the sheet (wraps from the last focusable element to the first)', () => {
    render(<SettingsSheet title="Bands" onClose={() => {}}><button>Sign out</button></SettingsSheet>);
    // Close (header) comes before children in DOM order, so Sign out is last.
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    signOut.focus();
    fireEvent.keyDown(signOut, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('closes on a backdrop click but not on a click inside the panel', () => {
    const onClose = vi.fn();
    render(<SettingsSheet title="Bands" onClose={onClose}><p>body</p></SettingsSheet>);
    fireEvent.click(screen.getByText('body'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings-sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves the backdrop inert when closeOnBackdropClick is off', () => {
    const onClose = vi.fn();
    render(<SettingsSheet title="Bands" onClose={onClose} closeOnBackdropClick={false}><p>body</p></SettingsSheet>);
    fireEvent.click(screen.getByTestId('settings-sheet-backdrop'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
