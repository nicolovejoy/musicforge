// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { FeedbackModal } from './FeedbackModal';
import { __resetDialogStack } from '@/utils/dialogStack';

// The widget itself needs AuthContext and the feedback capture stack; none of
// that is what this file is about — the modal's chrome is (#416).
vi.mock('./FeedbackWidget', () => ({
  FeedbackWidget: () => <textarea aria-label="What happened?" />,
}));

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

describe('FeedbackModal', () => {
  it('is a modal dialog labelled by its heading', () => {
    render(<FeedbackModal onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe(screen.getByText('Send feedback').id);
  });

  it('moves focus into the panel on open', () => {
    render(<FeedbackModal onClose={() => {}} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape (via the modal stack), on the X and on a backdrop click', () => {
    const onClose = vi.fn();
    const { unmount } = render(<FeedbackModal onClose={onClose} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByTestId('feedback-modal-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(3);

    unmount();
  });

  it('does not close on a click inside the panel', () => {
    const onClose = vi.fn();
    render(<FeedbackModal onClose={onClose} />);
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
