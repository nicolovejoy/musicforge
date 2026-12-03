// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { FeedbackLauncher } from './FeedbackLauncher';

afterEach(cleanup);

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

const LABEL = 'Report issues or suggest improvements';

describe('FeedbackLauncher (#391)', () => {
  it('renders the ladybug launcher, modal hidden by default', () => {
    render(<FeedbackLauncher />);
    expect(screen.getByRole('button', { name: LABEL })).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Send feedback' })).toBeNull();
  });

  it('opens the feedback modal on click', () => {
    render(<FeedbackLauncher />);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    expect(screen.getByRole('form', { name: 'Send feedback' })).toBeTruthy();
  });

  it('closes via the modal\'s own close button', () => {
    render(<FeedbackLauncher />);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('form', { name: 'Send feedback' })).toBeNull();
  });

  it('closes on a backdrop click', () => {
    render(<FeedbackLauncher />);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    fireEvent.click(screen.getByTestId('feedback-modal-backdrop'));
    expect(screen.queryByRole('form', { name: 'Send feedback' })).toBeNull();
  });

  it('closes on Escape', () => {
    render(<FeedbackLauncher />);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('form', { name: 'Send feedback' })).toBeNull();
  });

  it('defaults to the bottom-4 offset and stays print:hidden', () => {
    render(<FeedbackLauncher />);
    const wrapper = screen.getByRole('button', { name: LABEL }).closest('span');
    expect(wrapper?.className).toContain('bottom-4');
    expect(wrapper?.className).toContain('print:hidden');
  });

  it('renders at the offsetClass App.tsx passes on /songforge routes (#391 finding 3)', () => {
    render(<FeedbackLauncher offsetClass="bottom-20" />);
    const wrapper = screen.getByRole('button', { name: LABEL }).closest('span');
    expect(wrapper?.className).toContain('bottom-20');
    expect(wrapper?.className).not.toContain('bottom-4');
  });
});
