// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen, cleanup } from '@testing-library/react';
import { useAnyDialogOpen } from './useAnyDialogOpen';
import { pushDialog, __resetDialogStack } from '@/utils/dialogStack';

afterEach(() => {
  cleanup();
  __resetDialogStack();
});

function Probe() {
  return <span data-testid="probe">{String(useAnyDialogOpen())}</span>;
}

const value = () => screen.getByTestId('probe').textContent;

describe('useAnyDialogOpen', () => {
  it('is false with an empty stack', () => {
    render(<Probe />);
    expect(value()).toBe('false');
  });

  it('flips to true when a dialog registers and back when it unregisters', () => {
    render(<Probe />);

    let pop: () => void = () => {};
    act(() => {
      pop = pushDialog({ onClose: () => {} });
    });
    expect(value()).toBe('true');

    act(() => pop());
    expect(value()).toBe('false');
  });

  it('stays true while an outer dialog is still open', () => {
    render(<Probe />);

    let popOuter: () => void = () => {};
    let popInner: () => void = () => {};
    act(() => {
      popOuter = pushDialog({ onClose: () => {} });
      popInner = pushDialog({ onClose: () => {} });
    });
    expect(value()).toBe('true');

    act(() => popInner());
    expect(value()).toBe('true');

    act(() => popOuter());
    expect(value()).toBe('false');
  });
});
