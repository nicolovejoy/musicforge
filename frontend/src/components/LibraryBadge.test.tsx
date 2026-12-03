// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LibraryBadge } from './LibraryBadge';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('LibraryBadge', () => {
  it('is a button named by its counts and the action that opens the list', () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    render(<LibraryBadge text="4 new, 6 changed charts" onOpen={onOpen} onDismiss={onDismiss} />);
    const button = screen.getByRole('button', { name: '4 new, 6 changed charts. Show the updated charts' });
    expect(button.textContent).toBe('4 new, 6 changed charts');
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('dismisses itself after eight seconds', () => {
    const onDismiss = vi.fn();
    render(<LibraryBadge text="1 new chart" onOpen={() => {}} onDismiss={onDismiss} />);
    act(() => { vi.advanceTimersByTime(7999); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not restart its clock when the parent re-renders with a new callback', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<LibraryBadge text="1 new chart" onOpen={() => {}} onDismiss={first} />);
    act(() => { vi.advanceTimersByTime(5000); });
    rerender(<LibraryBadge text="1 new chart" onOpen={() => {}} onDismiss={second} />);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('stops its clock when it unmounts', () => {
    const onDismiss = vi.fn();
    const { unmount } = render(<LibraryBadge text="1 new chart" onOpen={() => {}} onDismiss={onDismiss} />);
    unmount();
    act(() => { vi.advanceTimersByTime(20000); });
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
