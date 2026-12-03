// @vitest-environment happy-dom
//
// #465 — the shared shell extracted from SettingsSheet, AccountSheet's
// ResetChartsConfirmDialog and GroupsSection's SubModal. The focus-trap and
// Escape behaviour is already pinned by useDialogChrome.test.tsx; this file
// pins the shell itself: dialog semantics, and the two backdrop-click
// postures the three original shells had (close vs. deliberately not).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Modal } from './Modal';
import { __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe('Modal', () => {
  it('renders a labelled dialog', () => {
    render(
      <Modal onClose={vi.fn()} titleId="t1">
        <h2 id="t1">Title</h2>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('t1');
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose} titleId="t1">
        <h2 id="t1">Title</h2>
      </Modal>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on a backdrop click by default', () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose} titleId="t1" backdropTestId="backdrop">
        <h2 id="t1">Title</h2>
      </Modal>,
    );
    fireEvent.click(screen.getByTestId('backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when a click inside the panel bubbles to the backdrop', () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose} titleId="t1">
        <h2 id="t1">Title</h2>
        <button>inside</button>
      </Modal>,
    );
    fireEvent.click(screen.getByText('inside'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closeOnBackdropClick=false leaves the backdrop inert, as GroupsSection.SubModal needs', () => {
    const onClose = vi.fn();
    render(
      <Modal onClose={onClose} titleId="t1" closeOnBackdropClick={false} backdropTestId="backdrop">
        <h2 id="t1">Title</h2>
      </Modal>,
    );
    fireEvent.click(screen.getByTestId('backdrop'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
