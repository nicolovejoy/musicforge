// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
import { __resetDialogStack } from '@/utils/dialogStack';

// #818: the one in-app confirmation the Bands sheet uses in place of
// window.confirm. It is a real dialog (useDialogChrome through Modal):
// labelled, focus moves in, Escape closes it, and only its confirm button
// runs the handler.

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

function renderDialog(overrides: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) {
  const onConfirm = vi.fn(async () => {});
  const onClose = vi.fn();
  render(
    <ConfirmDialog
      title="Delete band"
      body='Delete band "Friday Jazz Trio"? This deletes the band and removes 2 members.'
      confirmLabel="Delete"
      danger
      onConfirm={onConfirm}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onConfirm, onClose };
}

describe('ConfirmDialog', () => {
  it('is a labelled modal dialog that shows the body and takes focus', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByRole('heading', { name: 'Delete band' }).id);
    expect(dialog.textContent).toContain('This deletes the band and removes 2 members.');
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('Cancel closes without running the handler', () => {
    const { onConfirm, onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Escape closes without running the handler', () => {
    const { onConfirm, onClose } = renderDialog();
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the confirm button runs the handler, disables itself meanwhile, then closes', async () => {
    let settle: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const { onClose } = renderDialog({ onConfirm });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { settle(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Cancel is disabled and Escape ignored while the handler runs', async () => {
    let settle: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const { onClose } = renderDialog({ onConfirm });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { settle(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a second click while the handler runs does not run it again', async () => {
    let settle: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    renderDialog({ onConfirm });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => { settle(); });
  });

  it('a rejected handler keeps the dialog open and shows its message', async () => {
    const onConfirm = vi.fn(async () => { throw new Error('Only the owner can delete a band'); });
    const { onClose } = renderDialog({ onConfirm });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => {});

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').textContent).toContain('Only the owner can delete a band');
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a rejection that is not an Error shows the fallback copy', async () => {
    const onConfirm = vi.fn(async () => { throw 'nope'; });
    renderDialog({ onConfirm, errorFallback: 'Failed to delete band' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => {});

    expect(screen.getByRole('dialog').textContent).toContain('Failed to delete band');
  });
});
